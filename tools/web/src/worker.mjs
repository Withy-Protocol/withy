// Signing with the recovery key takes seconds on a phone, so it happens off the main thread.
import { publicKey, sign } from './pq.mjs';

const jobs = { publicKey, sign };
self.onmessage = ({ data: { id, name, args } }) => {
  try {
    self.postMessage({ id, value: jobs[name](...args) });
  } catch (e) {
    self.postMessage({ id, error: String(e?.message ?? e) });
  }
};
