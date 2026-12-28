// The two signature schemes, straight from @noble/post-quantum. Runs in the worker (and in tests).
import { ml_dsa65 } from '@noble/post-quantum/ml-dsa.js';
import { slh_dsa_sha2_128s } from '@noble/post-quantum/slh-dsa.js';

const CONTEXT = new TextEncoder().encode('withy/recovery/v1');

export const SEED_BYTES = { main: 32, recovery: 48 };

/** Public key for a seed. */
export function publicKey(kind, seed) {
  if (seed.length !== SEED_BYTES[kind]) throw new Error('wrong seed length');
  return (kind === 'main' ? ml_dsa65 : slh_dsa_sha2_128s).keygen(seed).publicKey;
}

/** Signature over a 32-byte digest, checked once more before it is handed out. */
export function sign(kind, seed, digest) {
  if (digest.length !== 32) throw new Error('wrong digest length');
  const scheme = kind === 'main' ? ml_dsa65 : slh_dsa_sha2_128s;
  const options = kind === 'main' ? {} : { context: CONTEXT };
  const keys = scheme.keygen(seed);
  const signature = scheme.sign(digest, keys.secretKey, options);
  if (!scheme.verify(signature, digest, keys.publicKey, options)) throw new Error('signature check failed');
  return signature;
}
