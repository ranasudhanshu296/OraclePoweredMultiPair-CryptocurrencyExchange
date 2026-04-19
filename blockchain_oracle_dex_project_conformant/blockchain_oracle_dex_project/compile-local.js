const fs = require('fs');
const path = require('path');
const solc = require('solc');

const ROOT = __dirname;
const CONTRACTS_DIR = path.join(ROOT, 'contracts');
const ARTIFACTS_DIR = path.join(ROOT, 'artifacts', 'contracts');

function walk(dir) {
  let files = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, entry.name);
    if (entry.isDirectory()) files = files.concat(walk(p));
    else if (entry.isFile() && p.endsWith('.sol')) files.push(p);
  }
  return files;
}

const files = walk(CONTRACTS_DIR);
const sources = {};
for (const file of files) {
  const rel = path.relative(ROOT, file).replace(/\\/g, '/');
  sources[rel] = { content: fs.readFileSync(file, 'utf8') };
}

const input = {
  language: 'Solidity',
  sources,
  settings: {
    optimizer: { enabled: true, runs: 200 },
    evmVersion: 'paris',
    outputSelection: {
      '*': {
        '*': ['abi', 'evm.bytecode.object', 'evm.deployedBytecode.object']
      }
    }
  }
};

const output = JSON.parse(solc.compile(JSON.stringify(input)));
if (output.errors) {
  const errors = output.errors.filter(e => e.severity === 'error');
  for (const e of output.errors) console.error(e.formattedMessage || e.message);
  if (errors.length) process.exit(1);
}

for (const [sourceName, contracts] of Object.entries(output.contracts)) {
  for (const [contractName, data] of Object.entries(contracts)) {
    const outDir = path.join(ARTIFACTS_DIR, path.basename(sourceName));
    fs.mkdirSync(outDir, { recursive: true });
    const artifact = {
      _format: 'hh-sol-artifact-1',
      contractName,
      sourceName,
      abi: data.abi,
      bytecode: '0x' + (data.evm?.bytecode?.object || ''),
      deployedBytecode: '0x' + (data.evm?.deployedBytecode?.object || ''),
      linkReferences: data.evm?.bytecode?.linkReferences || {},
      deployedLinkReferences: data.evm?.deployedBytecode?.linkReferences || {}
    };
    fs.writeFileSync(path.join(outDir, `${contractName}.json`), JSON.stringify(artifact, null, 2));
    console.log(`Wrote artifact: ${sourceName} -> ${contractName}`);
  }
}
