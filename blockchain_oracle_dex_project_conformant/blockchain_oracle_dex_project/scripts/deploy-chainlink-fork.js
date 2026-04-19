const fs = require("fs");
const path = require("path");
require("dotenv").config();
const { ethers } = require("ethers");

const ROOT = path.join(__dirname, "..");
const ARTIFACTS = path.join(ROOT, "artifacts", "contracts");
const DEPLOYMENTS_DIR = path.join(ROOT, "deployments");
const CONFIG_PATH = path.join(ROOT, "configs", "chainlink.ethereum-mainnet.json");

const DEFAULT_RPC = process.env.RPC_URL || "http://127.0.0.1:8545";
const DEFAULT_PK =
  process.env.DEPLOYER_PRIVATE_KEY ||
  "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80";

function loadArtifact(contractFile, contractName) {
  const file = path.join(ARTIFACTS, contractFile, `${contractName}.json`);
  return JSON.parse(fs.readFileSync(file, "utf8"));
}

function loadConfig() {
  return JSON.parse(fs.readFileSync(CONFIG_PATH, "utf8"));
}

async function main() {
  const provider = new ethers.JsonRpcProvider(DEFAULT_RPC);
  const wallet = new ethers.Wallet(DEFAULT_PK, provider);
  const network = await provider.getNetwork();
  const config = loadConfig();

  console.log("Deploying strict-conformance mode with account:", wallet.address);
  console.log("Connected chain ID:", network.chainId.toString());
  console.log("RPC URL:", DEFAULT_RPC);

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

  async function readPrimaryPrice(primaryFeedAddress) {
    const artifact = loadArtifact("interfaces/AggregatorV3Interface.sol", "AggregatorV3Interface");
    const feed = new ethers.Contract(primaryFeedAddress, artifact.abi, provider);
    const decimals = await feed.decimals();
    const roundData = await feed.latestRoundData();
    const answer = roundData[1];
    const updatedAt = roundData[3];
    if (answer <= 0n) {
      throw new Error(`Primary feed ${primaryFeedAddress} returned a non-positive answer`);
    }
    console.log(`Primary feed ${primaryFeedAddress} price=${answer.toString()} decimals=${decimals} updatedAt=${updatedAt}`);
    return { answer, decimals, updatedAt: Number(updatedAt) };
  }

  const usdc = await deploy("SimpleERC20.sol", "SimpleERC20", [
    "USD Coin Demo",
    "USDC",
    6,
    2_000_000n * 10n ** 6n,
  ]);

  const usdt = await deploy("SimpleERC20.sol", "SimpleERC20", [
    "Tether Demo",
    "USDT",
    6,
    2_000_000n * 10n ** 6n,
  ]);

  const dai = await deploy("SimpleERC20.sol", "SimpleERC20", [
    "Dai Demo",
    "DAI",
    18,
    2_000_000n * 10n ** 18n,
  ]);

  const wbtc = await deploy("SimpleERC20.sol", "SimpleERC20", [
    "Wrapped Bitcoin Demo",
    "WBTC",
    8,
    50_000n * 10n ** 8n,
  ]);

  const tokenAddresses = {
    ETH: ethers.ZeroAddress,
    USDC: usdc.address,
    USDT: usdt.address,
    DAI: dai.address,
    WBTC: wbtc.address,
  };

  const fallbackFeeds = {};
  const primarySnapshots = {};

  for (const symbol of Object.keys(config.assets)) {
    const primaryFeed = config.assets[symbol].primaryFeed;
    const snapshot = await readPrimaryPrice(primaryFeed);
    primarySnapshots[symbol] = {
      feed: primaryFeed,
      answer: snapshot.answer.toString(),
      decimals: Number(snapshot.decimals),
      updatedAt: snapshot.updatedAt,
    };
    const fallback = await deploy("MockPriceFeed.sol", "MockPriceFeed", [Number(snapshot.decimals), snapshot.answer]);
    fallbackFeeds[symbol] = fallback;
  }

  const oracle = await deploy("OracleRouter.sol", "OracleRouter", []);
  const dex = await deploy("OracleDex.sol", "OracleDex", [oracle.address, 30]);

  for (const symbol of Object.keys(config.assets)) {
    const asset = config.assets[symbol];
    const tokenAddress = tokenAddresses[symbol];
    await sendAndWait(
      oracle.contract.setFeedConfig(
        tokenAddress,
        asset.primaryFeed,
        fallbackFeeds[symbol].address,
        asset.heartbeatSeconds,
        { nonce: nonce++ }
      )
    );
    console.log(`Configured ${symbol}: primary=${asset.primaryFeed} fallback=${fallbackFeeds[symbol].address}`);
  }

  async function approveAndFund(tokenObj, amount) {
    await sendAndWait(tokenObj.contract.approve(dex.address, amount, { nonce: nonce++ }));
    await sendAndWait(dex.contract.fundToken(tokenObj.address, amount, { nonce: nonce++ }));
  }

  await sendAndWait(dex.contract.fundNative({ value: ethers.parseEther("200"), nonce: nonce++ }));
  await approveAndFund(usdc, 500_000n * 10n ** 6n);
  await approveAndFund(usdt, 500_000n * 10n ** 6n);
  await approveAndFund(dai, 500_000n * 10n ** 18n);
  await approveAndFund(wbtc, 10n * 10n ** 8n);

  const deployment = {
    mode: "strict-conformance-chainlink-mainnet-fork",
    description:
      "Local demo deployment that reads real-world prices from external Chainlink Ethereum mainnet feeds over a Hardhat fork and uses local fallback feeds for redundancy.",
    chainId: network.chainId.toString(),
    rpcUrl: DEFAULT_RPC,
    oracleMode: "external-chainlink-primary-with-local-fallback",
    sourceNetwork: config.network,
    deployer: wallet.address,
    nativeSymbol: "ETH",
    oracle: oracle.address,
    dex: dex.address,
    tokens: tokenAddresses,
    feedConfig: Object.fromEntries(
      Object.keys(config.assets).map((symbol) => [
        symbol,
        {
          tokenAddress: tokenAddresses[symbol],
          primaryFeed: config.assets[symbol].primaryFeed,
          fallbackFeed: fallbackFeeds[symbol].address,
          heartbeatSeconds: config.assets[symbol].heartbeatSeconds,
          primarySourceKind: "external-chainlink",
          fallbackSourceKind: "local-mock",
          primarySnapshot: primarySnapshots[symbol],
        },
      ])
    ),
    demoNotes: {
      feeBps: 30,
      liveDataOrigin: "Chainlink Ethereum mainnet price feeds",
      refreshHint: "Restart the forked Hardhat node to refresh to the newest Chainlink onchain prices.",
    },
  };

  if (!fs.existsSync(DEPLOYMENTS_DIR)) {
    fs.mkdirSync(DEPLOYMENTS_DIR, { recursive: true });
  }

  const outFile = path.join(DEPLOYMENTS_DIR, "chainlink-mainnet-fork.json");
  fs.writeFileSync(outFile, JSON.stringify(deployment, null, 2));
  console.log(`Saved deployment file to ${outFile}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
