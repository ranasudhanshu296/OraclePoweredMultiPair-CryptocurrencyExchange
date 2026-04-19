require("dotenv").config();

const mainnetForkUrl = process.env.MAINNET_FORK_RPC_URL;

/** @type import('hardhat/config').HardhatUserConfig */
module.exports = {
  solidity: {
    version: "0.8.24",
    settings: {
      optimizer: { enabled: true, runs: 200 }
    }
  },
  networks: {
    hardhat: mainnetForkUrl
      ? {
          forking: {
            url: mainnetForkUrl
          }
        }
      : {},
    localhost: {
      url: process.env.RPC_URL || "http://127.0.0.1:8545"
    }
  }
};
