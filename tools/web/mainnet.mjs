// Everything about Withy on Robinhood Chain mainnet that is decided by us. Addresses of the stocks, the
// exchange and the pools: docs/contracts.md, checked on chain. Price feeds: Chainlink's own directory,
// https://reference-data-directory.vercel.app/feeds-robinhood-mainnet.json (27 December 2026). It lists none for IBM.
import { getAddress, getContractAddress } from 'viem';

export const CHAIN_ID = 4663;
export const RPC = 'https://rpc.mainnet.chain.robinhood.com';
export const EXPLORER = 'https://robinhoodchain.blockscout.com';
export const USDG = '0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168';
export const QUOTER = getAddress('0x33e885ed0ec9bf04ecfb19341582aadcb4c8a9e7');
export const SWAP_ROUTER = getAddress('0xcaf681a66d020601342297493863e78c959e5cb2');
export const V3_FACTORY = getAddress('0x1f7d7550b1b028f7571e69a784071f0205fd2efa');
export const BEACON = getAddress('0xe10b6f6b275de231345c20d14ab812db62151b00');
export const BASKET_USD = 100;
export const STOCKS = [
  { symbol: 'NVDA', weight: 30, fee: 500, token: '0xd0601ce157db5bdc3162bbac2a2c8af5320d9eec', pool: '0xd4EB21209C4D6093f80B5b84f5C45cc093EA14a3', feed: '0x379EC4f7C378F34a1B47E4F3cbeBCbAC3E8E9F15' },
  { symbol: 'GOOGL', weight: 25, fee: 500, token: '0x2e0847e8910a9732eb3fb1bb4b70a580adad4fe3', pool: '0x34D0dC122CF9A8Eb296fC5e0D3A233625D7d19b7', feed: '0xF6f373a037c30F0e5010d854385cA89185AE638b' },
  { symbol: 'MSFT', weight: 20, fee: 3000, token: '0xe93237c50d904957cf27e7b1133b510c669c2e74', pool: '0xeb60bCD1D920ad6E102690CCFC6fB488899E1510', feed: '0x45C3C877C15E6BA2EBB19eA114Ea508d14C1Af2E' },
  { symbol: 'AMZN', weight: 20, fee: 3000, token: '0x12f190a9f9d7d37a250758b26824b97ce941bf54', pool: '0x8AC92DA74AB5F3b1d024Dc1943Ad7e15Dc4179Ef', feed: '0xD5a1508ceD74c084eBf3cBe853e2C968fB2a651C' },
  { symbol: 'IBM', weight: 5, fee: 3000, token: '0x980dcf6766fa79f5cf0c4aadb3ab477ff15a9619', pool: '0x8cD848ce18b829C5c769AFf27164078bB52e0E97', feed: null },
].map((s) => ({ ...s, token: getAddress(s.token), pool: getAddress(s.pool), feed: s.feed && getAddress(s.feed) }));

/** Every address of a MainnetDeployment, from its own address alone. The order is the one in which it creates them. */
export function mainnetContracts(deployment) {
  const child = (from, nonce) => getContractAddress({ from, nonce: BigInt(nonce) });
  const [basket, router, mldsa, slhdsa, knots] = [1, 2, 3, 4, 5].map((n) => child(deployment, n));
  return { basket, router, knots, implementation: child(knots, 1), mldsa, slhdsa, quoter: QUOTER, usdg: USDG, tokens: STOCKS.map((s) => s.token) };
}
export const mainnetConfig = (deployment, rpc = RPC) => ({
  testnet: false, chainId: CHAIN_ID, chainName: 'Robinhood Chain', rpc, explorer: EXPLORER, deployment, contracts: mainnetContracts(deployment),
  pools: STOCKS.map((s) => s.pool), feeds: STOCKS.map((s) => s.feed), region: '/region',
  note: 'Live on Robinhood Chain. The contracts are not audited, so start small.',
});
