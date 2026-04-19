# Oracle-Powered Multi-Pair Exchange (Problem Statement 3)

This project now has **two modes**:

1. **Local classroom mode**
   - Uses local mock price feeds.
   - Works fully offline after packages are installed.
   - Good for guaranteed demos.

2. **Strict-conformance mode**
   - Uses **real external Chainlink Ethereum mainnet price feed contracts** as the primary oracle source.
   - Runs locally on a **Hardhat mainnet fork** so you can still demo with your own demo tokens and local ETH.
   - Uses local fallback feeds for redundancy.
   - This is the mode that aligns with the academic requirement that the application must fetch real-world cryptocurrency data through an external oracle.

---

## What the strict-conformance mode satisfies

- **External Oracle integration**: The OracleRouter reads from actual Chainlink ETH/USD, BTC/USD, USDC/USD, USDT/USD, and DAI/USD feeds.
- **Exchange mechanism**: The DEX holds ETH reserves and allows users to swap demo USDC / USDT / DAI / WBTC for ETH or any other supported asset based on oracle pricing.
- **Fallback support**: Each asset also gets a fallback feed deployed locally. If the primary feed becomes stale or unavailable, the router can switch to the fallback.
- **Multiple pairs**: ETH/USDC, BTC/ETH, USDT/DAI, BTC/DAI, and any other pair inside the supported token set work through the same quote engine.

---

## Supported assets in the app

- ETH
- USDC (demo ERC20)
- USDT (demo ERC20)
- DAI (demo ERC20)
- WBTC (demo ERC20)

### Important note
The stablecoins and WBTC used in the DEX are **demo ERC20 tokens deployed by the project**, but their prices come from **real external Chainlink price feeds**. This is intentional because it keeps the demo easy to run while still satisfying the oracle requirement.

---

## Folder structure

```text
blockchain_oracle_dex_project/
├── app/
│   └── streamlit_app.py
├── configs/
│   └── chainlink.ethereum-mainnet.json
├── contracts/
│   ├── interfaces/
│   ├── MockPriceFeed.sol
│   ├── OracleDex.sol
│   ├── OracleRouter.sol
│   └── SimpleERC20.sol
├── deployments/
├── docs/
├── scripts/
│   ├── deploy-chainlink-fork.js
│   ├── deploy-local.js
│   ├── demo-swap-chainlink-fork.js
│   ├── demo-swap.js
│   ├── sync-fallbacks-from-primary.js
│   └── update-prices.js
├── .env.example
├── hardhat.config.js
├── package.json
└── requirements.txt
```

---

## Prerequisites

- Node.js LTS
- Python 3.10+
- VS Code recommended
- A mainnet JSON-RPC URL from Alchemy / Infura / QuickNode / similar **only for strict-conformance mode**

---

## Setup

### 1. Install Node packages
```bash
npm install
```

### 2. Install Python packages
```bash
python -m pip install -r requirements.txt
```

### 3. Create `.env`
```bash
copy .env.example .env
```
Then edit `.env`.

---

## Mode A: Local classroom mode

### Start local blockchain
```bash
npx hardhat node
```

### Deploy local mock version
```bash
node scripts/deploy-local.js
```

### Run UI
```bash
python -m streamlit run app/streamlit_app.py
```
Use deployment file:
```text
./deployments/localhost.json
```

---

## Mode B: Strict-conformance mode (real Chainlink oracle feeds)

### Step 1: Put your mainnet RPC in `.env`
```env
MAINNET_FORK_RPC_URL=https://eth-mainnet.g.alchemy.com/v2/YOUR_KEY
```

### Step 2: Start forked local blockchain
```bash
npx hardhat node
```
Because `MAINNET_FORK_RPC_URL` is set, Hardhat will fork Ethereum mainnet.

### Step 3: Deploy the strict-conformance version
```bash
node scripts/deploy-chainlink-fork.js
```
This deploys:
- demo USDC / USDT / DAI / WBTC tokens
- fallback mock feeds
- OracleRouter
- OracleDex
- ETH and token reserves into the DEX

It also connects the OracleRouter primary feeds to **real external Chainlink feed contracts** from Ethereum mainnet.

### Step 4: Run the UI
```bash
python -m streamlit run app/streamlit_app.py
```
Use deployment file:
```text
./deployments/chainlink-mainnet-fork.json
```

---

## Optional helper commands

### Demo swap in strict-conformance mode
```bash
node scripts/demo-swap-chainlink-fork.js
```

### Resync all fallback feeds from the current live primary feeds
```bash
node scripts/sync-fallbacks-from-primary.js
```

### Update prices in local mock mode only
```bash
node scripts/update-prices.js ETH 2200
```

---

## What to tell the teacher

### In local classroom mode
- The DEX logic is complete.
- Prices come from local feeds.
- This mode is for guaranteed demos.

### In strict-conformance mode
- The app reads **real-world cryptocurrency prices** from **external Chainlink contracts** on Ethereum mainnet.
- The app still runs locally because Hardhat forks mainnet and lets you deploy your own demo DEX around those real oracle contracts.
- This means the project satisfies the external oracle requirement without needing real stablecoins or real-value trading.

---

## One-line explanation of the architecture

**Demo tokens + local DEX + local ETH reserves + external Chainlink mainnet price feeds + local fallback feeds**

---

## Safety note

This project is educational and not production-ready for real money.
