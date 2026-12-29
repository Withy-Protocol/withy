// The terminal runs as a demo until config.js names a deployment. Then withy.js takes over the commands.
const version = new URL(document.currentScript.src).search; // see tools/web/stamp.mjs
const V = (() => {
  const PI = Math.PI, TAU = PI * 2, cl = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x)), ease = (t) => (t = cl(t), t * t * (3 - 2 * t));
  // one woven vessel: lock 0 is an open bowl, lock 1 has drawn itself shut
  const prof = (t, k) => { const a = cl(t) * PI / 2, r0 = .16 + .86 * Math.pow(Math.sin(a), .72), y0 = -.82 + 1.5 * Math.pow(t, 1.5), p = PI * (.05 + .93 * t), r1 = Math.sin(p) * .98, y1 = -Math.cos(p) * .98; return [r0 + (r1 - r0) * k, y0 + (y1 - y0) * k]; };
  function build(o) {
    const { M, N, q, A } = o, k = ease(o.lock), up = o.weave * M, cs = Math.cos(o.spin), sn = Math.sin(o.spin), ct = Math.cos(o.tilt), st = Math.sin(o.tilt), out = [];
    const put = (r, y, th) => { const x = r * Math.cos(th), z = r * Math.sin(th), X = x * cs - z * sn, Z = x * sn + z * cs, Y = y * ct - Z * st, D = y * st + Z * ct, s = 3.6 / (3.6 - D); return [X * s, -Y * s, D, s]; };
    for (let r = 0; r < M; r++) { if (r >= up) break; const t = (r + .5) / M, [R, y] = prof(t, k), n = N * q, pts = [], part = cl(up - r); for (let i = 0; i <= n * part; i++) { const th = i / n * TAU; pts.push(put(R + A * Math.cos(N * th / 2 + PI * r), y, th)); } out.push({ k: 'f', r, b: o.bands[Math.floor(t * o.bands.length)], pts }); }
    for (let w = 0; w < N; w++) { const th = w / N * TAU, n = M * 3, pts = []; for (let i = 0; i <= n; i++) { const t = i / n, [R, y] = prof(t, k); pts.push(put(R - A * Math.cos(PI * (w + t * M - .5)), y, th)); } out.push({ k: 'w', r: w, b: -1, pts }); }
    return out;
  }
  // thin lit threads on a dark ground
  function glow(ctx, w, h, o) {
    ctx.clearRect(0, 0, w, h); const S = o.size, cx = o.cx, cy = o.cy, bins = {};
    build(o).forEach((l) => { for (let i = 1; i < l.pts.length; i++) { const a = l.pts[i - 1], b = l.pts[i], d = cl((a[2] + 1.1) / 2.2), wf = l.k === 'f', sel = wf && o.focus >= 0, hot = wf && ((i / l.pts.length + l.r * .037 + 1 - o.time * .09 % 1) % 1) > .965; let lv = Math.round(d * 7), key = (wf ? hot ? 'h' : sel ? l.b === o.focus ? 's' : 'x' : l.b > 2 ? 'q' : 'f' : 'w') + lv; (bins[key] = bins[key] || []).push(a, b); } });
    const C = { f: '230,238,245', q: '88,180,255', h: '255,255,255', s: '88,180,255', x: '112,134,152', w: '140,170,196' }, G = { f: .74, q: .95, h: 1, s: 1, x: .22, w: .2 };
    ctx.globalCompositeOperation = 'lighter'; ctx.lineCap = 'round';
    Object.keys(bins).forEach((k) => { const c = k[0], lv = +k.slice(1) / 7, p = bins[k], al = G[c] * (.17 + .83 * lv * lv); ctx.beginPath(); for (let i = 0; i < p.length; i += 2) { ctx.moveTo(cx + p[i][0] * S, cy + p[i][1] * S); ctx.lineTo(cx + p[i + 1][0] * S, cy + p[i + 1][1] * S); } const lw = (c === 'w' ? .8 : 1.15) * Math.min(1.45, S / 330) * (.6 + lv); if (c !== 'w' && lv > .45) { ctx.strokeStyle = 'rgba(' + C[c] + ',' + al * .13 + ')'; ctx.lineWidth = lw * 5.5; ctx.stroke(); } ctx.strokeStyle = 'rgba(' + C[c] + ',' + al + ')'; ctx.lineWidth = lw; ctx.stroke(); });
    ctx.globalCompositeOperation = 'source-over';
  }
  // a punched card, and the cloth its rows weave
  function card(ctx, w, h, seed, time) {
    let a = 2166136261; for (const c of seed) a = Math.imul(a ^ c.charCodeAt(0), 16777619) >>> 0;
    const rnd = () => { a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
    const tall = w < 700, C = tall ? 18 : 24, W = 14, hc = C / 2, hr = W / 2, P = 3 + (rnd() * 3 | 0), tw = 1 + (rnd() * (P - 1) | 0), bit = [...Array(hr)].map((_, y) => [...Array(hc)].map((_, x) => ((x + y * tw) % P < P / 2) !== (rnd() < .3))), at = (x, y) => bit[y < hr ? y : W - 1 - y][x < hc ? x : C - 1 - x], hue = [...Array(hr)].map(() => rnd() < .36), pk = (y) => hue[y < hr ? y : W - 1 - y];
    const gap = tall ? 54 : w * .1, u = tall ? Math.min(w / C, (h - gap) / W / 2) : Math.min((w - gap) / C / 2, h / W), cw = u * C, ch = u * W, x0 = tall ? (w - cw) / 2 : (w - gap) / 2 - cw, y0 = tall ? 0 : (h - ch) / 2, x1 = tall ? x0 : (w + gap) / 2, y1 = tall ? ch + gap : y0;
    ctx.clearRect(0, 0, w, h); ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    ctx.fillStyle = '#141c25'; ctx.strokeStyle = '#3d5061'; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(x0 + u * 1.3, y0 + .5); ctx.lineTo(x0 + cw, y0 + .5); ctx.lineTo(x0 + cw, y0 + ch - .5); ctx.lineTo(x0 + .5, y0 + ch - .5); ctx.lineTo(x0 + .5, y0 + u * 1.3); ctx.closePath(); ctx.fill(); ctx.stroke();
    const beat = time * 3.2 % (W + 5);
    for (let y = 0; y < W; y++) for (let x = 0; x < C; x++) { if (x + y < 2) continue; const px = x0 + (x + .5) * u, py = y0 + (y + .5) * u; if (at(x, y)) { const on = Math.max(0, 1 - Math.abs(beat - y) / 1.6); ctx.fillStyle = 'rgba(' + (pk(y) ? '111,192,255' : '242,246,249') + ',' + (.62 + .38 * on) + ')'; if (on > .1) { ctx.shadowColor = pk(y) ? '#6fc0ff' : '#ffffff'; ctx.shadowBlur = 14 * on; } ctx.beginPath(); ctx.roundRect(px - u * .15, py - u * .32, u * .3, u * .64, u * .08); ctx.fill(); ctx.shadowBlur = 0; } else { ctx.fillStyle = '#344554'; ctx.beginPath(); ctx.arc(px, py, Math.max(.8, u * .05), 0, TAU); ctx.fill(); } }
    ctx.globalCompositeOperation = 'lighter';
    const strand = (pts, lit, col, off, vert) => { for (let i = 1; i < pts.length; i++) { const p = pts[i - 1], q = pts[i], v = lit(i); ctx.strokeStyle = 'rgba(' + col + ',' + v + ')'; ctx.lineWidth = v > .5 ? 1.3 : .9; ctx.beginPath(); ctx.moveTo(p[0] + (vert ? off : 0), p[1] + (vert ? 0 : off)); ctx.lineTo(q[0] + (vert ? off : 0), q[1] + (vert ? 0 : off)); ctx.stroke(); } };
    for (const o of [-1, 0, 1]) {
      for (let y = 0; y < W; y++) { const pts = [], n = C * 4, on = Math.max(0, 1 - Math.abs(beat - y) / 1.6), py = y1 + (y + .5) * u; if (!tall) { pts.push([x0 + cw + 1, y0 + (y + .5) * u]); } const s = pts.length; for (let i = 0; i <= n; i++) { const c = Math.min(C - 1, Math.floor(i / 4)), up = at(c, y) ? 1 : -1, f = Math.sin(((i / 4) % 1) * PI); pts.push([x1 + i / 4 * u, py + up * f * u * .09]); } strand(pts, (i) => i <= s ? .3 + .6 * on : (at(Math.min(C - 1, Math.floor((i - s - .5) / 4)), y) ? .1 : .78 + .22 * on), pk(y) ? '88,180,255' : '230,238,245', o * u * .19, 0); }
      for (let x = 0; x < C; x++) { const pts = [], px = x1 + (x + .5) * u; if (tall) pts.push([px, y0 + ch + 1]); const s = pts.length; for (let i = 0; i <= W * 4; i++) pts.push([px, y1 + i / 4 * u]); strand(pts, (i) => i <= s ? .3 : at(x, Math.min(W - 1, Math.floor((i - s - .5) / 4))) ? .62 : .07, '140,170,196', o * u * .19, 1); }
    }
    ctx.globalCompositeOperation = 'source-over';
  }
  return { glow, card, ease };
})();


