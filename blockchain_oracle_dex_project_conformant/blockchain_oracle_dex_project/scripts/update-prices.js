const fs = require("fs");
const path = require("path");
require("dotenv").config();
const { ethers } = require("ethers");

const ROOT = path.join(__dirname, "..");
const DEPLOYMENT = JSON.parse(fs.readFileSync(path.join(ROOT, "deployments", "localhost.json"), "utf8"));
const DEFAULT_RPC = process.env.RPC_URL || DEPLOYMENT.rpcUrl || "http://127.0.0.1:8545";
const DEFAULT_PK =
  process.env.DEPLOYER_PRIVATE_KEY ||
  "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80";

function loadArtifact(contractFile, contractName) {
  const file = path.join(ROOT, "artifacts", "contracts", contractFile, `${contractName}.json`);
  return JSON.parse(fs.readFileSync(file, "utf8"));
}

async function main() {
  const symbol = (process.argv[2] || "ETH").toUpperCase();
  const newPrice = process.argv[3];

  if (!newPrice) {
    console.log("Usage: node scripts/update-prices.js ETH 2200");
    process.exit(1);
  }

  const provider = new ethers.JsonRpcProvider(DEFAULT_RPC);
  const wallet = new ethers.Wallet(DEFAULT_PK, provider);
  const feedArtifact = loadArtifact("MockPriceFeed.sol", "MockPriceFeed");
  const feedAddress = DEPLOYMENT.feeds[symbol]?.primary;

  if (!feedAddress) {
    throw new Error(`No primary feed found for symbol ${symbol}`);
  }

  const feed = new ethers.Contract(feedAddress, feedArtifact.abi, wallet);
  const priceE8 = BigInt(Math.round(Number(newPrice) * 1e8));

  const tx = await feed.setAnswer(priceE8);
  await tx.wait();

  console.log(`Updated ${symbol} primary price feed to ${newPrice} USD`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
