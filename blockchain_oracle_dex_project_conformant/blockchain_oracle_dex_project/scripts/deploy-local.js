const fs = require("fs");
const path = require("path");
require("dotenv").config();
const { ethers } = require("ethers");

const ROOT = path.join(__dirname, "..");
const ARTIFACTS = path.join(ROOT, "artifacts", "contracts");
const DEPLOYMENTS_DIR = path.join(ROOT, "deployments");

const DEFAULT_RPC = process.env.RPC_URL || "http://127.0.0.1:8545";
const DEFAULT_PK =
  process.env.DEPLOYER_PRIVATE_KEY ||
  "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80";

function loadArtifact(contractFile, contractName) {
  const file = path.join(ARTIFACTS, contractFile, `${contractName}.json`);
  return JSON.parse(fs.readFileSync(file, "utf8"));
}

async function main() {
  const provider = new ethers.JsonRpcProvider(DEFAULT_RPC);
  const wallet = new ethers.Wallet(DEFAULT_PK, provider);
  const network = await provider.getNetwork();

  console.log("Deploying with account:", wallet.address);
  console.log("Chain ID:", network.chainId.toString());

  // Manual nonce management avoids the Hardhat + ethers v6 automining nonce issue.
  let nonce = await provider.getTransactionCount(wallet.address, "latest");

  async function deploy(contractFile, contractName, args = []) {
    const artifact = loadArtifact(contractFile, contractName);
    const factory = new ethers.ContractFactory(artifact.abi, artifact.bytecode, wallet);
    const contract = await factory.deploy(...args, { nonce });
    nonce += 1;
    await contract.waitForDeployment();
    const address = await contract.getAddress();
    console.log(`Deployed ${contractName} at ${address}`);
    return { contract, address, abi: artifact.abi };
  }

  async function sendAndWait(txPromise) {
    const tx = await txPromise;
    await tx.wait();
  }

  const usdc = await deploy("SimpleERC20.sol", "SimpleERC20", [
    "USD Coin Demo",
    "USDC",
    6,
    2_000_000n * 10n ** 6n
  ]);

  const usdt = await deploy("SimpleERC20.sol", "SimpleERC20", [
    "Tether Demo",
    "USDT",
    6,
    2_000_000n * 10n ** 6n
  ]);

  const dai = await deploy("SimpleERC20.sol", "SimpleERC20", [
    "Dai Demo",
    "DAI",
    18,
    2_000_000n * 10n ** 18n
  ]);

  const wbtc = await deploy("SimpleERC20.sol", "SimpleERC20", [
    "Wrapped Bitcoin Demo",
    "WBTC",
    8,
    50_000n * 10n ** 8n
  ]);

  const ethUsdPrimary = await deploy("MockPriceFeed.sol", "MockPriceFeed", [8, 1800n * 10n ** 8n]);
  const ethUsdFallback = await deploy("MockPriceFeed.sol", "MockPriceFeed", [8, 1795n * 10n ** 8n]);

  const usdcUsdPrimary = await deploy("MockPriceFeed.sol", "MockPriceFeed", [8, 1n * 10n ** 8n]);
  const usdcUsdFallback = await deploy("MockPriceFeed.sol", "MockPriceFeed", [8, 1n * 10n ** 8n]);

  const usdtUsdPrimary = await deploy("MockPriceFeed.sol", "MockPriceFeed", [8, 1n * 10n ** 8n]);
  const usdtUsdFallback = await deploy("MockPriceFeed.sol", "MockPriceFeed", [8, 1n * 10n ** 8n]);

  const daiUsdPrimary = await deploy("MockPriceFeed.sol", "MockPriceFeed", [8, 1n * 10n ** 8n]);
  const daiUsdFallback = await deploy("MockPriceFeed.sol", "MockPriceFeed", [8, 1n * 10n ** 8n]);

  const btcUsdPrimary = await deploy("MockPriceFeed.sol", "MockPriceFeed", [8, 65000n * 10n ** 8n]);
  const btcUsdFallback = await deploy("MockPriceFeed.sol", "MockPriceFeed", [8, 64800n * 10n ** 8n]);

  const oracle = await deploy("OracleRouter.sol", "OracleRouter", []);
  const dex = await deploy("OracleDex.sol", "OracleDex", [oracle.address, 30]);

  const heartbeat = 86400;

  async function setFeed(token, primary, fallback) {
    await sendAndWait(
      oracle.contract.setFeedConfig(token, primary, fallback, heartbeat, { nonce: nonce++ })
    );
  }

  const NATIVE = ethers.ZeroAddress;
  await setFeed(NATIVE, ethUsdPrimary.address, ethUsdFallback.address);
  await setFeed(usdc.address, usdcUsdPrimary.address, usdcUsdFallback.address);
  await setFeed(usdt.address, usdtUsdPrimary.address, usdtUsdFallback.address);
  await setFeed(dai.address, daiUsdPrimary.address, daiUsdFallback.address);
  await setFeed(wbtc.address, btcUsdPrimary.address, btcUsdFallback.address);

  console.log("Oracle feeds configured.");

  async function approveAndFund(tokenObj, amount) {
    await sendAndWait(tokenObj.contract.approve(dex.address, amount, { nonce: nonce++ }));
    await sendAndWait(dex.contract.fundToken(tokenObj.address, amount, { nonce: nonce++ }));
  }

  await sendAndWait(dex.contract.fundNative({ value: ethers.parseEther("200"), nonce: nonce++ }));

  await approveAndFund(usdc, 500_000n * 10n ** 6n);
  await approveAndFund(usdt, 500_000n * 10n ** 6n);
  await approveAndFund(dai, 500_000n * 10n ** 18n);
  await approveAndFund(wbtc, 10n * 10n ** 8n);

  console.log("DEX funded with demo liquidity.");

  const deployment = {
    chainId: network.chainId.toString(),
    rpcUrl: DEFAULT_RPC,
    deployer: wallet.address,
    nativeSymbol: "ETH",
    oracle: oracle.address,
    dex: dex.address,
    tokens: {
      ETH: NATIVE,
      USDC: usdc.address,
      USDT: usdt.address,
      DAI: dai.address,
      WBTC: wbtc.address
    },
    feeds: {
      ETH: { primary: ethUsdPrimary.address, fallback: ethUsdFallback.address },
      USDC: { primary: usdcUsdPrimary.address, fallback: usdcUsdFallback.address },
      USDT: { primary: usdtUsdPrimary.address, fallback: usdtUsdFallback.address },
      DAI: { primary: daiUsdPrimary.address, fallback: daiUsdFallback.address },
      WBTC: { primary: btcUsdPrimary.address, fallback: btcUsdFallback.address }
    },
    demoNotes: {
      feeBps: 30,
      heartbeatSeconds: heartbeat
    }
  };

  if (!fs.existsSync(DEPLOYMENTS_DIR)) {
    fs.mkdirSync(DEPLOYMENTS_DIR, { recursive: true });
  }

  const outFile = path.join(DEPLOYMENTS_DIR, "localhost.json");
  fs.writeFileSync(outFile, JSON.stringify(deployment, null, 2));
  console.log(`Saved deployment file to ${outFile}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