const $ = (id) => document.getElementById(id);
const STOCKS = [['NVDA', 'Nvidia', 30], ['GOOGL', 'Alphabet', 25], ['MSFT', 'Microsoft', 20], ['AMZN', 'Amazon', 20], ['IBM', 'IBM', 5]];
const BANDS = [4,0,0,0,3,0,0,0,0,3,1,1,1,1,3,1,1,1,0,2,2,3,2,2,3,2,4]; // which stock each band of the vessel belongs to
const INK = { c: '#6fc0ff', o: '#b7c5d1', e: '#ffffff' };                  // command, output, emphasis
const st = { tied: false, has: true, focus: -1, lock: 0, weave: 1, goal: 1, spin: .2, time: 0, see: {} };
let live = null, liveChips = null, unreachable = false;
const UNREACHABLE = ["Can't reach Robinhood Chain right now.", 'Try again in a moment.']; // Two lines, so that a phone shows all of it.
let log = [['demo shell, no wallet needed', 'o'], ['$ weave 250', 'c'], ['250 USDG in, 5 Stock Tokens bought', 'o'], ['2.5 baskets minted', 'o'], ['type tie to lock it', 'e']];

function el(tag, text, css) { const n = document.createElement(tag); n.textContent = text; n.style.cssText = css; return n; }
function render() {
  $('log').replaceChildren(...log.slice(-5).map(([t, k]) => el('div', t, 'white-space:pre;overflow:hidden;text-overflow:ellipsis;flex:none;color:' + INK[k])));
  const chips = liveChips ? liveChips : st.tied ? ['untie', 'story', 'help'] : st.has ? ['tie', 'redeem', 'story', 'help'] : ['weave 250', 'story', 'help'];
  $('chips').replaceChildren(...chips.map((t, i) => { const b = el('button', t, "min-height:44px;padding:0 clamp(10px,1.1vw,16px);border:0;border-radius:8px;font-family:'Geist Mono',ui-monospace,Menlo,monospace;font-size:clamp(13px,1vw,14px);background:" + (i ? '#1b2631' : '#6fc0ff') + ';color:' + (i ? '#f2f6f9' : '#0a0e13')); b.type = 'button'; b.className = 'chip'; b.onclick = () => run(t); return b; }));
  document.querySelectorAll('#strip button').forEach((b, i) => { b.setAttribute('aria-pressed', st.focus === i); b.style.color = st.focus === i ? '#6fc0ff' : '#b7c5d1'; });
  $('cv-cv').setAttribute('aria-label', st.tied ? 'The woven vessel, drawn shut into a sphere' : 'A woven vessel of light threads, open at the top');
}
function run(raw) {
  const s = raw.trim().replace(/^\$\s*/, ''); if (!s) return;
  const [c, a] = s.toLowerCase().split(/\s+/), say = (t, k) => log.push([t, k || 'o']), i = STOCKS.findIndex((x) => x[0].toLowerCase() === (a || c) || x[1].toLowerCase() === (a || c));
  log.push(['$ ' + s, 'c']);
  if (unreachable) { UNREACHABLE.forEach((t) => say(t, 'e')); log = log.slice(-30); render(); return; } // Never a demo result on mainnet.
  if (live && live.has(c)) { live.run(c, a); render(); return; }
  // Until withy.js has loaded, never let the demo answer for a command that would move something.
  if (!live && liveChips && c !== 'help' && c !== 'story') { log.push(['still connecting, try again in a moment', 'o']); log = log.slice(-30); render(); return; }
  if (c === 'help') { say('weave 250   five stocks, one token'); say('tie         lock it, post-quantum'); say('untie       open it with your key'); say('redeem      take the stocks back'); }
  else if (c === 'weave') { const n = Math.min(1e6, parseFloat((a || '250').replace(/[^0-9.]/g, '')) || 0); if (st.tied) say('Tied. Run untie first.'); else if (!n) say('Add an amount, like weave 250.'); else { say(n.toLocaleString('en-US') + ' USDG in, 5 Stock Tokens bought'); say((n / 100).toLocaleString('en-US') + ' baskets minted'); say('type tie to lock it', 'e'); st.has = true; st.weave = 0; st.goal = 1; } }
  else if (c === 'tie') { if (!st.has) say('Nothing to tie yet. Run weave 250.'); else if (st.tied) say('Already tied. Run untie to open it.'); else { say('new key       ML-DSA-65'); say('recovery key  SLH-DSA-128s'); say('basket moved to your vault'); say('tied. your wallet and key open it', 'e'); st.tied = true; } }
  else if (c === 'untie') { if (!st.tied) say('This basket is open.'); else { say('signature  3,309 bytes'); say('checked on chain'); say('open', 'e'); st.tied = false; } }
  else if (c === 'redeem') { if (st.tied) say('Tied. Run untie first.'); else if (!st.has) say('The basket is empty. Run weave 250.'); else { say('baskets in'); say('5 Stock Tokens out'); say('back in your wallet', 'e'); st.has = false; st.goal = 0; } }
  else if (c === 'story') { say('1804: a loom reads punched cards'); say('those cards teach computers to read'); say('now quantum threatens our keys'); say('own the builders, tie the knot', 'e'); }
  else if (c === 'connect') { say('Wallets connect at launch.'); say('This demo works without one.', 'e'); }
  else if (['faucet', 'status', 'recover', 'finish', 'claim', 'watch', 'unwatch'].includes(c)) say('That one needs a wallet. This is the demo.');
  else if (['upgrade', 'pause', 'rebalance', 'set-price'].includes(c)) say(c + ' was never written into the contract.', 'e');
  else if (i >= 0) { say(STOCKS[i][1] + ' is ' + STOCKS[i][2] + '% of the basket', 'e'); st.focus = i; }
  else say('No such command. Run help to see them all.');
  log = log.slice(-30); render(); drawVessel();
}

