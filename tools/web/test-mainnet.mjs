// The whole mainnet path on a private copy of Robinhood Chain: today's amounts, the deployment, the check
// afterwards, and then the site's own code with real pools, real Stock Tokens and real signatures.
// Needs `forge build` and internet. Nothing is sent to a real network. About a minute.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { createPublicClient, createWalletClient, getAddress, http, parseAbi, parseUnits } from 'viem';
import { CHAIN_ID, RPC, STOCKS, USDG, SWAP_ROUTER } from './mainnet.mjs';
import { deployData, survey, unitsFor } from './prepare-mainnet.mjs';
import { buildSite, check } from './check-mainnet.mjs';
import { explain, open } from './src/core.mjs';
import { newSeed } from './src/keys.mjs';
import * as pqSync from './src/pq.mjs';
import { onRequestGet } from './functions/region.js';

const port = 8597, rpc = `http://127.0.0.1:${port}`;
const exe = process.platform === 'win32' ? join(homedir(), '.foundry/bin/anvil.exe') : 'anvil';
const anvil = spawn(exe, ['--port', port, '--fork-url', RPC, '--silent', '--retries', '10', '--no-storage-caching'], { stdio: 'ignore' });
const chain = { id: CHAIN_ID, name: 'copy', nativeCurrency: { name: 'E', symbol: 'ETH', decimals: 18 }, rpcUrls: { default: { http: [rpc] } } };
const pub = createPublicClient({ chain, transport: http(rpc, { timeout: 60_000 }), pollingInterval: 50 }), wallet = createWalletClient({ chain, transport: http(rpc, { timeout: 60_000 }) });
const ask = (method, ...params) => pub.request({ method, params });
let passed = 0; const test = async (name, f) => { const t = Date.now(); await f(); passed++; console.log('ok', name, `${((Date.now() - t) / 1000).toFixed(1)}s`); };
const fails = async (p, want) => { try { await p; } catch (e) { assert.match(explain(e), want); return; } assert.fail(`expected: ${want}`); };
const abi = parseAbi(['function transfer(address,uint256) returns (bool)', 'function balanceOf(address) view returns (uint256)', 'function approve(address,uint256) returns (bool)',
  'struct P { address tokenIn; address tokenOut; uint24 fee; address recipient; uint256 amountIn; uint256 amountOutMinimum; uint160 sqrtPriceLimitX96; }', 'function exactInputSingle(P p) payable returns (uint256)']);

