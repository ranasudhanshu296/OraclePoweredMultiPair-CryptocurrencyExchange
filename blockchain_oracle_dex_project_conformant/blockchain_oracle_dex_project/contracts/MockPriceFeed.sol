// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

contract MockPriceFeed {
    uint8 public immutable decimals;
    int256 private _answer;
    uint80 private _roundId;
    address public owner;
    uint256 public updatedAt;

    event AnswerUpdated(int256 indexed answer, uint256 indexed updatedAt, uint80 indexed roundId);

    modifier onlyOwner() {
        require(msg.sender == owner, "only owner");
        _;
    }

    constructor(uint8 _decimals, int256 initialAnswer) {
        require(initialAnswer > 0, "price must be positive");
        owner = msg.sender;
        decimals = _decimals;
        _setAnswer(initialAnswer);
    }

    function latestRoundData()
        external
        view
        returns (
            uint80 roundId,
            int256 answer,
            uint256 startedAt,
            uint256 _updatedAt,
            uint80 answeredInRound
        )
    {
        return (_roundId, _answer, updatedAt, updatedAt, _roundId);
    }

    function setAnswer(int256 newAnswer) external onlyOwner {
        require(newAnswer > 0, "price must be positive");
        _setAnswer(newAnswer);
    }

    function _setAnswer(int256 newAnswer) internal {
        _answer = newAnswer;
        _roundId += 1;
        updatedAt = block.timestamp;
        emit AnswerUpdated(newAnswer, updatedAt, _roundId);
    }
}