function fit(cv) {
  const w = cv.clientWidth, h = cv.clientHeight; if (!w || !h) return null;
  const k = Math.min(2, Math.max(1.5, devicePixelRatio || 1)), W = Math.round(w * k), H = Math.round(h * k); if (cv.width !== W || cv.height !== H) { cv.width = W; cv.height = H; }
  const x = cv.getContext('2d'); x.setTransform(k, 0, 0, k, 0, 0); return [x, w, h];
}
function drawVessel() {
  const cv = $('cv-cv'), f = fit(cv); if (!f) return; const [x, w, h] = f, small = w < 700 && w > cv.offsetParent.clientWidth * .9, e = V.ease(st.lock);
  V.glow(x, w, h, { bands: BANDS, lock: st.lock, weave: st.weave, spin: st.spin, time: st.time, tilt: .48, focus: st.focus, M: small ? 40 : 58, N: small ? 32 : 46, q: 5, A: .022, size: (small ? Math.min(w * .4, h * .5) : Math.min(w * .415, h * .54)) * (1 - .15 * e), cx: w * .5, cy: h * (small ? .54 : .5) });
}
function drawCard() { const f = fit($('cv-card')); if (f) V.card(f[0], f[1], f[2], ($('seed').value || 'withy').trim().toLowerCase(), st.time); }
function drawStill() {
  [['c1', { weave: .68, lock: 0 }], ['c2', { weave: 1, lock: 1 }], ['c3', { weave: 1, lock: .42 }]].forEach(([k, o]) => { const f = fit($('cv-' + k)); if (f) V.glow(f[0], f[1], f[2], { bands: BANDS, spin: .3, time: .4, tilt: .48, focus: -1, M: 40, N: 32, q: 5, A: .024, size: Math.min(f[1] * .42, f[2] * .44), cx: f[1] / 2, cy: f[2] * .52, ...o }); });
  const f = fit($('cv-foot')); if (f) V.glow(f[0], f[1], f[2], { bands: BANDS, lock: 0, weave: 1, spin: .5, time: .7, tilt: .3, focus: -1, M: 46, N: 60, q: 4, A: .012, size: f[1] * .62, cx: f[1] / 2, cy: f[2] * .5 - f[1] * .12 });
  drawCard();
}

