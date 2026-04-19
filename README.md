# Oracle-Powered Multi-Pair Cryptocurrency Exchange

A decentralized cryptocurrency exchange project that uses **smart contracts** and **oracle-based price feeds** to perform secure and real-time token swaps. This project is designed to demonstrate how blockchain applications can use external data sources like **Chainlink oracles** to fetch live market prices and support multiple trading pairs such as **ETH/USDC**, **BTC/ETH**, **USDT/DAI**, and indirect pair conversions like **BTC/DAI**.

## Project Overview

The main objective of this project is to build a decentralized exchange (DEX) that can:

- Fetch real-world cryptocurrency prices using external oracle contracts
- Allow users to deposit supported tokens such as USDC
- Transfer the equivalent amount of another token or Ether based on live price data
- Support multiple trading pairs
- Use fallback oracle logic for better reliability and accuracy

This project demonstrates the integration of **Solidity smart contracts**, **Hardhat**, **MetaMask**, **Ethereum testnets**, and **oracle-based decentralized finance logic**.

## Features

- Real-time crypto pricing using oracle feeds
- Support for multiple trading pairs
- Token-to-token and token-to-ETH exchange mechanism
- Fallback oracle support for reliability
- Transparent and automated blockchain transactions
- Beginner-friendly project structure for learning and demonstration

## Technologies Used

- **Solidity**
- **Hardhat**
- **Ethereum / Sepolia Testnet**
- **MetaMask**
- **Chainlink Oracle**
- **OpenZeppelin Contracts**
- **JavaScript / TypeScript**

## Project Structure

```bash
oracle-dex/
├── contracts/
│   ├── CryptoSwapDEX.sol
│   ├── ChainlinkOracleAdapter.sol
│   ├── FallbackOracle.sol
│   ├── ManualOracle.sol
│   └── MockERC20.sol
├── scripts/
│   └── deploy.js
├── test/
│   └── dex.test.js
├── hardhat.config.js
├── package.json
└── README.md
