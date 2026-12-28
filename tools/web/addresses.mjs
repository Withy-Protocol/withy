// Every address of a TestnetDeployment, worked out from the deployment's own address without asking a
// network. These go into web/config.js, because the site must never ask a server where to send money.
// Print them with: node addresses.mjs <deployment>
import { fileURLToPath } from 'node:url';
import { getContractAddress } from 'viem';

const child = (from, nonce) => getContractAddress({ from, nonce: BigInt(nonce) });
export function testnetContracts(deployment) {
  // The order in which TestnetDeployment and TestExchange create their contracts.
  const [exchange, basket, router, mldsa, slhdsa, knots] = [1, 2, 3, 4, 5, 6].map((n) => child(deployment, n));
  const [usdg, ...tokens] = [1, 2, 3, 4, 5, 6].map((n) => child(exchange, n));
  return { basket, router, knots, implementation: child(knots, 1), mldsa, slhdsa, quoter: exchange, usdg, tokens };
}
if (process.argv[1] === fileURLToPath(import.meta.url)) console.log(JSON.stringify(testnetContracts(process.argv[2]), null, 2));
