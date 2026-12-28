// Makes the signatures used by the KnotVault tests. It works out the vault address on its own, the way
// the web page will have to, and the tests check that the contracts end up at the same address.
// TEST SEEDS ONLY. Never reuse these keys for a real vault.
import { ml_dsa65 } from '@noble/post-quantum/ml-dsa.js';
import { slh_dsa_sha2_128s } from '@noble/post-quantum/slh-dsa.js';
import { keccak_256 as k } from '@noble/hashes/sha3.js';
import { bytesToHex, concatBytes, hexToBytes, utf8ToBytes } from '@noble/hashes/utils.js';
import { writeFileSync } from 'node:fs';

const hex = (b) => '0x' + bytesToHex(b);
const raw = (h) => hexToBytes(h.replace(/^0x/, '').padStart(40, '0'));
const word = (n) => hexToBytes(BigInt(n).toString(16).padStart(64, '0'));
const bytes = (h) => hexToBytes(h);
// CREATE address for nonces below 128: keccak(rlp([sender, nonce])).
const created = (from, nonce) =>
  k(concatBytes(new Uint8Array([0xd6, 0x94]), from, new Uint8Array([nonce === 0 ? 0x80 : nonce]))).slice(12);
// Minimal clone (ERC-1167) at its CREATE2 address.
const clone = (factory, impl, salt) => k(concatBytes(new Uint8Array([0xff]), factory, salt, k(concatBytes(
  bytes('3d602d80600a3d3981f3363d3d373d3d3d363d73'), impl, bytes('5af43d82803e903d91602b57fd5bf3'))))).slice(12);

const c = {
  chainId: 4663,
  deployer: '0x00000000000000000000000000000000DEb10ed1',
  owner: '0x00000000000000000000000000000000000a11cE',
  newOwner: '0x00000000000000000000000000000000000ca401',
  thief: '0x0000000000000000000000000000000000bad001',
  to: '0x0000000000000000000000000000000000d35701',
  token: '0x0000000000000000000000000000000000Ba5cE7',
  stray: '0x0000000000000000000000000000000000057A41',
  amount: '1000000000000000000',
  deadline: 4102444800,
};

const main = ml_dsa65.keygen(new Uint8Array(32).fill(21));
const next = ml_dsa65.keygen(new Uint8Array(32).fill(22));
const thiefKey = ml_dsa65.keygen(new Uint8Array(32).fill(23));
const recovery = slh_dsa_sha2_128s.keygen(new Uint8Array(48).fill(24));

const factory = created(raw(c.deployer), 0);
const implementation = created(factory, 1);
const salt = k(concatBytes(word(c.owner), k(main.publicKey), recovery.publicKey));
const vault = clone(factory, implementation, salt);

const domain = k(concatBytes(
  k(utf8ToBytes('EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)')),
  k(utf8ToBytes('Withy Knot')), k(utf8ToBytes('1')), word(c.chainId), word(hex(vault))));
const digest = (struct) => k(concatBytes(new Uint8Array([0x19, 0x01]), domain, struct));
const untie = (key, nonce, token = c.token) => hex(ml_dsa65.sign(digest(k(concatBytes(
  k(utf8ToBytes('Untie(address token,address to,uint256 amount,uint256 nonce,uint256 deadline)')),
  word(token), word(c.to), word(c.amount), word(nonce), word(c.deadline)))), key.secretKey, { extraEntropy: false }));
const recover = (key, owner, nonce, context = 'withy/recovery/v1') => hex(slh_dsa_sha2_128s.sign(digest(k(concatBytes(
  k(utf8ToBytes('Recover(bytes32 newKeyHash,address newOwner,uint256 nonce,uint256 deadline)')),
  k(key.publicKey), word(owner), word(nonce), word(c.deadline)))), recovery.secretKey,
  { context: utf8ToBytes(context), extraEntropy: false }));

writeFileSync(new URL('../../contracts/test/fixtures/knot.json', import.meta.url), JSON.stringify({
  ...c,
  factory: hex(factory), vault: hex(vault),
  mainKey: hex(main.publicKey), nextKey: hex(next.publicKey), thiefKey: hex(thiefKey.publicKey),
  recoveryKey: hex(recovery.publicKey),
  untie0: untie(main, 0), untie1: untie(main, 1), untieStray0: untie(main, 0, c.stray),
  nextUntie0: untie(next, 0), thiefUntie0: untie(thiefKey, 0),
  recover0: recover(next, c.newOwner, 0), recover1: recover(next, c.newOwner, 1),
  thiefRecover0: recover(thiefKey, c.thief, 0),
  recoverNoContext0: recover(next, c.newOwner, 0, ''),
}, null, 2));
console.log('vault', hex(vault));
