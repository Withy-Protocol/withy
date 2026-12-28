// Shows the site on this computer only: http://localhost:8000. The deployment page is at /setup/.
// `node serve.mjs local` uses config.local.js in place of web/config.js, for tests on a local chain.
// `node serve.mjs mainnet` shows the site that check-mainnet.mjs built.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const at = (p) => fileURLToPath(new URL(p, import.meta.url));
const mainnet = process.argv[2] === 'mainnet', site = mainnet ? 'dist/mainnet/' : '../../web/';
const local = process.argv[2] === 'local', port = Number(process.env.PORT ?? 8000);
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png' };
createServer(async (req, res) => {
  let path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  // Cloudflare answers this on the real site (functions/region.js). WITHY_CLOSED=1 shows how a closed region looks.
  if (mainnet && path === '/region') { res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ closed: process.env.WITHY_CLOSED === '1' })); return; }
  if (path.endsWith('/')) path += 'index.html';
  if (path === '/docs') path = '/docs.html'; // Cloudflare does the same
  const setup = path.startsWith('/setup/'), root = setup ? at('setup/') : at(site);
  let file = normalize(join(root, setup ? path.slice(7) : path));
  if (local && path === '/config.js') file = at('config.local.js');
  else if (!file.startsWith(root.endsWith(sep) ? root : root + sep)) { res.writeHead(403).end(); return; }
  try {
    const body = await readFile(file);
    // The same security headers the site gets from Cloudflare, so a header that breaks it shows here first.
    if (!setup) for (const line of (await readFile(at(site + '_headers'), 'utf8')).split(/\r?\n/)) {
      const m = /^\s+([\w-]+): (.+)$/.exec(line);
      if (m) res.setHeader(m[1], local ? m[2].replace("connect-src 'self'", "connect-src 'self' http://127.0.0.1:8545") : m[2]);
    }
    res.writeHead(200, { 'content-type': types[extname(file)] ?? 'application/octet-stream', 'cache-control': 'no-store' }).end(body);
  } catch { res.writeHead(404).end('not found'); }
}).listen(port, '127.0.0.1', () => console.log(`http://localhost:${port}`));