$('shell').addEventListener('submit', (e) => { e.preventDefault(); run($('cmd').value); $('cmd').value = ''; });
$('connect').addEventListener('click', () => { run('connect'); $('top').scrollIntoView({ block: 'start' }); });
$('seed').addEventListener('input', drawCard);
document.querySelectorAll('#strip button').forEach((b, i) => b.addEventListener('click', () => { st.focus = st.focus === i ? -1 : i; render(); drawVessel(); }));
render(); drawVessel(); drawStill();
new ResizeObserver(() => { drawVessel(); drawStill(); }).observe(document.body);
const seen = new IntersectionObserver((es) => es.forEach((e) => { st.see[e.target.id] = e.isIntersecting; })); seen.observe($('cv-cv')); seen.observe($('cv-card'));
const calm = matchMedia('(prefers-reduced-motion: reduce)'); let last = 0;
const cfg = window.WITHY_CONFIG;
if (cfg) {
  const say = (t, k) => { log.push([t, k || 'o']); log = log.slice(-30); render(); };
  $('mode').textContent = cfg.note; log = [['connecting to ' + cfg.chainName, 'o']]; liveChips = ['help']; render();
  import('./withy.js' + version).then((m) => m.boot(cfg, {
    say, render, chips: (c) => { liveChips = c; render(); }, wallet: (t) => { $('connect').textContent = t; },
    vessel: ({ tied, has }) => { st.tied = tied; st.has = has; st.goal = has ? 1 : 0; render(); }, weave: () => { st.has = true; st.weave = 0; st.goal = 1; },
  })).then((l) => { live = l; say(cfg.testnet ? 'free test tokens, run faucet' : 'live on ' + cfg.chainName); say('run connect to start', 'e'); })
    .catch(() => {
      if (!cfg.testnet) { unreachable = true; $('mode').textContent = UNREACHABLE.join(' '); log = UNREACHABLE.map((t) => [t, 'e']); render(); return; }
      liveChips = null; $('mode').textContent = 'The network is not reachable, so this is the demo. Nothing you type moves anything.'; say('network not reachable, demo only', 'e');
    });
}
requestAnimationFrame(function tick(t) {
  requestAnimationFrame(tick); if (t - last < 33) return; const dt = Math.min(.1, (t - last) / 1000), still = calm.matches, goal = st.tied ? 1 : 0; last = t; let dirty = false;
  if (st.weave !== st.goal) { st.weave = still ? st.goal : st.goal ? Math.min(1, st.weave + dt / 2) : Math.max(0, st.weave - dt / 1.4); dirty = true; }
  if (st.lock !== goal) { st.lock = still ? goal : goal ? Math.min(1, st.lock + dt / 1.6) : Math.max(0, st.lock - dt / 1.2); dirty = true; }
  if (!still && (st.see['cv-cv'] || st.see['cv-card'])) { st.time += dt; if (st.see['cv-cv']) { st.spin += dt * .12; dirty = true; } if (st.see['cv-card']) drawCard(); }
  if (dirty) drawVessel();
});
