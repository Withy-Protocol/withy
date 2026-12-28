// Key files. The seed is encrypted with the browser's own AES-256-GCM, under a key made from the
// passphrase with PBKDF2. Nothing here talks to a network or to browser storage.
import { bytesToHex, hexToBytes } from '@noble/hashes/utils.js';
import { SEED_BYTES } from './pq.mjs';

const ITERATIONS = 600_000;
const ALGORITHM = { main: 'ML-DSA-65', recovery: 'SLH-DSA-SHA2-128s' };
export const MIN_PASSPHRASE = 12;

const hex = (b) => '0x' + bytesToHex(b);
const raw = (h) => hexToBytes(String(h).replace(/^0x/, ''));
const same = (a, b) => String(a).toLowerCase() === String(b).toLowerCase();

export const newSeed = (kind) => crypto.getRandomValues(new Uint8Array(SEED_BYTES[kind]));

// Everything readable in the file is authenticated too: change a letter and it no longer opens.
const header = (f) => new TextEncoder().encode(JSON.stringify([
  f.withy, f.kind, f.algorithm, f.chainId, f.vault.toLowerCase(), f.owner.toLowerCase(),
  f.publicKey.toLowerCase(), f.kdf.name, f.kdf.iterations, f.kdf.salt, f.cipher.name, f.cipher.iv,
]));

async function aesKey(passphrase, salt, iterations) {
  const text = new TextEncoder().encode(passphrase.normalize('NFKC'));
  const base = await crypto.subtle.importKey('raw', text, 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, base,
    { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

/** Text of a key file. */
export async function seal({ kind, seed, publicKey, chainId, vault, owner }, passphrase) {
  if ([...passphrase].length < MIN_PASSPHRASE) throw new Error(`Use at least ${MIN_PASSPHRASE} characters.`);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const file = {
    withy: 1, kind, algorithm: ALGORITHM[kind], chainId, vault, owner, publicKey: hex(publicKey),
    created: new Date().toISOString(),
    kdf: { name: 'PBKDF2-SHA256', iterations: ITERATIONS, salt: hex(salt) },
    cipher: { name: 'AES-256-GCM', iv: hex(iv) },
  };
  const key = await aesKey(passphrase, salt, ITERATIONS);
  const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: header(file) }, key, seed);
  file.cipher.data = hex(new Uint8Array(data));
  return JSON.stringify(file, null, 2);
}

/** Opens a key file and proves that the seed belongs to the public key written in it. */
export async function unseal(text, passphrase, kind, pq) {
  let f;
  try { f = JSON.parse(text); } catch { throw new Error('That is not a Withy key file.'); }
  if (f?.withy !== 1 || !ALGORITHM[f.kind] || f.algorithm !== ALGORITHM[f.kind]) throw new Error('That is not a Withy key file.');
  if (f.kind !== kind) throw new Error(`That is your ${f.kind} key. This step needs the ${kind} key.`);
  let seed;
  try {
    const n = f.kdf.iterations;
    if (!Number.isInteger(n) || n < ITERATIONS || n > 20_000_000) throw new Error();
    const key = await aesKey(passphrase, raw(f.kdf.salt), n);
    seed = new Uint8Array(await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: raw(f.cipher.iv), additionalData: header(f) }, key, raw(f.cipher.data)));
  } catch { throw new Error('Wrong passphrase, or the file is damaged.'); }
  const publicKey = await pq.publicKey(kind, seed);
  if (!same(hex(publicKey), f.publicKey)) throw new Error('This file does not match its own public key.');
  return { kind, seed, publicKey, chainId: f.chainId, vault: f.vault, owner: f.owner };
}
