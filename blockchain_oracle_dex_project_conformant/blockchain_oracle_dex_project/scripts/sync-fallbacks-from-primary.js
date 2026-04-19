const fs = require("fs");
const path = require("path");
require("dotenv").config();
const { ethers } = require("ethers");

const ROOT = path.join(__dirname, "..");
const DEFAULT_DEPLOYMENT = path.join(ROOT, "deployments", "chainlink-mainnet-fork.json");
const DEFAULT_RPC = process.env.RPC_URL || "http://127.0.0.1:8545";
const DEFAULT_PK =
  process.env.DEPLOYER_PRIVATE_KEY ||
  "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80";

function loadArtifact(contractFile, contractName) {
  const file = path.join(ROOT, "artifacts", "contracts", contractFile, `${contractName}.json`);
  return JSON.parse(fs.readFileSync(file, "utf8"));
}

async function main() {
  const deploymentPath = process.argv[2] || DEFAULT_DEPLOYMENT;
  const deployment = JSON.parse(fs.readFileSync(deploymentPath, "utf8"));

  const provider = new ethers.JsonRpcProvider(DEFAULT_RPC);
  const wallet = new ethers.Wallet(DEFAULT_PK, provider);
  const aggregatorArtifact = loadArtifact("interfaces/AggregatorV3Interface.sol", "AggregatorV3Interface");
  const mockArtifact = loadArtifact("MockPriceFeed.sol", "MockPriceFeed");

  for (const [symbol, cfg] of Object.entries(deployment.feedConfig || {})) {
    const primary = new ethers.Contract(cfg.primaryFeed, aggregatorArtifact.abi, provider);
    const fallback = new ethers.Contract(cfg.fallbackFeed, mockArtifact.abi, wallet);
    const roundData = await primary.latestRoundData();
    const answer = roundData[1];
    if (answer <= 0n) {
      throw new Error(`Primary feed for ${symbol} returned non-positive answer`);
    }
    const tx = await fallback.setAnswer(answer);
    await tx.wait();
    console.log(`Synced fallback for ${symbol} to ${answer.toString()}`);
  }

  console.log("All fallback feeds synced from primary Chainlink feeds.");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
