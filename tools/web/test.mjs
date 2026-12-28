// Runs the site's chain code from start to finish on a throwaway local chain (anvil), with the same
// contracts and real post-quantum signatures. Needs `forge build` first. No real network is touched.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { createPublicClient, createWalletClient, encodeAbiParameters, http, keccak256, parseAbi, toFunctionSelector } from 'viem';
import { testnetContracts } from './addresses.mjs';
import { explain, open, orderDigest, vaultAddress } from './src/core.mjs';
import { newSeed, seal, unseal } from './src/keys.mjs';
import * as pqSync from './src/pq.mjs';

const port = 8599, rpc = `http://127.0.0.1:${port}`;
const exe = process.platform === 'win32' ? join(homedir(), '.foundry/bin/anvil.exe') : 'anvil';
const anvil = spawn(exe, ['--port', port, '--chain-id', '46630', '--silent'], { stdio: 'ignore' });
const chain = { id: 46630, name: 'local', nativeCurrency: { name: 'E', symbol: 'ETH', decimals: 18 }, rpcUrls: { default: { http: [rpc] } } };
const pub = createPublicClient({ chain, transport: http(rpc), pollingInterval: 50 });
const wallet = createWalletClient({ chain, transport: http(rpc) });
const pq = { publicKey: async (...a) => pqSync.publicKey(...a) };
const signer = (key) => async (d) => pqSync.sign(key.kind, key.seed, d);
let passed = 0;
const test = async (name, f) => { await f(); passed++; console.log('ok', name); };
const fails = async (p, want) => { try { await p; } catch (e) { assert.match(explain(e), want); return; } assert.fail(`expected: ${want}`); };