try {
  for (let i = 0; ; i++) { try { await pub.getChainId(); break; } catch (e) { if (i > 100) throw e; await new Promise((r) => setTimeout(r, 200)); } }
  const [alice, bob, whale] = (await wallet.getAddresses()).map((a) => getAddress(a));
  const USDG_POOL = '0x' + (await pub.readContract({ address: '0x1f7d7550b1b028f7571e69a784071f0205fd2efa', abi: parseAbi(['function getPool(address,address,uint24) view returns (address)']), functionName: 'getPool', args: [USDG, '0x0Bd7D308f8E1639FAb988df18A8011f41EAcAD73', 100] })).slice(2);
  await ask('anvil_impersonateAccount', USDG_POOL); await ask('anvil_setBalance', USDG_POOL, '0xde0b6b3a7640000');
  const give = (to, n) => wallet.writeContract({ account: USDG_POOL, address: USDG, abi, functionName: 'transfer', args: [to, n] }).then((hash) => pub.waitForTransactionReceipt({ hash }));
  const holds = (t, a) => pub.readContract({ address: t, abi, functionName: 'balanceOf', args: [a] });

  let config, w, hash;
  await test('today\'s amounts, the deployment and the check afterwards', async () => {
    const list = await survey(rpc), units = unitsFor(list);
    hash = await wallet.sendTransaction({ account: alice, data: deployData('Withy test', 'TEST', units, parseUnits('10', 18)) });
    assert.equal((await pub.waitForTransactionReceipt({ hash })).status, 'success');
    config = await check(hash, rpc); w = await open(config);
  });
  await test('a deployment with wrong amounts or other code does not pass the check', async () => {
    const units = unitsFor(await survey(rpc)); units[4] *= 3n;
    const bad = await wallet.sendTransaction({ account: alice, data: deployData('Withy test', 'TEST', units, 10n ** 19n) }); await pub.waitForTransactionReceipt({ hash: bad });
    await assert.rejects(check(bad, rpc), /should be/);
    const input = deployData('Withy test', 'TEST', units, 10n ** 19n), other = await wallet.sendTransaction({ account: alice, data: `${input}00` }); await pub.waitForTransactionReceipt({ hash: other });
    await assert.rejects(check(other, rpc));
  });
  await test('the mainnet site points at mainnet only', async () => {
    const dir = new URL('dist/test/', import.meta.url); buildSite(config, dir);
    const all = ['index.html', 'config.js', '_headers', 'docs.html'].map((f) => readFileSync(new URL(f, dir), 'utf8')).join('\n');
    assert.ok(!/testnet\.chain|46630|free test tokens/i.test(all));
    const version = (u) => { const v = readFileSync(new URL('index.html', u), 'utf8').match(/\?v=\w+/g); assert.equal(v.length, 2); assert.equal(v[0], v[1]); return v[0]; };
    assert.notEqual(version(dir), version(new URL('../../web/', import.meta.url)), 'returning visitors would keep the testnet scripts'); const home = readFileSync(new URL('index.html', dir), 'utf8'); assert.ok(!/0x[0-9a-f]{40}/i.test(home), 'the home page must not show a contract address'); assert.ok(home.includes('$WITHY</span> contract address goes here at launch</p>')); assert.ok(readFileSync(new URL('docs.js', dir), 'utf8').includes('Basket contract (not the $WITHY coin)')); assert.ok(existsSync(new URL('withy.js', dir)) && existsSync(new URL('og.png', dir))); rmSync(dir, { recursive: true });
  });

  await test('buying is closed in every listed region and where the place is unknown', async () => {
    const closed = async (country) => (await onRequestGet({ request: { cf: country === null ? undefined : { country } } }).json()).closed;
    for (const c of ['US', 'PR', 'CA', 'GB', 'CH', 'AE', 'CU', 'BY', 'IR', 'KP', 'RU', 'SY', 'UA', 'SS', 'SD', 'MM', 'VE', 'T1', 'XX', '', null]) assert.equal(await closed(c), true, String(c));
    for (const c of ['ID', 'SG', 'JP', 'DE', 'BR']) assert.equal(await closed(c), false, c);
    assert.equal(config.region, '/region');
  });

  w.attach(wallet, bob);
  await test('weave with real pools never spends more than asked', async () => {
    await give(bob, 1000_000000n); await fails(w.faucet(), /./);
    for (const max of [10_000000n, 250_000000n]) {
      const a = await w.balances(), p = await w.plan(max); await w.fairPrice(p.baskets); await w.weave(max, p); const b = await w.balances();
      assert.equal(b.baskets - a.baskets, p.baskets); assert.ok(a.usdg - b.usdg <= max && a.usdg - b.usdg >= max * 98n / 100n);
    }
    const p = await w.plan(740_000000n); await fails(w.weave(740_000000n, { ...p, baskets: 10n ** 19n }), /supply limit/);
  });

  const keys = {}; let vault, before;
  const signer = (k) => async (d) => pqSync.sign(k.kind, k.seed, d);
  const key = (kind) => { const seed = newSeed(kind); return { kind, seed, publicKey: pqSync.publicKey(kind, seed) }; };
  await test('tie, refuse a thief, untie', async () => {
    keys.main = key('main'); keys.recovery = key('recovery'); before = (await w.balances()).baskets;
    vault = (await w.tie(before, keys.main.publicKey, keys.recovery.publicKey)).vault;
    w.attach(wallet, whale); await fails(w.untie(vault, keys.main, signer(keys.main)), /does not own/);
    w.attach(wallet, bob); const wrong = key('main'); await fails(w.untie(vault, wrong, signer(wrong)), /not the main key/);
    assert.equal(await w.untie(vault, keys.main, signer(keys.main)), before); assert.equal((await w.balances()).baskets, before);
  });
  await test('redeem pays out real Stock Tokens', async () => {
    const half = before / 2n; assert.deepEqual(await w.shortRedeem(half), []); assert.deepEqual(await w.redeem(half), []);
    for (const s of STOCKS) assert.ok(await holds(s.token, bob) > 0n, s.symbol);
  });
  await test('nothing is bought while a small pool is pushed up', async () => {
    const small = 10n ** 17n; await w.fairPrice(small); const undo = await ask('evm_snapshot');
    await give(whale, 40_000_000000n);
    const go = async (o) => { const h = await wallet.writeContract({ account: whale, abi, ...o }); assert.equal((await pub.waitForTransactionReceipt({ hash: h })).status, 'success'); };
    await go({ address: USDG, functionName: 'approve', args: [SWAP_ROUTER, 2n ** 255n] });
    const push = (amountIn) => go({ address: SWAP_ROUTER, functionName: 'exactInputSingle', args: [{ tokenIn: USDG, tokenOut: STOCKS[4].token, fee: STOCKS[4].fee, recipient: whale, amountIn, amountOutMinimum: 0n, sqrtPriceLimitX96: 0n }] });
    // Push step by step. It must still buy just under the limit, and refuse as soon as the price is past it.
    const spot = async () => Number((await pub.readContract({ address: STOCKS[4].pool, abi: parseAbi(['function slot0() view returns (uint160,int24,uint16,uint16,uint16,uint8,bool)']), functionName: 'slot0' }))[1]);
    const start = await spot(); let spent = 0, up = 0;
    while (up < .035) {
      await push(1_000_000000n); spent += 1000; assert.ok(spent <= 30000); up = 1.0001 ** Math.abs(await spot() - start) - 1;
      if (up < .02) await w.fairPrice(small); // the pool fee of 0.3% counts as well
    }
    await fails(w.fairPrice(small), /IBM costs far more/); console.log(`   it took $${spent} to push IBM up ${(up * 100).toFixed(1)}%`);
    await push(BigInt(39_000 - spent) * 1_000000n); // Nearly nothing left to buy: the steps of the weave command must stop somewhere.
    await fails(w.plan(10_000000n).then((p) => w.fairPrice(p.baskets)), /IBM (cannot be bought|costs far more)|too small|No steady price/); await ask('evm_revert', undo); await w.fairPrice(small);
  });
  await test('recovery moves the vault to a new wallet and key after three days', async () => {
    const left = (await w.balances()).baskets, main = key('main'), recovery = key('recovery'), next = key('main');
    const v = (await w.tie(left, main.publicKey, recovery.publicKey)).vault;
    w.attach(wallet, whale); await w.startRecovery(v, recovery, next.publicKey, signer(recovery));
    await ask('evm_increaseTime', 3 * 86400 - 60); await ask('evm_mine'); await fails(w.finishRecovery(v), /three days/);
    await ask('evm_increaseTime', 120); await ask('evm_mine'); await w.finishRecovery(v);
    w.attach(wallet, bob); await fails(w.untie(v, main, signer(main)), /does not own/);
    w.attach(wallet, whale); assert.equal(await w.untie(v, next, signer(next)), left);
    await w.redeem(left); assert.equal(await pub.readContract({ address: w.basket, abi: parseAbi(['function totalSupply() view returns (uint256)']), functionName: 'totalSupply' }), 0n);
  });
  console.log(`${passed} of 9 groups passed`);
} finally { anvil.kill(); }
