const { expect } = require('chai');
const fs = require('fs');
const path = require('path');
const hre = require('hardhat');
const { ethers } = require('ethers');

const ROOT = path.join(__dirname, '..');
const ARTIFACTS = path.join(ROOT, 'artifacts', 'contracts');
const CONFIG_PATH = path.join(ROOT, 'configs', 'chainlink.ethereum-mainnet.json');
const ETH = ethers.ZeroAddress;

function artifact(contractFile, contractName) {
  return JSON.parse(
    fs.readFileSync(path.join(ARTIFACTS, contractFile, `${contractName}.json`), 'utf8')
  );
}

async function deploy(contractFile, contractName, signer, args = []) {
  const a = artifact(contractFile, contractName);
  const factory = new ethers.ContractFactory(a.abi, a.bytecode, signer);
  const c = await factory.deploy(...args);
  await c.waitForDeployment();
  return c;
}

async function expectRevert(promise, message) {
  try {
    await promise;
    throw new Error('Expected transaction to revert');
  } catch (err) {
    const text = String(err?.shortMessage || err?.message || err);
    expect(text).to.include(message);
  }
}

async function increaseTime(seconds) {
  await hre.network.provider.send('evm_increaseTime', [seconds]);
  await hre.network.provider.send('evm_mine');
}

function toE8(value) {
  return ethers.parseUnits(String(value), 8);
}

describe('Oracle DEX vulnerability fixes', function () {
  let provider;
  let owner;
  let user;
  let oracle;
  let dex;
  let usdc;
  let feedEthPrimary;
  let feedEthFallback;
  let feedUsdc;

  beforeEach(async function () {
    await hre.network.provider.send('hardhat_reset', []);
    provider = new ethers.BrowserProvider(hre.network.provider);
    owner = await provider.getSigner(0);
    user = await provider.getSigner(1);

    usdc = await deploy('SimpleERC20.sol', 'SimpleERC20', owner, [
      'USD Coin Demo',
      'USDC',
      6,
      ethers.parseUnits('2000000', 6)
    ]);

    const Feed = { file: 'MockPriceFeed.sol', name: 'MockPriceFeed' };
    feedEthPrimary = await deploy(Feed.file, Feed.name, owner, [8, toE8(3500)]);
    feedEthFallback = await deploy(Feed.file, Feed.name, owner, [8, toE8(3500)]);
    feedUsdc = await deploy(Feed.file, Feed.name, owner, [8, toE8(1)]);

    oracle = await deploy('OracleRouter.sol', 'OracleRouter', owner, []);
    await (await oracle.setFeedConfig(ETH, await feedEthPrimary.getAddress(), await feedEthFallback.getAddress(), 3600)).wait();
    await (await oracle.setFeedConfig(await usdc.getAddress(), await feedUsdc.getAddress(), ETH, 86400)).wait();

    dex = await deploy('OracleDex.sol', 'OracleDex', owner, [await oracle.getAddress(), 30]);
    await (await dex.fundNative({ value: ethers.parseEther('200') })).wait();
    await (await usdc.approve(await dex.getAddress(), ethers.parseUnits('500000', 6))).wait();
    await (await dex.fundToken(await usdc.getAddress(), ethers.parseUnits('500000', 6))).wait();

    await (await usdc.transfer(await user.getAddress(), ethers.parseUnits('1000', 6))).wait();
    const usdcUser = usdc.connect(user);
    await (await usdcUser.approve(await dex.getAddress(), ethers.parseUnits('1000', 6))).wait();
  });

  it('fixes the WBTC Chainlink feed address typo in config', async function () {
    const cfg = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));
    expect(cfg.tokens.WBTC.primaryFeed).to.equal('0xF4030086522a5bEEa4988F8cA5B36dbC97BeE88c');
  });

  it('uses the lower fallback price when feeds diverge by more than 5%', async function () {
    await (await feedEthFallback.setAnswer((toE8(3500) * 90n) / 100n)).wait();
    const result = await oracle.getBestPrice(ETH);
    expect(result[0]).to.equal((toE8(3500) * 90n) / 100n);
    expect(result[1].toLowerCase()).to.equal((await feedEthFallback.getAddress()).toLowerCase());
  });

  it('rejects expired swaps via deadline protection', async function () {
    const dexUser = dex.connect(user);
    await expectRevert(
      dexUser.swapExactInput(await usdc.getAddress(), ETH, ethers.parseUnits('100', 6), 0, 1),
      'transaction expired'
    );
  });

  it('blocks quoteSwap and swapExactInput while paused', async function () {
    await (await dex.pause()).wait();
    await expectRevert(
      dex.quoteSwap(await usdc.getAddress(), ETH, ethers.parseUnits('100', 6)),
      'contract is paused'
    );
    await expectRevert(
      dex.connect(user).swapExactInput(await usdc.getAddress(), ETH, ethers.parseUnits('100', 6), 0, 9999999999),
      'contract is paused'
    );
  });

  it('allows a normal swap with a valid future deadline', async function () {
    const dexUser = dex.connect(user);
    const latestBlock = await provider.getBlock('latest');
    const deadline = Number(latestBlock.timestamp) + 120;
    const quote = await dex.quoteSwap(await usdc.getAddress(), ETH, ethers.parseUnits('100', 6));
    const userBalBefore = await provider.getBalance(await user.getAddress());
    const tx = await dexUser.swapExactInput(await usdc.getAddress(), ETH, ethers.parseUnits('100', 6), quote[2], deadline);
    const receipt = await tx.wait();
    const userBalAfter = await provider.getBalance(await user.getAddress());
    expect(userBalAfter).to.be.greaterThan(userBalBefore - receipt.fee);
  });
});
