// Everything that reads from or writes to the chain. No page code in here, so tests can run it in Node.
//
// The RPC server is not trusted with anything that decides where money goes. Contract addresses come
// from config.js, and vault addresses and the messages the keys sign are worked out right here.
import {
  BaseError, ContractFunctionRevertedError, UserRejectedRequestError, bytesToHex, concat, createPublicClient,
  defineChain, encodeAbiParameters, formatUnits, getAddress, getContractAddress, hashTypedData, http, keccak256,
  parseAbi, toBytes, toHex, zeroAddress,
} from 'viem';

const erc20 = parseAbi([
  'function balanceOf(address) view returns (uint256)', 'function allowance(address,address) view returns (uint256)',
  'function approve(address,uint256) returns (bool)', 'function symbol() view returns (string)',
  'function faucet()', 'error NotAllowed()',
]);
const quoterAbi = parseAbi([
  'struct Q { address tokenIn; address tokenOut; uint256 amount; uint24 fee; uint160 sqrtPriceLimitX96; }',
  'function quoteExactOutputSingle(Q q) returns (uint256 amountIn, uint160, uint32, uint256)',
]);
const basketErrors = [
  'error MaxSupplyExceeded()', 'error Underbacked(address token)', 'error NothingToClaim()', 'error ZeroAmount()',
  'error ERC20InsufficientBalance(address sender, uint256 balance, uint256 needed)',
];
const basketAbi = parseAbi([
  'function totalSupply() view returns (uint256)',
  'function maxSupply() view returns (uint256)', 'function previewMint(uint256) view returns (uint256[])',
  'function claims(address,address) view returns (uint256)', 'function units() view returns (uint256[])',
  'function liability(address) view returns (uint256)', 'error NothingToPay(address token)',
  'function redeem(uint256,address) returns (uint256[])', 'function redeemSkipping(uint256,address,uint256) returns (uint256[])',
  'function claim(address,address) returns (uint256)', ...basketErrors,
]);
const routerAbi = parseAbi([
  'function fees() view returns (uint24[])',
  'function weave(uint256 baskets, uint256 maxUsdg, uint256 deadline) returns (uint256)',
  'error DeadlinePassed()', 'error TooMuchRequested()', ...basketErrors,
]);
const factoryAbi = parseAbi([
  'function tie(address,uint256,bytes32,bytes32) returns (address)',
  'error ZeroAmount()', 'error EmptyKey()', 'error VaultExists(address vault)',
]);
const vaultAbi = parseAbi([
  'function owner() view returns (address)', 'function keyHash() view returns (bytes32)', 'function recoveryKey() view returns (bytes32)',
  'function untieNonce() view returns (uint256)', 'function recoveryNonce() view returns (uint256)',
  'function pending() view returns (bytes32 newKeyHash, address newOwner, uint64 readyAt)',
  'function untieDigest(address,address,uint256,uint256,uint256) view returns (bytes32)',
  'function recoveryDigest(bytes32,address,uint256,uint256) view returns (bytes32)',
  'function untie(address,address,uint256,uint256,bytes,bytes)', 'function startRecovery(bytes32,address,uint256,bytes)',
  'function finishRecovery()',
  'error NotOwner()', 'error BadKey()', 'error BadSignature()', 'error DeadlinePassed()', 'error NoRecovery()', 'error TooEarly(uint256 readyAt)',
]);
const poolAbi = parseAbi(['function token0() view returns (address)', 'function observe(uint32[]) view returns (int56[], uint160[])']);
const feedAbi = parseAbi(['function latestRoundData() view returns (uint80, int256, uint256, uint256, uint80)']);
const mldsaAbi = parseAbi(['function verify(uint8 set, bytes publicKey, bytes message, bytes signature) view returns (bool)']);
const slhdsaAbi = parseAbi(['function verify(bytes32 recoveryKey, bytes32 digest, bytes signature) view returns (bool)']);

