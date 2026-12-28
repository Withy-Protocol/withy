// Makes the signatures used by contracts/test/PqSmoke.t.sol.
// TEST SEEDS ONLY. Never reuse these keys for a real vault.
import { ml_dsa65 } from '@noble/post-quantum/ml-dsa.js';
import { slh_dsa_sha2_128s } from '@noble/post-quantum/slh-dsa.js';
import { keccak_256 } from '@noble/hashes/sha3.js';
import { bytesToHex, concatBytes, hexToBytes, utf8ToBytes } from '@noble/hashes/utils.js';
import { writeFileSync } from 'node:fs';

const hex = (b) => '0x' + bytesToHex(b);
const k = (b) => keccak_256(b);
const word = (n) => hexToBytes(BigInt(n).toString(16).padStart(64, '0'));

const input = {
  chainId: 4663,
  vault: '0x00000000000000000000000000000000000A11CE',
  token: '0x0000000000000000000000000000000000BA5CE7',
  to: '0x000000000000000000000000000000000000dEaD',
  amount: '1000000000000000000',
  newOwner: '0x000000000000000000000000000000000000bEEF',
  nonce: 0,
  deadline: 1800000000,
};

const domain = k(concatBytes(
  k(utf8ToBytes('EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)')),
  k(utf8ToBytes('Withy Knot')), k(utf8ToBytes('1')), word(input.chainId), word(input.vault)));
const digest = (struct) => k(concatBytes(new Uint8Array([0x19, 0x01]), domain, struct));

const main = ml_dsa65.keygen(new Uint8Array(32).fill(7));
const next = ml_dsa65.keygen(new Uint8Array(32).fill(8));
const wrong = ml_dsa65.keygen(new Uint8Array(32).fill(9));
const recovery = slh_dsa_sha2_128s.keygen(new Uint8Array(48).fill(5));

const untie = digest(k(concatBytes(
  k(utf8ToBytes('Untie(address token,address to,uint256 amount,uint256 nonce,uint256 deadline)')),
  word(input.token), word(input.to), word(input.amount), word(input.nonce), word(input.deadline))));
const recover = digest(k(concatBytes(
  k(utf8ToBytes('Recover(bytes32 newKeyHash,address newOwner,uint256 nonce,uint256 deadline)')),
  k(next.publicKey), word(input.newOwner), word(input.nonce), word(input.deadline))));

const context = utf8ToBytes('withy/recovery/v1');
const t0 = performance.now();
const untieSig = ml_dsa65.sign(untie, main.secretKey, { extraEntropy: false });
const t1 = performance.now();
const recoverSig = slh_dsa_sha2_128s.sign(recover, recovery.secretKey, { context, extraEntropy: false });
const t2 = performance.now();
console.log(`ML-DSA-65 sign ${(t1 - t0).toFixed(0)} ms, SLH-DSA-128s sign ${(t2 - t1).toFixed(0)} ms`);

writeFileSync(new URL('../../contracts/test/fixtures/pq.json', import.meta.url), JSON.stringify({
  ...input,
  mainKey: hex(main.publicKey), wrongKey: hex(wrong.publicKey), newKeyHash: hex(k(next.publicKey)),
  recoveryKey: hex(recovery.publicKey), context: hex(context),
  untieDigest: hex(untie), untieSig: hex(untieSig),
  recoverDigest: hex(recover), recoverSig: hex(recoverSig),
}, null, 2));
