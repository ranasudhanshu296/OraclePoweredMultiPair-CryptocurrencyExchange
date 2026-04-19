# Strict-Conformance Guide

Use this mode when you want the project to fully align with the requirement:

> Implement an Oracle to fetch real-world cryptocurrency data and build an application around it.

## Why this mode exists

The basic local deployment uses mock feeds.
That is easy for class demos, but it does not strictly satisfy the “external oracle with real-world data” requirement.

This guide uses a **Hardhat Ethereum mainnet fork**.
That gives you a local blockchain for easy demo control, while your OracleRouter reads prices from **real external Chainlink mainnet feeds**.

## What you need

- Node.js
- Python
- project dependencies installed
- one Ethereum mainnet RPC URL from Alchemy / Infura / QuickNode / similar

## Step 1: Add the mainnet RPC URL
Open `.env` and set:

```env
MAINNET_FORK_RPC_URL=https://eth-mainnet.g.alchemy.com/v2/YOUR_KEY
```

## Step 2: Compile
```bash
npx hardhat compile
```

## Step 3: Start the forked local blockchain
```bash
npx hardhat node
```

If the RPC URL is valid, Hardhat will start a local node that forks Ethereum mainnet.

## Step 4: Deploy the strict-conformance contracts
In a new terminal:

```bash
node scripts/deploy-chainlink-fork.js
```

This script:
- deploys demo ERC20 tokens
- reads real prices from external Chainlink mainnet feeds
- deploys local fallback feeds using the same starting values
- deploys OracleRouter and OracleDex
- connects each token to primary and fallback feeds
- funds the DEX with ETH and tokens
- writes `deployments/chainlink-mainnet-fork.json`

## Step 5: Start the Streamlit UI
```bash
python -m streamlit run app/streamlit_app.py
```

In the UI, set deployment file to:

```text
./deployments/chainlink-mainnet-fork.json
```

## Step 6: What to show

1. Show the **Live Oracle Prices** table.
2. Point out the **Feed Source** column.
3. Explain that the primary feed is external Chainlink and the fallback is local.
4. Do one swap such as **USDC -> ETH**.
5. Do one cross-asset swap such as **WBTC -> DAI**.

## Step 7: What to say if asked about the tokens

The token contracts are demo ERC20 tokens deployed by the project.
The important requirement is the oracle integration and price discovery.
The prices are fetched from actual Chainlink oracle contracts, so the exchange-rate logic is based on real external market data.

## Step 8: What to say if asked why this is local

A mainnet fork is used so that:
- oracle data comes from real onchain Chainlink contracts
- the DEX and demo tokens remain easy to deploy and demonstrate
- no real-value stablecoins are required
- the demo stays safe and repeatable

## Refreshing the live prices
The fork captures the latest mainnet state when the node starts.
If you want a fresher snapshot, stop the Hardhat node and restart it.

## Fallback feed sync
To copy the latest primary prices into the local fallback feeds again:

```bash
node scripts/sync-fallbacks-from-primary.js
```