const MESSAGES = {
  MaxSupplyExceeded: 'The basket is at its supply limit.', Underbacked: 'The basket is short of a stock. Weaving is off.',
  NothingToClaim: 'Nothing to claim.', TooMuchRequested: 'The price moved. Nothing was spent.',
  DeadlinePassed: 'That took too long. Try again.', NotOwner: 'This wallet does not own the vault.',
  BadKey: 'That is not the main key of this vault.', BadSignature: 'The vault refused the signature.',
  VaultExists: 'These keys already have a vault.', TooEarly: 'The three days are not over yet.',
  NoRecovery: 'No recovery is running.', ERC20InsufficientBalance: 'Not enough balance.', NotAllowed: 'Not available here.',
};
// The same types as KnotMessage.sol.
const ORDERS = {
  Untie: [['token', 'address'], ['to', 'address'], ['amount', 'uint256'], ['nonce', 'uint256'], ['deadline', 'uint256']],
  Recover: [['newKeyHash', 'bytes32'], ['newOwner', 'address'], ['nonce', 'uint256'], ['deadline', 'uint256']],
};
/** What a key signs, for one chain and one vault. */
export function orderDigest(chainId, vault, primaryType, values) {
  const types = { [primaryType]: ORDERS[primaryType].map(([name, type]) => ({ name, type })) };
  const message = Object.fromEntries(ORDERS[primaryType].map(([name], i) => [name, values[i]]));
  return hashTypedData({ domain: { name: 'Withy Knot', version: '1', chainId, verifyingContract: vault }, types, primaryType, message });
}
/** The address KnotFactory.tie gives an owner and two keys. */
export function vaultAddress({ knots, implementation }, owner, keyHash, recoveryKey) {
  const salt = keccak256(encodeAbiParameters([{ type: 'address' }, { type: 'bytes32' }, { type: 'bytes32' }], [owner, keyHash, recoveryKey]));
  const bytecode = concat(['0x3d602d80600a3d3981f3363d3d373d3d3d363d73', implementation, '0x5af43d82803e903d91602b57fd5bf3']);
  return getContractAddress({ opcode: 'CREATE2', from: knots, salt, bytecode });
}

/** True if a contract said no. A busy or unreachable server is not a no, even if it answers with an error. */
export function refused(e) {
  if (!(e instanceof BaseError) || !e.walk((x) => x instanceof ContractFunctionRevertedError)) return false;
  return !!e.walk((x) => x?.code === 3 || !!x?.data?.errorName || (typeof x?.details === 'string' && /revert|out of gas|opcode/i.test(x.details)));
}

/** One short line for the terminal. */
export function explain(e) {
  if (e instanceof BaseError) {
    if (e.walk((x) => x instanceof UserRejectedRequestError || x?.code === 4001)) return 'Cancelled in your wallet.';
    const r = e.walk((x) => x instanceof ContractFunctionRevertedError);
    if (r?.data?.errorName === 'Error') return `A contract refused: ${r.data.args?.[0] || 'no reason given'}`;
    if (r?.data?.errorName) return MESSAGES[r.data.errorName] ?? r.data.errorName;
    if (/insufficient funds/i.test(e.message)) return 'Not enough ETH for gas.';
    return e.shortMessage.split('\n')[0];
  }
  if (e?.code === 4001) return 'Cancelled in your wallet.';
  return String(e?.message ?? e).split('\n')[0];
}

export const units = (v, d = 18) => {
  const n = Number(formatUnits(v, d));
  return v > 0n && n < 0.0001 ? '<0.0001' : n.toLocaleString('en-US', { maximumFractionDigits: 4 });
};

