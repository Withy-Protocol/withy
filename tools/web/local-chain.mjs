// A throwaway chain on this computer with everything deployed, and config.local.js pointing at it.
import { spawn } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { testnetContracts } from './addresses.mjs';

const rpc = 'http://127.0.0.1:8545';
const call = async (method, params = []) => {
  const j = await (await fetch(rpc, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) })).json();
  if (j.error) throw new Error(j.error.message); return j.result;
};
const exe = process.platform === 'win32' ? join(homedir(), '.foundry/bin/anvil.exe') : 'anvil';
const anvil = spawn(exe, ['--port', '8545', '--chain-id', '46630', '--silent'], { stdio: 'ignore' });
for (const s of ['SIGINT', 'SIGTERM', 'exit']) process.on(s, () => { anvil.kill(); if (s !== 'exit') process.exit(); });
for (let i = 0; ; i++) { try { await call('eth_chainId'); break; } catch (e) { if (i > 50) throw e; await new Promise((r) => setTimeout(r, 100)); } }
const { bytecode } = JSON.parse(readFileSync(new URL('../../contracts/out/TestnetDeployment.sol/TestnetDeployment.json', import.meta.url)));
const [from] = await call('eth_accounts');
const hash = await call('eth_sendTransaction', [{ from, data: bytecode.object, gas: '0x1c9c380' }]);
let receipt;
for (let i = 0; !(receipt = await call('eth_getTransactionReceipt', [hash])); i++) { if (i > 100) throw new Error('no receipt'); await new Promise((r) => setTimeout(r, 100)); }
if (receipt.status !== '0x1') throw new Error('deployment failed');
const { contractAddress } = receipt;
writeFileSync(new URL('config.local.js', import.meta.url), `// Written by local-chain.mjs. The same shape as web/config.js after a deployment.
window.WITHY_CONFIG = ${JSON.stringify({ testnet: true, chainId: 46630, chainName: 'Robinhood Chain Testnet', rpc, explorer: '', deployment: contractAddress, contracts: testnetContracts(contractAddress), note: 'Local test chain. Test tokens without value. The contracts have not been audited.' }, null, 2)};
`);
console.log('deployment', contractAddress);
