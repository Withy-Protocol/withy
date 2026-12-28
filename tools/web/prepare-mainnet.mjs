// Reads today's prices and writes setup/mainnet.js for the deployment page. Sends nothing.
//   node prepare-mainnet.mjs "<token name>" <SYMBOL> <most baskets that can exist>
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createPublicClient, encodeDeployData, getAddress, http, parseAbi, parseUnits } from 'viem';
import { BASKET_USD, BEACON, CHAIN_ID, QUOTER, RPC, STOCKS, SWAP_ROUTER, USDG, V3_FACTORY } from './mainnet.mjs';

export const artifact = JSON.parse(readFileSync(new URL('../../contracts/out/MainnetDeployment.sol/MainnetDeployment.json', import.meta.url)));
const abi = parseAbi([
  'function symbol() view returns (string)', 'function decimals() view returns (uint8)', 'function paused() view returns (bool)',
  'function getPool(address,address,uint24) view returns (address)', 'function factory() view returns (address)',
  'function token0() view returns (address)', 'function observe(uint32[]) view returns (int56[], uint160[])',
  'function slot0() view returns (uint160,int24,uint16,uint16,uint16,uint8,bool)', 'function balanceOf(address) view returns (uint256)',
  'function latestRoundData() view returns (uint80,int256,uint256,uint256,uint80)',
]);
const BEACON_SLOT = '0xa3f0ad74e5423aebfd80d3ef4346578335a9a72aeaee59ff6cb3582b35133d50';

/** Checks every address on chain and reads the 30-minute average price of each stock. Throws if anything is off. */
export async function survey(rpc = RPC) {
  const pub = createPublicClient({ transport: http(rpc, { retryCount: 5 }) });
  const read = (address, functionName, args = []) => pub.readContract({ address, abi, functionName, args });
  assert.equal(await pub.getChainId(), CHAIN_ID);
  assert.equal(await read(USDG, 'symbol'), 'USDG'); assert.equal(await read(USDG, 'decimals'), 6);
  for (const a of [QUOTER, SWAP_ROUTER]) assert.equal(await read(a, 'factory'), V3_FACTORY);
  return Promise.all(STOCKS.map(async (s) => {
    const [symbol, decimals, paused, beacon, pool, token0, [ticks], [, tick], depth, round] = await Promise.all([
      read(s.token, 'symbol'), read(s.token, 'decimals'), read(s.token, 'paused'), pub.getStorageAt({ address: s.token, slot: BEACON_SLOT }),
      read(V3_FACTORY, 'getPool', [USDG, s.token, s.fee]), read(s.pool, 'token0'), read(s.pool, 'observe', [[1800, 0]]), read(s.pool, 'slot0'),
      read(USDG, 'balanceOf', [s.pool]), s.feed ? read(s.feed, 'latestRoundData') : null]);
    assert.equal(symbol, s.symbol); assert.equal(decimals, 18); assert.equal(paused, false, `${symbol} is paused`);
    assert.equal(getAddress(`0x${beacon.slice(-40)}`), BEACON, `${symbol} is not a Stock Token`); assert.equal(pool, s.pool);
    const price = (t) => 1.0001 ** (token0 === USDG ? -t : t) * 1e12, average = price(Number(ticks[1] - ticks[0]) / 1800), now = price(tick);
    assert.ok(Math.abs(now / average - 1) < .03, `${symbol} is moving too fast: ${now} now, ${average} on average`);
    const feed = round && Number(round[1]) / 1e8;
    if (feed) assert.ok(Math.abs(average / feed - 1) < .05, `${symbol}: pool ${average}, Chainlink ${feed}`);
    assert.ok(depth > 20_000_000000n, `${symbol} pool is too small now`);
    return { ...s, price: average, now, feed, feedAge: round && Date.now() / 1000 - Number(round[3]), depth: Number(depth) / 1e6 };
  }));
}
/** Raw amounts per basket, so that one basket is worth BASKET_USD at the agreed weights. */
export const unitsFor = (list) => list.map((s) => parseUnits((BASKET_USD * s.weight / 100 / s.price).toFixed(15), 18));
export const deployData = (name, symbol, units, cap) => encodeDeployData({ abi: artifact.abi, bytecode: artifact.bytecode.object, args: [name, symbol, units, cap] });

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [name, symbol, max] = process.argv.slice(2);
  assert.ok(name && /^[A-Za-z][A-Za-z0-9]{1,10}$/.test(symbol ?? '') && /^\d+$/.test(max ?? '') && max !== '0', 'usage: node prepare-mainnet.mjs "<token name>" <SYMBOL> <most baskets>');
  assert.ok(!/robinhood|hood/i.test(name + symbol), 'no Robinhood brand in the name or the ticker');
  const list = await survey(), units = unitsFor(list), cap = parseUnits(max, 18);
  for (const [i, s] of list.entries()) console.log(s.symbol.padEnd(6), `${s.weight}%`.padEnd(5), `pool $${s.price.toFixed(2)}`.padEnd(14),
    (s.feed ? `Chainlink $${s.feed.toFixed(2)}, ${(s.feedAge / 3600).toFixed(0)} h old` : 'no Chainlink feed').padEnd(34), `${units[i]} per basket`);
  const plan = { made: Date.now(), name, symbol, maxBaskets: max, units: units.map(String), cap: String(cap),
    stocks: list.map((s) => ({ symbol: s.symbol, weight: s.weight, price: s.price })), data: deployData(name, symbol, units, cap) };
  writeFileSync(new URL('setup/mainnet.js', import.meta.url), `window.WITHY_PLAN = ${JSON.stringify(plan)};\n`);
  console.log(`\n${name} (${symbol}), at most ${max} baskets, about $${(max * BASKET_USD).toLocaleString('en-US')}. Good for two hours: http://localhost:8000/setup/mainnet.html`);
}
