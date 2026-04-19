# Beginner Guide: Exactly What to Do

## Terminal 1
```bash
cd blockchain_oracle_dex_project
npm install
npx hardhat compile
npx hardhat node
```

Do not close this terminal.

---

## Terminal 2
```bash
cd blockchain_oracle_dex_project
node scripts/deploy-local.js
```

You should see contract addresses being printed.
At the end, a file called `deployments/localhost.json` will be created.

---

## Terminal 3
```bash
cd blockchain_oracle_dex_project
pip install -r requirements.txt
streamlit run app/streamlit_app.py
```

A browser page will open.

---

## Inside the browser
1. Keep the default RPC URL.
2. Keep the default private key.
3. Keep the default deployment file path.
4. Wait for the balances and prices to load.
5. Choose:
   - Token In = USDC
   - Token Out = ETH
   - Amount = 100
6. Click **Approve token**
7. Click **Execute swap**

---

## Live price change demo
Back in terminal 2 or a new terminal:
```bash
node scripts/update-prices.js ETH 2200
```

Then refresh Streamlit.
Now the exchange quote changes automatically.

That is your proof that the app uses oracle price data.