export async function open(config) {
  const chain = defineChain({
    id: config.chainId, name: config.chainName, testnet: config.testnet,
    nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 },
    rpcUrls: { default: { http: [config.rpc] } },
    blockExplorers: config.explorer ? { default: { name: 'Explorer', url: config.explorer } } : undefined,
  });
  const pub = createPublicClient({ chain, transport: http(config.rpc, { retryCount: 4 }), pollingInterval: 1000 });
  const read = (address, abi, functionName, args = [], more = {}) => pub.readContract({ address, abi, functionName, args, ...more });
  if (await pub.getChainId() !== config.chainId) throw new Error('The network answered with another chain ID.');

  // getAddress refuses a missing or mistyped address.
  const [basket, router, knots, usdg, quoter, mldsa, slhdsa] = ['basket', 'router', 'knots', 'usdg', 'quoter', 'mldsa', 'slhdsa']
    .map((name) => getAddress(config.contracts[name]));
  const tokens = config.contracts.tokens.map((t) => getAddress(t));
  getAddress(config.contracts.implementation);
  const [fees, ...symbols] = await Promise.all([read(router, routerAbi, 'fees'), ...tokens.map((t) => read(t, erc20, 'symbol'))]);

  let wallet = null, account = null;
  const now = async () => (await pub.getBlock()).timestamp;

  /** Dry run first, so that a refusal costs nothing and has a readable reason. Then wait for it. */
  async function send(address, abi, functionName, args = []) {
    if (!wallet) throw new Error('Connect a wallet first.');
    await pub.simulateContract({ account, address, abi, functionName, args });
    const gas = await pub.estimateContractGas({ account, address, abi, functionName, args });
    const hash = await wallet.writeContract({ account, chain, address, abi, functionName, args, gas: gas * 12n / 10n });
    const receipt = await pub.waitForTransactionReceipt({ hash, timeout: 180_000 });
    if (receipt.status !== 'success') throw new Error('The transaction failed. Nothing moved.');
    return receipt;
  }
  async function allow(token, spender, amount) {
    if (await read(token, erc20, 'allowance', [account, spender]) < amount) await send(token, erc20, 'approve', [spender, amount]);
  }

  /** What each stock costs, in the smallest unit of USDG. */
  async function costsOf(need) {
    return Promise.all(need.map(async (amount, i) => (await pub.simulateContract({
      address: quoter, abi: quoterAbi, functionName: 'quoteExactOutputSingle',
      args: [{ tokenIn: usdg, tokenOut: tokens[i], amount, fee: fees[i], sqrtPriceLimitX96: 0n }],
    }).catch((e) => { throw refused(e) ? new Error(`${symbols[i]} cannot be bought right now. Try again later.`) : e; })).result[0]));
  }
  const quote = async (baskets) => (await costsOf(await read(basket, basketAbi, 'previewMint', [baskets]))).reduce((a, b) => a + b, 0n);

  /** Refuses to buy while a pool asks clearly more than its own average of the last 30 minutes. Otherwise
   *  somebody who pushes a small pool for a moment could sell to our users at that price. Returns notes about
   *  stocks that cost clearly more than Chainlink's last price, which stands still while markets are closed. */
  async function fairPrice(baskets) {
    if (!config.pools) return [];
    const need = await read(basket, basketAbi, 'previewMint', [baskets]), costs = await costsOf(need);
    const notes = await Promise.all(tokens.map(async (t, i) => {
      const pool = getAddress(config.pools[i]), feed = config.feeds?.[i];
      const [token0, [ticks], round] = await Promise.all([read(pool, poolAbi, 'token0'), read(pool, poolAbi, 'observe', [[1800, 0]]),
        feed ? read(getAddress(feed), feedAbi, 'latestRoundData') : null]);
      const tick = Number(ticks[1] - ticks[0]) / 1800, average = 1.0001 ** (getAddress(token0) === usdg ? -tick : tick);
      // A few millionths of a dollar are all rounding.
      const paid = Number(costs[i]) - 2, amount = Number(need[i]);
      if (!(paid <= amount * average * 1.03)) throw new Error(`${symbols[i]} costs far more than half an hour ago. Try again later.`);
      const over = round && round[1] > 0n ? paid / (amount * Number(round[1]) / 1e20) - 1 : 0;
      return over > .05 ? `${symbols[i]} is ${Math.round(over * 100)}% above its last market price` : null;
    }));
    return notes.filter(Boolean);
  }
  /** How many baskets `max` USDG buys, with 1% kept aside for a moving price. */
  async function plan(max) {
    const target = max * 100n / 101n;
    let baskets = 10n ** 16n;
    for (let i = 0; i < 3; i++) {
      const cost = await quote(baskets);
      if (i && cost <= target && target - cost <= target / 1000n) return { baskets, cost };
      baskets = baskets * target / cost;
      if (baskets === 0n) throw new Error('That amount is too small.');
    }
    // Rounding can end a hair above the target.
    baskets = baskets * 9995n / 10000n;
    const cost = await quote(baskets);
    if (cost > target) throw new Error('No steady price right now. Try again.');
    return { baskets, cost };
  }

  const vaultInfo = async (vault) => {
    const [owner, keyHash, recoveryKey, pending, held] = await Promise.all([
      read(vault, vaultAbi, 'owner'), read(vault, vaultAbi, 'keyHash'), read(vault, vaultAbi, 'recoveryKey'),
      read(vault, vaultAbi, 'pending'), read(basket, erc20, 'balanceOf', [vault])]);
    return { vault, owner, keyHash, recoveryKey, held, pending: pending[2] ? { newKeyHash: pending[0], newOwner: pending[1], readyAt: pending[2] } : null };
  };

  /** Which of these shares the basket cannot pay in full, because the issuer burned part of its stocks. */
  async function shortfall(shares) {
    const list = await Promise.all(tokens.map(async (t, i) => {
      if (!shares[i]) return null;
      const owed = await read(basket, basketAbi, 'liability', [t]);
      let held; try { held = await read(t, erc20, 'balanceOf', [basket]); }
      catch (e) { if (refused(e)) return null; throw e; } // A stock that fails on every call is skipped later.
      return held >= owed ? null : { i, symbol: symbols[i], full: shares[i], now: shares[i] * held / owed };
    }));
    return list.filter(Boolean);
  }

  /** The message is made here. If the network describes the same order differently, nothing gets signed. */
  async function order(vault, type, view, values) {
    const digest = orderDigest(config.chainId, vault, type, values);
    if (await read(vault, vaultAbi, view, values) !== digest) throw new Error('The network gave a wrong message to sign. Nothing was signed.');
    return digest;
  }

  return {
    config, chain, pub, basket, knots, usdg, tokens, symbols, now, vaultInfo, plan, quote, fairPrice,
    attach(w, a) { wallet = w; account = a; },
    get account() { return account; },

    async balances() {
      const [eth, dollars, baskets, ...claims] = await Promise.all([
        pub.getBalance({ address: account }), read(usdg, erc20, 'balanceOf', [account]), read(basket, erc20, 'balanceOf', [account]),
        ...tokens.map((t) => read(basket, basketAbi, 'claims', [t, account]))]);
      return { eth, usdg: dollars, baskets, claims };
    },
    faucet: () => send(usdg, erc20, 'faucet'),

    async weave(max, planned) {
      const [have, supply, cap] = await Promise.all([
        read(usdg, erc20, 'balanceOf', [account]), read(basket, basketAbi, 'totalSupply'), read(basket, basketAbi, 'maxSupply')]);
      if (have < max) throw new Error(`You have ${units(have, 6)} USDG.`);
      if (supply + planned.baskets > cap) throw new Error('The basket is at its supply limit.');
      await allow(usdg, router, max);
      return send(router, routerAbi, 'weave', [planned.baskets, max, await now() + 600n]);
    },

    /** Stocks that a redeem would pay only in part right now, and what is left of the share. */
    shortRedeem: async (amount) => shortfall((await read(basket, basketAbi, 'units')).map((u) => amount * u / 10n ** 18n)),
    /** The same for open claims, as given by balances(). */
    shortClaims: (claims) => shortfall(claims),

    /** Sends every stock it can. The ones in `keep` (positions) are left as claims, and so are stocks whose
     *  transfers a contract refuses right now. Returns the refused ones. */
    async redeem(amount, keep = []) {
      const bit = (i) => 1n << BigInt(i), all = bit(tokens.length) - 1n, kept = keep.reduce((m, i) => m | bit(i), 0n);
      const dry = (mask) => pub.simulateContract({ account, address: basket, abi: basketAbi, functionName: 'redeemSkipping', args: [amount, account, mask] });
      let mask = kept;
      try { await dry(kept); } catch (e) {
        if (!refused(e)) throw e;
        const stuck = await Promise.all(tokens.map((_, i) => kept & bit(i) ? false
          : dry(all ^ bit(i)).then(() => false, (x) => { if (refused(x)) return true; throw x; })));
        // Nothing to blame on one stock, or everything fails alike, as with too few baskets.
        if (!stuck.includes(true)) throw e;
        mask = stuck.reduce((m, s, i) => s ? m | bit(i) : m, kept);
      }
      await (mask ? send(basket, basketAbi, 'redeemSkipping', [amount, account, mask]) : send(basket, basketAbi, 'redeem', [amount, account]));
      return symbols.filter((_, i) => (mask & ~kept) & bit(i));
    },
    claim: (i) => send(basket, basketAbi, 'claim', [tokens[i], account]),

    // ------------------------------------------------------------------ knots
    vaultFor: (owner, mainKey, recoveryKey) => vaultAddress(config.contracts, owner, keccak256(mainKey), bytesToHex(recoveryKey)),

    /** A message that can never be a real order to a vault: those all start as EIP-712 hashes. */
    trial: (vault) => toBytes(keccak256(concat([toHex('Withy key check, not an order'), vault]))),
    async checkMain(publicKey, digest, signature) {
      return read(mldsa, mldsaAbi, 'verify', [1, bytesToHex(publicKey), bytesToHex(digest), bytesToHex(signature)], { gas: 30_000_000n });
    },
    async checkRecovery(publicKey, digest, signature) {
      return read(slhdsa, slhdsaAbi, 'verify', [bytesToHex(publicKey), bytesToHex(digest), bytesToHex(signature)], { gas: 30_000_000n });
    },

    async tie(amount, mainKey, recoveryKey) {
      await allow(basket, knots, amount);
      await send(knots, factoryAbi, 'tie', [basket, amount, keccak256(mainKey), bytesToHex(recoveryKey)]);
      const vault = this.vaultFor(account, mainKey, recoveryKey);
      const v = await vaultInfo(vault);
      if (v.owner !== account || v.keyHash !== keccak256(mainKey) || v.held < amount) throw new Error('The vault does not look right. Do not add to it.');
      return v;
    },

    /** `key` is an opened main key file, `sign` makes the signature in the worker. */
    async untie(vault, key, sign) {
      const v = await vaultInfo(vault);
      if (v.owner !== account) throw new Error('This wallet does not own the vault.');
      if (v.keyHash !== keccak256(key.publicKey)) throw new Error('That is not the main key of this vault.');
      if (v.held === 0n) throw new Error('This vault is empty.');
      const nonce = await read(vault, vaultAbi, 'untieNonce');
      const deadline = await now() + 3600n;
      const digest = await order(vault, 'Untie', 'untieDigest', [basket, account, v.held, nonce, deadline]);
      const signature = await sign(toBytes(digest));
      await send(vault, vaultAbi, 'untie', [basket, account, v.held, deadline, bytesToHex(key.publicKey), bytesToHex(signature)]);
      return v.held;
    },

    async startRecovery(vault, recovery, newMainKey, sign) {
      const v = await vaultInfo(vault);
      if (v.recoveryKey !== bytesToHex(recovery.publicKey)) throw new Error('That is not the recovery key of this vault.');
      const nonce = await read(vault, vaultAbi, 'recoveryNonce');
      const deadline = await now() + 3600n;
      const digest = await order(vault, 'Recover', 'recoveryDigest', [keccak256(newMainKey), account, nonce, deadline]);
      const signature = await sign(toBytes(digest));
      await send(vault, vaultAbi, 'startRecovery', [keccak256(newMainKey), account, deadline, bytesToHex(signature)]);
      return (await vaultInfo(vault)).pending;
    },
    finishRecovery: (vault) => send(vault, vaultAbi, 'finishRecovery'),
    /** Every vault is the same small clone of one contract, so its code tells whether it is ours. */
    isVault: async (vault) => vault !== zeroAddress && (await pub.getCode({ address: vault }))?.toLowerCase()
      === concat(['0x363d3d373d3d3d363d73', config.contracts.implementation, '0x5af43d82803e903d91602b57fd5bf3']).toLowerCase(),
  };
}
