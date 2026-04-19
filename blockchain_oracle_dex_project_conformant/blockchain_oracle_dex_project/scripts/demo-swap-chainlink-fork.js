const fs = require("fs");
const path = require("path");
require("dotenv").config();
const { ethers } = require("ethers");

const ROOT = path.join(__dirname, "..");
const DEPLOYMENT = JSON.parse(
  fs.readFileSync(path.join(ROOT, "deployments", "chainlink-mainnet-fork.json"), "utf8")
);

const DEFAULT_RPC = process.env.RPC_URL || DEPLOYMENT.rpcUrl || "http://127.0.0.1:8545";
const DEFAULT_PK =
  process.env.DEPLOYER_PRIVATE_KEY ||
  "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80";

function loadArtifact(contractFile, contractName) {
  const file = path.join(ROOT, "artifacts", "contracts", contractFile, `${contractName}.json`);
  return JSON.parse(fs.readFileSync(file, "utf8"));
}

async function main() {
  const provider = new ethers.JsonRpcProvider(DEFAULT_RPC);
  const wallet = new ethers.Wallet(DEFAULT_PK, provider);

  const dexArtifact = loadArtifact("OracleDex.sol", "OracleDex");
  const tokenArtifact = loadArtifact("SimpleERC20.sol", "SimpleERC20");

  const dex = new ethers.Contract(DEPLOYMENT.dex, dexArtifact.abi, wallet);
  const usdc = new ethers.Contract(DEPLOYMENT.tokens.USDC, tokenArtifact.abi, wallet);

  const amountIn = 100n * 10n ** 6n;
  console.log("Approving 100 USDC on strict-conformance deployment...");
  let tx = await usdc.approve(DEPLOYMENT.dex, amountIn);
  await tx.wait();

  const quote = await dex.quoteSwap(DEPLOYMENT.tokens.USDC, DEPLOYMENT.tokens.ETH, amountIn);
  const netOut = quote[2];
  console.log("Quoted ETH output from live Chainlink pricing:", ethers.formatEther(netOut), "ETH");

  const latestBlock = await provider.getBlock("latest");
  const deadline = latestBlock.timestamp + 120;
  tx = await dex.swapExactInput(DEPLOYMENT.tokens.USDC, DEPLOYMENT.tokens.ETH, amountIn, 0, deadline);
  const receipt = await tx.wait();
  console.log("Swap complete. Tx hash:", receipt.hash);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
