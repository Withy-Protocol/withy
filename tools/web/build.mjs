// Bundles the wallet part of the site into web/. Also writes the one-click deployment page's bytecode.
import { stamp } from './stamp.mjs';
import { build } from 'esbuild';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const at = (p) => fileURLToPath(new URL(p, import.meta.url));
const common = { bundle: true, format: 'esm', minify: true, target: 'es2022', legalComments: 'eof', logLevel: 'info' };
await build({ ...common, entryPoints: [at('src/live.mjs')], outfile: at('../../web/withy.js') });
await build({ ...common, entryPoints: [at('src/worker.mjs')], outfile: at('../../web/withy-worker.js') });
stamp(new URL('../../web/', import.meta.url)); // run this build again after changing config.js, app.js or docs.js

const out = JSON.parse(readFileSync(at('../../contracts/out/TestnetDeployment.sol/TestnetDeployment.json'), 'utf8'));
writeFileSync(at('setup/bytecode.js'), `window.WITHY_BYTECODE = ${JSON.stringify(out.bytecode.object)};\n`);
