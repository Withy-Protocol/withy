// After the deployment: node check-mainnet.mjs <transaction hash>
// Proves that the code on chain is ours, checks every setting, and builds the mainnet site in dist/mainnet.
// Reads only. Sends nothing and publishes nothing.
import { stamp } from './stamp.mjs';
import assert from 'node:assert/strict';
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createPublicClient, decodeDeployData, getAddress, http, parseAbi } from 'viem';
import { open, units as show } from './src/core.mjs';
import { newSeed } from './src/keys.mjs';
import { BASKET_USD, RPC, STOCKS, USDG, SWAP_ROUTER, mainnetConfig } from './mainnet.mjs';
import { artifact, deployData, survey } from './prepare-mainnet.mjs';
import { publicKey, sign } from './src/pq.mjs';

export async function check(hash, rpc = RPC) {
  const pub = createPublicClient({ transport: http(rpc, { retryCount: 5 }) });
  const [tx, receipt] = await Promise.all([pub.getTransaction({ hash }), pub.getTransactionReceipt({ hash })]);
  assert.equal(receipt.status, 'success'); assert.equal(tx.to, null);
  const { args: [name, symbol, units, cap] } = decodeDeployData({ abi: artifact.abi, bytecode: artifact.bytecode.object, data: tx.input });
  assert.equal(tx.input.toLowerCase(), deployData(name, symbol, units, cap).toLowerCase(), 'the deployed code is not ours');
  const deployment = getAddress(receipt.contractAddress), config = mainnetConfig(deployment, rpc), c = config.contracts;
  console.log('ok deployed from our exact bytecode:', deployment);

  const view = (address, f) => pub.readContract({ address, abi: parseAbi([`function ${f}`]), functionName: f.split('(')[0] });
  for (const n of ['basket', 'router', 'knots']) assert.equal(await view(deployment, `${n}() view returns (address)`), c[n]);
  assert.equal(await view(c.knots, 'implementation() view returns (address)'), c.implementation);
  for (const n of ['mldsa', 'slhdsa']) assert.equal(await view(c.implementation, `${n}() view returns (address)`), c[n]);
  assert.deepEqual(await view(c.basket, 'tokens() view returns (address[])'), c.tokens);
  assert.equal(await view(c.router, 'usdg() view returns (address)'), USDG);
  assert.equal(await view(c.router, 'swapRouter() view returns (address)'), SWAP_ROUTER);
  assert.deepEqual(await view(c.router, 'fees() view returns (uint24[])'), STOCKS.map((s) => s.fee));
  assert.deepEqual(await view(c.basket, 'units() view returns (uint256[])'), units);
  assert.equal(await view(c.basket, 'maxSupply() view returns (uint256)'), cap);
  console.log(`ok ${name} (${symbol}), at most ${show(cap)} baskets, every address where it should be`);

  const list = await survey(rpc), value = list.map((s, i) => Number(units[i]) / 1e18 * s.price), sum = value.reduce((a, b) => a + b);
  list.forEach((s, i) => { const w = value[i] / sum * 100; console.log('  ', s.symbol.padEnd(6), `${w.toFixed(1)}%`); assert.ok(Math.abs(w - s.weight) < 2, `${s.symbol} should be ${s.weight}%`); });
  assert.ok(Math.abs(sum / BASKET_USD - 1) < .05); console.log(`ok one basket holds stocks worth $${sum.toFixed(2)}`);

  const w = await open(config), p = await w.plan(10_000000n);
  console.log('ok weave 10 would cost', show(p.cost, 6), 'USDG for', show(p.baskets), 'baskets');
  const d = w.trial(deployment);
  for (const [kind, ask] of [['main', w.checkMain], ['recovery', w.checkRecovery]]) {
    const seed = newSeed(kind), pk = publicKey(kind, seed), s = sign(kind, seed, d);
    assert.equal(await ask(pk, d, s), true); s[9] ^= 1; assert.equal(await ask(pk, d, s), false);
    console.log('ok', kind, 'key: good signature accepted, damaged one refused');
  }
  return config;
}

const swap = (s, a, b) => { assert.equal(s.split(a).length, 2, `not found once: ${a}`); return s.replace(a, () => b); };
/** The testnet site in web/ with the mainnet settings, texts and security header. */
export function buildSite(config, dir) {
  const from = new URL('../../web/', import.meta.url), text = (f) => readFileSync(new URL(f, from), 'utf8');
  rmSync(dir, { recursive: true, force: true }); mkdirSync(dir, { recursive: true });
  cpSync(from, dir, { recursive: true });
  writeFileSync(new URL('config.js', dir), `// Written by tools/web/check-mainnet.mjs after it checked the deployment.\nwindow.WITHY_CONFIG = ${JSON.stringify(config, null, 2)};\n`);
  writeFileSync(new URL('_headers', dir), swap(text('_headers'), 'https://rpc.testnet.chain.robinhood.com', new URL(config.rpc).origin));
  const page = text('index.html'), old = /<p([^>]*)>This version runs on Robinhood Chain Testnet[\s\S]*?<\/p>/.exec(page);
  assert.ok(old, 'the question about starting has changed');
  const { basket } = config.contracts, launched = swap(swap(page, 'Live on testnet. Try it with free test tokens.', config.note), '</span> contract address goes here at launch</p>',
    `</span> basket token: <a href="${config.explorer}/address/${basket}" target="_blank" rel="noopener noreferrer" style="text-decoration: underline; text-underline-offset: 3px; overflow-wrap: anywhere">${basket}</a></p>`);
  writeFileSync(new URL('index.html', dir), swap(launched, old[0], `<p${old[1]}>A browser wallet on Robinhood Chain (chain ID 4663), USDG to pay for the stocks and a little ETH for gas. This is real money and the contracts have not been audited, so only use an amount you can afford to lose. Stock Tokens may not be sold to U.S. persons or in several other countries, so weaving is closed there. Check the rules where you live as well. Untie, redeem, claim and recover work from everywhere.</p>`));
  stamp(dir);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const hash = process.argv[2]; assert.match(hash ?? '', /^0x[0-9a-f]{64}$/i, 'usage: node check-mainnet.mjs <transaction hash>');
  buildSite(await check(hash), new URL('dist/mainnet/', import.meta.url));
  console.log('\nThe mainnet site is in tools/web/dist/mainnet. Look at it with: node serve.mjs mainnet');
}
