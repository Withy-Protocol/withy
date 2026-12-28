// Browsers keep scripts from withyprotocol.xyz for four hours. A version in every script address makes a new publish count at once.
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';

/** Writes the version of all scripts in `dir` (a URL ending in /) into its pages. app.js and withy.js pass it on. */
export function stamp(dir) {
  const hash = createHash('sha256');
  for (const f of ['config.js', 'app.js', 'docs.js', 'withy.js', 'withy-worker.js']) hash.update(readFileSync(new URL(f, dir)));
  const v = hash.digest('hex').slice(0, 10);
  for (const f of ['index.html', 'docs.html']) {
    const page = readFileSync(new URL(f, dir), 'utf8');
    writeFileSync(new URL(f, dir), page.replace(/<script src="([a-z-]+\.js)(\?v=\w+)?">/g, `<script src="$1?v=${v}">`));
  }
  return v;
}
