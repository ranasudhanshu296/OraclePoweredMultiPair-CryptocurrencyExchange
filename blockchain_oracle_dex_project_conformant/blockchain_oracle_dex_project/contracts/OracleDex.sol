// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import "./interfaces/IERC20Minimal.sol";

interface IOracleRouterLike {
    function getPriceE8(address token) external view returns (uint256);
    function getTokenDecimals(address token) external view returns (uint8);
}

/**
 * @title  OracleDex
 * @notice Oracle-priced multi-asset DEX. Holds reserves of ETH and ERC-20
 *         tokens; executes swaps at live Chainlink exchange rates.
 *
 * FIXES APPLIED:
 *   FIX-2  swapExactInput() now accepts a `deadline` parameter.
 *          Transactions that sit in the mempool past the deadline revert,
 *          preventing stale-price execution.
 *
 *   FIX-3  Added Pausable emergency stop:
 *          - paused bool + whenNotPaused modifier
 *          - pause() and unpause() callable by owner
 *          - swapExactInput() and quoteSwap() are blocked when paused
 *          - PauseToggled event emitted on every state change
 *
 *   (FIX-1 lives in OracleRouter.sol — deviation guard between feeds)
 */
contract OracleDex {

    // ─── Constants ────────────────────────────────────────────────────────────

    /// @dev Sentinel address representing native ETH in token maps.
    address public constant NATIVE_TOKEN = address(0);

    /// @dev Hard cap on protocol fee — owner cannot set fee above 3%.
    uint256 public constant MAX_FEE_BPS = 300;

    // ─── Storage ──────────────────────────────────────────────────────────────

    address public owner;
    address public feeRecipient;
    uint256 public feeBps;

    IOracleRouterLike public immutable oracle;

    bool private locked;  // reentrancy guard

    /// @notice FIX-3: Emergency pause state.
    bool public paused;

    // ─── Events ───────────────────────────────────────────────────────────────

    event Swap(
        address indexed user,
        address indexed tokenIn,
        address indexed tokenOut,
        uint256 amountIn,
        uint256 grossAmountOut,
        uint256 feeAmount,
        uint256 netAmountOut
    );

    event FeeUpdated(uint256 oldFeeBps, uint256 newFeeBps);
    event FeeRecipientUpdated(address indexed oldRecipient, address indexed newRecipient);
    event Funded(address indexed asset, uint256 amount);
    event Withdrawn(address indexed asset, uint256 amount, address indexed to);

    /// @notice FIX-3: Emitted whenever the contract is paused or unpaused.
    event PauseToggled(bool isPaused, address indexed triggeredBy);

    // ─── Modifiers ────────────────────────────────────────────────────────────

    modifier onlyOwner() {
        require(msg.sender == owner, "only owner");
        _;
    }

    modifier nonReentrant() {
        require(!locked, "reentrant call");
        locked = true;
        _;
        locked = false;
    }

    /// @notice FIX-3: Reverts when the contract is paused.
    modifier whenNotPaused() {
        require(!paused, "contract is paused");
        _;
    }

    // ─── Constructor ──────────────────────────────────────────────────────────

    /**
     * @param oracleAddress   Deployed OracleRouter contract
     * @param initialFeeBps   Initial fee in basis points (e.g. 30 = 0.3%)
     */
    constructor(address oracleAddress, uint256 initialFeeBps) {
        require(oracleAddress != address(0), "zero oracle");
        require(initialFeeBps <= MAX_FEE_BPS, "fee too high");

        owner        = msg.sender;
        feeRecipient = msg.sender;
        oracle       = IOracleRouterLike(oracleAddress);
        feeBps       = initialFeeBps;
    }

    receive() external payable {}

    // ─── Admin ────────────────────────────────────────────────────────────────

    function setFeeBps(uint256 newFeeBps) external onlyOwner {
        require(newFeeBps <= MAX_FEE_BPS, "fee too high");
        emit FeeUpdated(feeBps, newFeeBps);
        feeBps = newFeeBps;
    }

    function setFeeRecipient(address newRecipient) external onlyOwner {
        require(newRecipient != address(0), "zero recipient");
        emit FeeRecipientUpdated(feeRecipient, newRecipient);
        feeRecipient = newRecipient;
    }

    // ─── FIX-3: Pause Controls ───────────────────────────────────────────────

    /**
     * @notice Halts all swaps immediately.
     *         Call in an emergency (oracle failure, exploit detected, etc.).
     */
    function pause() external onlyOwner {
        require(!paused, "already paused");
        paused = true;
        emit PauseToggled(true, msg.sender);
    }

    /**
     * @notice Resumes normal operation after an emergency pause.
     */
    function unpause() external onlyOwner {
        require(paused, "not paused");
        paused = false;
        emit PauseToggled(false, msg.sender);
    }

    // ─── Liquidity Management ─────────────────────────────────────────────────

    function fundNative() external payable onlyOwner {
        require(msg.value > 0, "no ether sent");
        emit Funded(NATIVE_TOKEN, msg.value);
    }

    function fundToken(address token, uint256 amount) external onlyOwner {
        require(token != NATIVE_TOKEN, "use fundNative");
        require(amount > 0, "zero amount");
        _safeTransferFrom(token, msg.sender, address(this), amount);
        emit Funded(token, amount);
    }

    function withdraw(address asset, uint256 amount, address payable to)
        external
        onlyOwner
    {
        require(to != address(0), "zero to");
        require(amount > 0, "zero amount");

        if (asset == NATIVE_TOKEN) {
            require(address(this).balance >= amount, "insufficient ether");
            (bool ok, ) = to.call{value: amount}("");
            require(ok, "ether transfer failed");
        } else {
            require(IERC20Minimal(asset).balanceOf(address(this)) >= amount, "insufficient token");
            _safeTransfer(asset, to, amount);
        }
        emit Withdrawn(asset, amount, to);
    }

    // ─── Reserve Query ────────────────────────────────────────────────────────

    function reserveOf(address asset) public view returns (uint256) {
        if (asset == NATIVE_TOKEN) return address(this).balance;
        return IERC20Minimal(asset).balanceOf(address(this));
    }

    // ─── Quoting ─────────────────────────────────────────────────────────────

    /**
     * @notice Preview the result of a swap without executing it.
     *         FIX-3: Reverts when paused (oracle prices may be unreliable).
     *
     * @param tokenIn   Input token address (address(0) for ETH)
     * @param tokenOut  Output token address (address(0) for ETH)
     * @param amountIn  Amount of tokenIn to swap
     *
     * @return grossAmountOut  Output before fee deduction
     * @return feeAmount       Fee taken in tokenOut units
     * @return netAmountOut    Final output sent to the user
     */
    function quoteSwap(
        address tokenIn,
        address tokenOut,
        uint256 amountIn
    )
        public
        view
        whenNotPaused  // FIX-3
        returns (uint256 grossAmountOut, uint256 feeAmount, uint256 netAmountOut)
    {
        require(tokenIn != tokenOut, "same asset");
        require(amountIn > 0, "zero input");

        uint256 priceInE8  = oracle.getPriceE8(tokenIn);
        uint256 priceOutE8 = oracle.getPriceE8(tokenOut);

        uint8 decimalsIn  = oracle.getTokenDecimals(tokenIn);
        uint8 decimalsOut = oracle.getTokenDecimals(tokenOut);

        // Convert input to 18dp USD value, then to output token units.
        uint256 usdValueE18 = (amountIn * priceInE8 * 1e10) / (10 ** uint256(decimalsIn));
        grossAmountOut      = (usdValueE18 * (10 ** uint256(decimalsOut))) / (priceOutE8 * 1e10);

        feeAmount    = (grossAmountOut * feeBps) / 10_000;
        netAmountOut = grossAmountOut - feeAmount;
    }

    // ─── Swap Execution ───────────────────────────────────────────────────────

    /**
     * @notice Execute a swap from `tokenIn` to `tokenOut` at the current oracle rate.
     *
     * FIX-2: Added `deadline` parameter.
     *         The transaction reverts if block.timestamp exceeds the deadline,
     *         protecting users from stale transactions executing at outdated prices.
     *
     * FIX-3: Reverts when paused (whenNotPaused modifier).
     *
     * @param tokenIn      Input token  (address(0) = native ETH)
     * @param tokenOut     Output token (address(0) = native ETH)
     * @param amountIn     Amount of tokenIn (must equal msg.value for ETH)
     * @param minAmountOut Minimum acceptable output — reverts if oracle rate is worse
     * @param deadline     FIX-2: Unix timestamp — reverts if block.timestamp > deadline
     *
     * @return netAmountOut Amount of tokenOut sent to the caller
     */
    function swapExactInput(
        address tokenIn,
        address tokenOut,
        uint256 amountIn,
        uint256 minAmountOut,
        uint256 deadline         // ← FIX-2: deadline parameter added
    )
        external
        payable
        nonReentrant
        whenNotPaused            // ← FIX-3: blocks swaps when paused
        returns (uint256 netAmountOut)
    {
        // ── FIX-2: Deadline check — FIRST guard, cheapest revert ──────────
        require(block.timestamp <= deadline, "transaction expired");

        // ── Input collection ───────────────────────────────────────────────
        uint256 inputAmountReceived = _pullInput(tokenIn, amountIn);

        // ── Oracle pricing ─────────────────────────────────────────────────
        (uint256 grossAmountOut, uint256 feeAmount, uint256 quotedNetAmountOut) =
            quoteSwap(tokenIn, tokenOut, inputAmountReceived);

        // ── Slippage guard ─────────────────────────────────────────────────
        require(quotedNetAmountOut >= minAmountOut, "slippage too high");

        // ── Liquidity check ────────────────────────────────────────────────
        require(reserveOf(tokenOut) >= grossAmountOut, "insufficient output liquidity");

        // ── Pay out netAmountOut to user ───────────────────────────────────
        if (tokenOut == NATIVE_TOKEN) {
            (bool ok, ) = payable(msg.sender).call{value: quotedNetAmountOut}("");
            require(ok, "ether payout failed");

            if (feeAmount > 0 && feeRecipient != address(this)) {
                (bool feeOk, ) = payable(feeRecipient).call{value: feeAmount}("");
                require(feeOk, "fee transfer failed");
            }
        } else {
            _safeTransfer(tokenOut, msg.sender, quotedNetAmountOut);

            if (feeAmount > 0 && feeRecipient != address(this)) {
                _safeTransfer(tokenOut, feeRecipient, feeAmount);
            }
        }

        emit Swap(
            msg.sender,
            tokenIn,
            tokenOut,
            inputAmountReceived,
            grossAmountOut,
            feeAmount,
            quotedNetAmountOut
        );

        return quotedNetAmountOut;
    }

    // ─── Internal Helpers ─────────────────────────────────────────────────────

    function _pullInput(address tokenIn, uint256 amountIn) internal returns (uint256) {
        require(amountIn > 0, "zero input");

        if (tokenIn == NATIVE_TOKEN) {
            require(msg.value == amountIn, "incorrect ether sent");
            return amountIn;
        }

        require(msg.value == 0, "do not send ether");
        _safeTransferFrom(tokenIn, msg.sender, address(this), amountIn);
        return amountIn;
    }

    function _safeTransfer(address token, address to, uint256 amount) internal {
        bool ok = IERC20Minimal(token).transfer(to, amount);
        require(ok, "token transfer failed");
    }

    function _safeTransferFrom(address token, address from, address to, uint256 amount) internal {
        bool ok = IERC20Minimal(token).transferFrom(from, to, amount);
        require(ok, "token transferFrom failed");
    }
}
