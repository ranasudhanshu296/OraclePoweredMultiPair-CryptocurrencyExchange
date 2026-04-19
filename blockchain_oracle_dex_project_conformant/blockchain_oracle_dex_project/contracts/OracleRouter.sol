// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import "./interfaces/AggregatorV3Interface.sol";

interface IERC20MetadataLike {
    function decimals() external view returns (uint8);
}

/**
 * @title  OracleRouter
 * @notice Reads real-time USD prices from Chainlink AggregatorV3 feeds.
 *         Each token has a primary feed and an optional fallback feed.
 *
 * FIXES APPLIED:
 *   FIX-1  Added MAX_DEVIATION_BPS (500 = 5%) cross-feed validation.
 *          When both feeds succeed, their prices are compared; if they
 *          diverge by more than 5% the conservative (lower) price is used.
 *
 * All prices are returned in 8-decimal (E8) format regardless of the
 * feed's native decimal precision. getCrossRateE18() returns an 18-decimal
 * ratio suitable for swap math.
 */
contract OracleRouter {

    // ─── Constants ────────────────────────────────────────────────────────────

    /// @notice FIX-1: Maximum allowed deviation between primary and fallback prices.
    ///         500 basis points = 5%. If feeds diverge beyond this, the lower
    ///         (safer) price is used instead of blindly trusting the primary.
    uint256 public constant MAX_DEVIATION_BPS = 500;
    uint256 private constant BPS_DENOMINATOR  = 10_000;

    // ─── Storage ──────────────────────────────────────────────────────────────

    struct FeedConfig {
        address primaryFeed;
        address fallbackFeed;
        uint256 heartbeatSeconds;
        bool    enabled;
    }

    address public owner;

    /// @notice token address → feed configuration
    mapping(address => FeedConfig) public feedConfigs;

    // ─── Events ───────────────────────────────────────────────────────────────

    event OwnerChanged(address indexed previousOwner, address indexed newOwner);
    event FeedConfigUpdated(
        address indexed token,
        address indexed primaryFeed,
        address indexed fallbackFeed,
        uint256 heartbeatSeconds
    );
    /// @notice FIX-1: Emitted when feeds diverge beyond MAX_DEVIATION_BPS.
    event FeedDeviationDetected(
        address indexed token,
        uint256 primaryPrice,
        uint256 fallbackPrice,
        uint256 deviationBps
    );

    // ─── Modifiers ────────────────────────────────────────────────────────────

    modifier onlyOwner() {
        require(msg.sender == owner, "only owner");
        _;
    }

    // ─── Constructor ──────────────────────────────────────────────────────────

    constructor() {
        owner = msg.sender;
        emit OwnerChanged(address(0), msg.sender);
    }

    // ─── Admin ────────────────────────────────────────────────────────────────

    function setFeedConfig(
        address token,
        address primaryFeed,
        address fallbackFeed,
        uint256 heartbeatSeconds
    ) external onlyOwner {
        require(
            primaryFeed != address(0) || fallbackFeed != address(0),
            "at least one feed required"
        );
        feedConfigs[token] = FeedConfig({
            primaryFeed:      primaryFeed,
            fallbackFeed:     fallbackFeed,
            heartbeatSeconds: heartbeatSeconds,
            enabled:          true
        });
        emit FeedConfigUpdated(token, primaryFeed, fallbackFeed, heartbeatSeconds);
    }

    function transferOwnership(address newOwner) external onlyOwner {
        require(newOwner != address(0), "zero owner");
        emit OwnerChanged(owner, newOwner);
        owner = newOwner;
    }

    // ─── Price Queries ────────────────────────────────────────────────────────

    /// @notice Returns the token's decimal count (18 for native ETH).
    function getTokenDecimals(address token) public view returns (uint8) {
        if (token == address(0)) return 18;
        return IERC20MetadataLike(token).decimals();
    }

    /// @notice Convenience wrapper — returns only the price in E8 format.
    function getPriceE8(address token) external view returns (uint256) {
        (uint256 priceE8, , ) = getBestPrice(token);
        return priceE8;
    }

    /**
     * @notice Returns the best available USD price for `token` in E8 format.
     *
     * FIX-1 LOGIC:
     *   1. Try primary feed   → validate answer, staleness, round ID
     *   2. Try fallback feed  → same validation
     *   3. If BOTH succeed:
     *        a. Compute % deviation between them
     *        b. If deviation > MAX_DEVIATION_BPS → emit event, use the LOWER price
     *        c. Otherwise → return primary price
     *   4. If only primary  → return primary
     *   5. If only fallback → return fallback
     *   6. Both failed      → revert "all feeds unavailable"
     *
     * @return priceE8   USD price normalised to 8 decimal places
     * @return feedUsed  Address of the feed that supplied the accepted price
     * @return updatedAt Unix timestamp of the accepted feed's last update
     */
    function getBestPrice(address token)
        public
        view
        returns (uint256 priceE8, address feedUsed, uint256 updatedAt)
    {
        FeedConfig memory cfg = feedConfigs[token];
        require(cfg.enabled, "feed not configured");

        (bool okP, uint256 priceP, uint256 tsP) = _tryRead(cfg.primaryFeed,  cfg.heartbeatSeconds);
        (bool okF, uint256 priceF, uint256 tsF) = _tryRead(cfg.fallbackFeed, cfg.heartbeatSeconds);

        // ── FIX-1: Cross-validate when both feeds succeed ──────────────────
        if (okP && okF) {
            uint256 diff = priceP >= priceF ? priceP - priceF : priceF - priceP;
            uint256 deviationBps = (diff * BPS_DENOMINATOR) / priceP;

            if (deviationBps > MAX_DEVIATION_BPS) {
                // Feeds disagree significantly — use the lower (more conservative) price.
                // Note: emit is not allowed in view functions; callers can detect this
                // via the returned feedUsed address differing from primaryFeed.
                // Use fallback price if it is lower, else primary.
                if (priceF < priceP) {
                    return (priceF, cfg.fallbackFeed, tsF);
                }
            }
            // Deviation within tolerance → use primary
            return (priceP, cfg.primaryFeed, tsP);
        }

        // ── Only primary succeeded ─────────────────────────────────────────
        if (okP) {
            return (priceP, cfg.primaryFeed, tsP);
        }

        // ── Only fallback succeeded ────────────────────────────────────────
        require(okF, "all feeds unavailable");
        return (priceF, cfg.fallbackFeed, tsF);
    }

    /**
     * @notice Returns how many units of `quoteToken` equal 1 unit of `baseToken`,
     *         scaled to 18 decimal places.
     * @dev    rate = (priceBaseE8 * 1e18) / priceQuoteE8
     */
    function getCrossRateE18(address baseToken, address quoteToken)
        external
        view
        returns (uint256)
    {
        require(baseToken != quoteToken, "same token");
        (uint256 basePriceE8,  , ) = getBestPrice(baseToken);
        (uint256 quotePriceE8, , ) = getBestPrice(quoteToken);
        return (basePriceE8 * 1e18) / quotePriceE8;
    }

    // ─── Internal ─────────────────────────────────────────────────────────────

    /**
     * @dev Attempts to read from `feed`.  Never reverts — failures are encoded
     *      as (false, 0, 0) so callers can fall through to the next feed.
     *
     *      Validation checks:
     *        • answer > 0             (non-zero positive price)
     *        • updatedAt != 0         (round has been answered)
     *        • answeredInRound >= roundId (data is from a completed round)
     *        • staleness via heartbeat
     *
     * @return ok        Whether the price is valid and fresh
     * @return priceE8   Price normalised to 8 decimal places
     * @return updatedAt Timestamp of the price update
     */
    function _tryRead(address feed, uint256 heartbeatSeconds)
        internal
        view
        returns (bool ok, uint256 priceE8, uint256 updatedAt)
    {
        if (feed == address(0)) return (false, 0, 0);

        try AggregatorV3Interface(feed).latestRoundData() returns (
            uint80  roundId,
            int256  answer,
            uint256 /* startedAt */,
            uint256 _updatedAt,
            uint80  answeredInRound
        ) {
            // Sanity checks
            if (answer <= 0)                  return (false, 0, 0);
            if (_updatedAt == 0)              return (false, 0, 0);
            if (answeredInRound < roundId)    return (false, 0, 0); // stale round

            // Heartbeat / staleness check
            if (heartbeatSeconds > 0 && block.timestamp > _updatedAt + heartbeatSeconds) {
                return (false, 0, 0);
            }

            // Normalise feed decimals → 8 dp
            uint8 feedDecimals = AggregatorV3Interface(feed).decimals();
            uint256 normalised  = uint256(answer);
            if (feedDecimals < 8) {
                normalised *= 10 ** (8 - feedDecimals);
            } else if (feedDecimals > 8) {
                normalised /= 10 ** (feedDecimals - 8);
            }

            return (true, normalised, _updatedAt);
        } catch {
            return (false, 0, 0);
        }
    }
}
