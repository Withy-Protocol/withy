// Read-only check of a testnet deployment: node check-deployment.mjs <deployment> <deployer>
// Proves that the deployment came from our bytecode, then runs the site's own code against it.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createPublicClient, getContractAddress, http } from 'viem';
import { testnetContracts } from './addresses.mjs';
import { open, units } from './src/core.mjs';
import { newSeed } from './src/keys.mjs';
import { publicKey, sign } from './src/pq.mjs';

// Add the transaction hash for an older deployment: the public server forgets old state within hours.
const [deployment, deployer, hash] = process.argv.slice(2), rpc = 'https://rpc.testnet.chain.robinhood.com';
const pub = createPublicClient({ transport: http(rpc, { retryCount: 5 }) });
const same = (a, b) => a.toLowerCase() === b.toLowerCase();

const count = await pub.getTransactionCount({ address: deployer });
const nonce = [...Array(count).keys()].find((n) => same(getContractAddress({ from: deployer, nonce: BigInt(n) }), deployment));
assert.notEqual(nonce, undefined, 'not deployed by this wallet');
// The block in which the wallet's nonce went past `nonce` holds the deployment.
async function search() {
let hi = await pub.getBlockNumber(), lo = hi;
for (let step = 500n; await pub.getTransactionCount({ address: deployer, blockNumber: lo }) > nonce; step *= 2n) { hi = lo; lo -= step; }
while (hi - lo > 1n) { const m = (hi + lo) / 2n; (await pub.getTransactionCount({ address: deployer, blockNumber: m }) > nonce) ? hi = m : lo = m; }
return (await pub.getBlock({ blockNumber: hi, includeTransactions: true })).transactions.find((t) => same(t.from, deployer) && t.nonce === nonce);
}
const tx = hash ? await pub.getTransaction({ hash }) : await search();
const { bytecode } = JSON.parse(readFileSync(new URL('../../contracts/out/TestnetDeployment.sol/TestnetDeployment.json', import.meta.url)));
assert.ok(tx && tx.to === null && same(tx.input, bytecode.object), 'the deployed code is not ours');
const receipt = await pub.getTransactionReceipt({ hash: tx.hash });
assert.equal(receipt.status, 'success'); assert.ok(same(receipt.contractAddress, deployment));
console.log('ok deployed from our exact bytecode', tx.hash, 'gas', receipt.gasUsed, 'fee ETH', Number(receipt.gasUsed * receipt.effectiveGasPrice) / 1e18);

const w = await open({ chainId: 46630, chainName: 'Robinhood Chain Testnet', rpc, testnet: true, deployment, contracts: testnetContracts(deployment) });
console.log('ok basket', w.basket, w.symbols.join(' '));
const p = await w.plan(250_000000n);
console.log('ok weave 250 would cost', units(p.cost, 6), 'for', units(p.baskets), 'baskets');
const seeds = { main: newSeed('main'), recovery: newSeed('recovery') }, d = w.trial(deployment);
for (const [kind, check] of [['main', w.checkMain], ['recovery', w.checkRecovery]]) {
  const pk = publicKey(kind, seeds[kind]), s = sign(kind, seeds[kind], d);
  assert.equal(await check(pk, d, s), true); s[9] ^= 1; assert.equal(await check(pk, d, s), false);
  console.log('ok', kind, 'key: good signature accepted, damaged one refused');
}