try {
  for (let i = 0; ; i++) { try { await pub.getChainId(); break; } catch (e) { if (i > 50) throw e; await new Promise((r) => setTimeout(r, 100)); } }
  const [alice, bob, thief] = await wallet.getAddresses();
  const art = JSON.parse(readFileSync(new URL('../../contracts/out/TestnetDeployment.sol/TestnetDeployment.json', import.meta.url)));
  const hash = await wallet.sendTransaction({ account: alice, data: art.bytecode.object });
  const { contractAddress: deployment, status } = await pub.waitForTransactionReceipt({ hash });
  assert.equal(status, 'success');
  const w = await open({ chainId: 46630, chainName: 'local', rpc, testnet: true, deployment, contracts: testnetContracts(deployment) });
  const as = (a) => w.attach(wallet, a);
  const later = async (s) => { await pub.request({ method: 'evm_increaseTime', params: [s] }); await pub.request({ method: 'evm_mine' }); };

  const view = (address, f, args = []) => pub.readContract({ address, abi: parseAbi([`function ${f}`]), functionName: f.split('(')[0], args });
  await test('addresses worked out here are the ones on chain', async () => {
    const c = testnetContracts(deployment);
    for (const n of ['basket', 'router', 'knots']) assert.equal(await view(deployment, `${n}() view returns (address)`), c[n]);
    assert.equal(await view(deployment, 'exchange() view returns (address)'), c.quoter);
    assert.equal(await view(c.router, 'usdg() view returns (address)'), c.usdg);
    assert.deepEqual(await view(c.basket, 'tokens() view returns (address[])'), c.tokens);
    assert.equal(await view(c.knots, 'implementation() view returns (address)'), c.implementation);
    for (const n of ['mldsa', 'slhdsa']) assert.equal(await view(c.implementation, `${n}() view returns (address)`), c[n]);
    const [k, r] = ['0x' + '11'.repeat(32), '0x' + '22'.repeat(32)];
    assert.equal(await view(c.knots, 'vaultOf(address,bytes32,bytes32) view returns (address)', [bob, k, r]), vaultAddress(c, bob, k, r));
  });

  as(alice);
  await test('faucet and weave never spend more than asked', async () => {
    await fails(w.weave(250_000000n, { baskets: 1n }), /You have 0 USDG/);
    await w.faucet();
    for (const max of [10_000000n, 250_000000n]) {
      const a = await w.balances(), p = await w.plan(max);
      await w.weave(max, p);
      const b = await w.balances();
      assert.equal(b.baskets - a.baskets, p.baskets);
      assert.ok(a.usdg - b.usdg <= max && a.usdg - b.usdg >= max * 98n / 100n);
    }
    await fails(w.plan(1n), /too small|./);
    await fails(w.redeem(10n ** 24n), /Not enough balance/);
  });

  const pass = 'a long test passphrase', files = {}, keys = {};
  let vault;
  await test('key files open only as they were saved', async () => {
    const seeds = { main: newSeed('main'), recovery: newSeed('recovery') };
    const pk = { main: await pq.publicKey('main', seeds.main), recovery: await pq.publicKey('recovery', seeds.recovery) };
    vault = await w.vaultFor(alice, pk.main, pk.recovery);
    for (const kind of ['main', 'recovery']) {
      files[kind] = await seal({ kind, seed: seeds[kind], publicKey: pk[kind], chainId: 46630, vault, owner: alice }, pass);
      assert.ok(!files[kind].includes(Buffer.from(seeds[kind]).toString('hex')), 'seed in clear text');
      keys[kind] = await unseal(files[kind], pass, kind, pq);
      assert.deepEqual(keys[kind].seed, seeds[kind]);
    }
    assert.notDeepEqual(seeds.main, seeds.recovery.slice(0, 32));
    await fails(unseal(files.main, 'another passphrase', 'main', pq), /Wrong passphrase/);
    await fails(unseal(files.main, pass, 'recovery', pq), /needs the recovery key/);
    await fails(unseal(files.main.replace(vault, bob), pass, 'main', pq), /Wrong passphrase/);
    await fails(unseal(files.main.replace('"iterations": 600000', '"iterations": 1000'), pass, 'main', pq), /Wrong passphrase/);
    await fails(unseal('hello', pass, 'main', pq), /not a Withy key file/);
    await fails(seal({ kind: 'main', seed: seeds.main }, 'short'), /at least 12/);
  });

  await test('both keys are checked by the contracts before tying', async () => {
    const d = w.trial(vault), sig = { main: await signer(keys.main)(d), recovery: await signer(keys.recovery)(d) };
    assert.equal(await w.checkMain(keys.main.publicKey, d, sig.main), true);
    assert.equal(await w.checkRecovery(keys.recovery.publicKey, d, sig.recovery), true);
    sig.main[9] ^= 1; sig.recovery[9] ^= 1;
    assert.equal(await w.checkMain(keys.main.publicKey, d, sig.main), false);
    assert.equal(await w.checkRecovery(keys.recovery.publicKey, d, sig.recovery), false);
  });

  await test('tie, refused thieves, untie', async () => {
    const { baskets } = await w.balances();
    const v = await w.tie(baskets, keys.main.publicKey, keys.recovery.publicKey);
    assert.equal(v.vault, vault); assert.equal(v.held, baskets); assert.equal((await w.balances()).baskets, 0n);
    as(thief); await fails(w.untie(vault, keys.main, signer(keys.main)), /does not own/);
    as(alice);
    const seed = newSeed('main'), wrong = { kind: 'main', seed, publicKey: await pq.publicKey('main', seed) };
    await fails(w.untie(vault, wrong, signer(wrong)), /not the main key/);
    await fails(w.untie(vault, keys.main, signer(wrong)), /refused the signature/);
    assert.equal(await w.untie(vault, keys.main, signer(keys.main)), baskets);
    assert.equal((await w.balances()).baskets, baskets);
  });

  await test('recovery hands the vault to a new wallet and key after three days', async () => {
    // Money can be added to a vault with a plain transfer.
    const { baskets } = await w.balances();
    const h = await wallet.writeContract({ account: alice, address: w.basket, abi: parseAbi(['function transfer(address,uint256) returns (bool)']), functionName: 'transfer', args: [vault, baskets] });
    await pub.waitForTransactionReceipt({ hash: h });
    const seed = newSeed('main'), next = { kind: 'main', seed, publicKey: await pq.publicKey('main', seed) };
    as(bob);
    await fails(w.finishRecovery(vault), /No recovery/);
    // A server that swaps the order for "give the vault to the thief" gets no signature at all.
    const lie = orderDigest(46630, vault, 'Recover', [keccak256('0x66'), thief, 0n, 2n ** 60n]);
    const selector = toFunctionSelector('recoveryDigest(bytes32,address,uint256,uint256)');
    let lies = 0, signed = 0;
    const evil = createServer(async (q, r) => {
      let b = ''; for await (const c of q) b += c;
      const m = JSON.parse(b), swap = m.method === 'eth_call' && m.params[0].data.startsWith(selector); if (swap) lies++;
      const out = swap ? JSON.stringify({ jsonrpc: '2.0', id: m.id, result: lie }) : await (await fetch(rpc, { method: 'POST', headers: { 'content-type': 'application/json' }, body: b })).text();
      r.writeHead(200, { 'content-type': 'application/json' }).end(out);
    });
    await new Promise((y) => evil.listen(0, '127.0.0.1', y));
    try {
      const v = await open({ ...w.config, rpc: `http://127.0.0.1:${evil.address().port}` }); v.attach(wallet, bob);
      await fails(v.startRecovery(vault, keys.recovery, next.publicKey, async (d) => { signed++; return signer(keys.recovery)(d); }), /wrong message to sign/);
      assert.equal(lies, 1); assert.equal(signed, 0); assert.equal((await w.vaultInfo(vault)).pending, null);
    } finally { evil.closeAllConnections(); evil.close(); }
    const p = await w.startRecovery(vault, keys.recovery, next.publicKey, signer(keys.recovery));
    assert.equal(p.newOwner, bob);
    await later(3 * 86400 - 60); await fails(w.finishRecovery(vault), /not over yet/);
    await later(61); await w.finishRecovery(vault);
    as(alice); await fails(w.untie(vault, keys.main, signer(keys.main)), /does not own/);
    as(bob); await fails(w.untie(vault, keys.main, signer(keys.main)), /not the main key/);
    assert.equal(await w.untie(vault, next, signer(next)), baskets);
  });

  await test('a stock burned by its issuer is kept as a claim, not given up', async () => {
    const { baskets } = await w.balances(), t = w.tokens[0];
    // The balance of the basket in the first stock: OpenZeppelin's ERC20 keeps balances in slot 0.
    const slot = keccak256(encodeAbiParameters([{ type: 'address' }, { type: 'uint256' }], [w.basket, 0n]));
    const set = (v) => pub.request({ method: 'anvil_setStorageAt', params: [t, slot, v] });
    const held = await view(t, 'balanceOf(address) view returns (uint256)', [w.basket]);
    assert.ok(held > 0n); await set('0x' + '0'.repeat(64));
    assert.equal(await view(t, 'balanceOf(address) view returns (uint256)', [w.basket]), 0n);
    assert.deepEqual(await w.redeem(baskets / 2n), [w.symbols[0]]);
    const claim = (await w.balances()).claims[0]; assert.ok(claim > 0n);
    await set('0x' + held.toString(16).padStart(64, '0')); await w.claim(0);
    assert.equal(await view(t, 'balanceOf(address) view returns (uint256)', [bob]), claim);
  });

  await test('a partly burned stock can be kept as a claim or taken reduced', async () => {
    const { baskets } = await w.balances(), amount = baskets / 2n, t = w.tokens[0];
    const slot = keccak256(encodeAbiParameters([{ type: 'address' }, { type: 'uint256' }], [w.basket, 0n]));
    const bal = (a) => view(t, 'balanceOf(address) view returns (uint256)', [a]);
    const set = (v) => pub.request({ method: 'anvil_setStorageAt', params: [t, slot, '0x' + v.toString(16).padStart(64, '0')] });
    assert.deepEqual(await w.shortRedeem(amount), []);
    const held = await bal(w.basket); await set(held / 2n);
    const [x, ...none] = await w.shortRedeem(amount);
    assert.equal(none.length, 0); assert.equal(x.i, 0); assert.ok(x.now >= x.full / 2n - 1n && x.now <= x.full / 2n + 1n);
    const undo = await pub.request({ method: 'evm_snapshot' });
    const b0 = await bal(bob); assert.deepEqual(await w.redeem(amount), []);
    assert.equal(await bal(bob) - b0, x.now, 'taken now: exactly what was shown');
    assert.equal((await w.balances()).claims[0], 0n);
    await pub.request({ method: 'evm_revert', params: [undo] });
    assert.deepEqual(await w.redeem(amount, [0]), []);
    const { claims } = await w.balances(); assert.equal(claims[0], x.full);
    const [c] = await w.shortClaims(claims); assert.ok(c.now < c.full);
    await set(held); assert.deepEqual(await w.shortClaims(claims), []);
    await w.claim(0); assert.equal(await bal(bob) - b0, x.full, 'kept: paid in full once restored');
  });

  await test('a busy server is not mistaken for a stuck stock', async () => {
    const { baskets } = await w.balances(), sel = [toFunctionSelector('redeem(uint256,address)'), toFunctionSelector('redeemSkipping(uint256,address,uint256)')];
    for (const mode of ['429', 'internal']) {
      let busy = 0, sent = 0;
      const srv = createServer(async (q, r) => {
        let b = ''; for await (const c of q) b += c;
        const m = JSON.parse(b);
        if (m.method === 'eth_call' && sel.some((s) => m.params[0].data.startsWith(s))) {
          busy++; if (mode === '429') return r.writeHead(429).end();
          return r.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ jsonrpc: '2.0', id: m.id, error: { code: -32603, message: 'Internal error' } }));
        }
        r.writeHead(200, { 'content-type': 'application/json' }).end(await (await fetch(rpc, { method: 'POST', headers: { 'content-type': 'application/json' }, body: b })).text());
      });
      await new Promise((y) => srv.listen(0, '127.0.0.1', y));
      try {
        const v = await open({ ...w.config, rpc: `http://127.0.0.1:${srv.address().port}` });
        v.attach({ writeContract: async () => { sent++; throw new Error('must not be reached'); } }, bob);
        await assert.rejects(v.redeem(baskets)); assert.ok(busy > 0); assert.equal(sent, 0, mode);
      } finally { srv.closeAllConnections(); srv.close(); }
    }
  });

  await test('only real vaults can be watched', async () => {
    assert.equal(await w.isVault(vault), true);
    for (const a of [w.basket, w.knots, w.config.contracts.implementation, bob]) assert.equal(await w.isVault(a), false);
  });

  await test('redeem returns all five stocks', async () => {
    const { baskets } = await w.balances();
    assert.deepEqual(await w.redeem(baskets), []);
    for (const t of w.tokens) assert.ok(await pub.readContract({ address: t, abi: parseAbi(['function balanceOf(address) view returns (uint256)']), functionName: 'balanceOf', args: [bob] }) > 0n);
  });
  console.log(`${passed} of 11 groups passed`);
} finally { anvil.kill(); }
