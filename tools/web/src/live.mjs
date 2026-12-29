// The terminal with a real wallet behind it. index.html loads this only when config.js names a
// deployment, and hands over a few functions to write to the log and to move the vessel.
import { createWalletClient, custom, getAddress, isAddress, keccak256, parseUnits } from 'viem';
import { explain, open, units } from './core.mjs';
import { MIN_PASSPHRASE, newSeed, seal, unseal } from './keys.mjs';

// ---------------------------------------------------------------- signing worker
let worker, jobs = new Map(), jobId = 0;
function work(name, ...args) {
  worker ??= Object.assign(new Worker(new URL('./withy-worker.js' + new URL(import.meta.url).search, import.meta.url), { type: 'module' }), {
    onmessage: ({ data }) => { const j = jobs.get(data.id); jobs.delete(data.id); data.error ? j.no(new Error(data.error)) : j.yes(data.value); },
    onerror: () => { for (const j of jobs.values()) j.no(new Error('The signing worker did not start.')); jobs.clear(); },
  });
  return new Promise((yes, no) => { jobs.set(++jobId, { yes, no }); worker.postMessage({ id: jobId, name, args }); });
}
const pq = { publicKey: (kind, seed) => work('publicKey', kind, seed) };
const signer = (key) => (digest) => work('sign', key.kind, key.seed, digest);

// ---------------------------------------------------------------- small page parts
const MONO = "font-family:'Geist Mono',ui-monospace,Menlo,Consolas,monospace;";
function el(tag, css = '', props = {}, ...kids) {
  const n = Object.assign(document.createElement(tag), props); n.style.cssText = css; n.append(...kids); return n;
}
const text = (t) => el('p', 'margin:0;color:#b7c5d1;text-wrap:pretty', {}, t);
const warning = (t) => el('p', 'margin:0;padding:14px 16px;border:1px solid #6fc0ff;border-radius:8px;color:#f2f6f9;font-weight:500;text-wrap:pretty', {}, t);
let fieldId = 0;
function field(label, props) {
  const id = `knot-${++fieldId}`;
  const input = el('input', 'width:100%;box-sizing:border-box;min-height:48px;padding:' + (props.type === 'file' ? '11px 14px' : '0 14px') + ';border:1px solid #3d5061;border-radius:8px;background:#0a0e13;color:#f2f6f9;font-size:16px;caret-color:#6fc0ff', { id, ...props });
  return { input, node: el('div', 'display:flex;flex-direction:column;gap:8px', {}, el('label', 'font-weight:500', { htmlFor: id }, label), input) };
}
const secret = (label, how) => field(label, { type: 'password', autocomplete: how, spellcheck: false });
const picker = (label) => field(label, { type: 'file', accept: '.json,application/json' });
const button = (label, main) => el('button', 'min-height:48px;padding:0 20px;border:0;border-radius:8px;font-weight:600;background:' + (main ? '#6fc0ff;color:#0a0e13' : '#1b2631;color:#f2f6f9'), { type: 'button' }, label);
async function fileText(input, what) {
  const f = input.files?.[0]; if (!f) throw new Error(`Choose your ${what} file.`);
  if (f.size > 20_000) throw new Error('That is not a Withy key file.');
  return f.text();
}
function download(name, content) {
  const url = URL.createObjectURL(new Blob([content], { type: 'application/json' }));
  const a = el('a', '', { href: url, download: name }); document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

const CANCELLED = Symbol('cancelled');
let dialog;
/** One screen of the dialog. Resolves with what `run` returns, and stays open if `run` fails. */
function step({ title, body, action, run, ready }) {
  if (!dialog) {
    dialog = el('dialog', 'width:min(560px,calc(100vw - 32px));max-height:calc(100dvh - 32px);box-sizing:border-box;overflow:auto;padding:clamp(20px,4vw,32px);border:1px solid #3d5061;border-radius:12px;background:#10161d;color:#f2f6f9;font-family:Geist,Helvetica,Arial,sans-serif;font-size:17px;line-height:1.5');
    dialog.id = 'knot';
    document.head.append(el('style', '', {}, '#knot::backdrop{background:rgba(5,8,11,.78)}#knot button:disabled{opacity:.45;cursor:default}#knot ::file-selector-button{margin-right:12px;padding:4px 12px;border:0;border-radius:6px;background:#1b2631;color:#f2f6f9;font:inherit;font-size:14px}'));
    document.body.append(dialog);
  }
  return new Promise((yes, no) => {
    const go = button(action, true), stop = button('Cancel'), note = el('p', 'margin:0;min-height:1.5em;color:#6fc0ff', { role: 'status' });
    const leave = () => { dialog.close(); no(CANCELLED); };
    let busy = false;
    const update = () => { go.disabled = busy || (ready ? !ready() : false); stop.disabled = busy; };
    const form = el('form', 'display:flex;flex-direction:column;gap:18px;margin:0', {
      onsubmit: async (e) => {
        e.preventDefault(); if (go.disabled) return;
        busy = true; update(); note.style.color = '#b7c5d1'; note.textContent = 'Working…';
        try { const v = await run((t) => { note.textContent = t; }); dialog.close(); yes(v); }
        catch (x) { note.style.color = '#6fc0ff'; note.textContent = explain(x); }
        finally { busy = false; update(); }
      },
    }, el('h2', 'margin:0;font-size:28px;line-height:1.1;font-weight:500;letter-spacing:-.03em', { id: 'knot-title' }, title), ...body, note,
    el('div', 'display:flex;flex-wrap:wrap;gap:12px', {}, go, stop));
    go.type = 'submit'; stop.onclick = leave;
    dialog.oncancel = (e) => { e.preventDefault(); if (!busy) leave(); };
    dialog.setAttribute('aria-labelledby', 'knot-title');
    form.addEventListener('knot:update', update);
    dialog.replaceChildren(form); update();
    if (!dialog.open) dialog.showModal();
    (form.querySelector('input') ?? go).focus();
  });
}

const choosePassphrase = (what = 'Passphrase') => {
  const a = secret(`${what}, at least ${MIN_PASSPHRASE} characters`, 'new-password'), b = secret(`${what}, again`, 'new-password');
  return { nodes: [a.node, b.node], value() {
    if ([...a.input.value].length < MIN_PASSPHRASE) throw new Error(`${what}: use at least ${MIN_PASSPHRASE} characters.`);
    if (a.input.value !== b.input.value) throw new Error(`${what}: the two entries are different.`);
    return a.input.value;
  } };
};
async function saveFiles(files) {
  const saved = new Set();
  const rows = files.map(({ name, label, content }) => {
    const b = button(label); b.style.textAlign = 'left';
    b.onclick = () => { download(name, content); saved.add(name); b.textContent = `Saved: ${name}`; b.dispatchEvent(new CustomEvent('knot:update', { bubbles: true })); };
    return b;
  });
  await step({
    title: files.length > 1 ? 'Save both files' : 'Save your new key',
    body: [text(files.length > 1 ? 'Keep them in two different places, such as a USB stick and another computer. Whoever finds one file still needs your passphrase.' : 'It replaces your lost main key once the recovery is finished.'), ...rows],
    action: 'Next', ready: () => saved.size === files.length, run: async () => {},
  });
}

// ---------------------------------------------------------------- the terminal
export async function boot(config, ui) {
  const w = await open(config);
  const { say } = ui;
  const store = `withy:vaults:${config.chainId}:${config.deployment.toLowerCase()}`;
  const known = () => { try { return JSON.parse(localStorage.getItem(store)) ?? []; } catch { return []; } };
  // Only vault addresses are remembered here. Seeds and passphrases never are.
  const forget = (v) => { try { localStorage.setItem(store, JSON.stringify(known().filter((x) => x !== v))); } catch { /* private mode */ } };
  const remember = (v) => { try { localStorage.setItem(store, JSON.stringify([...known().filter((x) => x !== v), v])); } catch { /* private mode */ } };
  const s = { provider: null, bal: null, vaults: [], busy: false };
  const wallets = new Map();
  addEventListener('eip6963:announceProvider', ({ detail }) => { wallets.set(detail.info.name.toLowerCase().split(/\s+/)[0], detail.provider); });
  dispatchEvent(new Event('eip6963:requestProvider'));

  const mine = () => s.vaults.filter((v) => v.owner === w.account && v.held > 0n);
  const fileName = (kind, vault) => `withy-key-${kind}-${vault.slice(2, 8).toLowerCase()}.json`;
  const when = (t) => new Date(Number(t) * 1000).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' });

  // ------------------------------------------------ state shown on the page
  const banner = el('div', 'position:sticky;top:0;z-index:5;padding:14px clamp(20px,3.4vw,48px);background:#6fc0ff;color:#0a0e13;font-family:Geist,Helvetica,Arial,sans-serif;font-size:17px;font-weight:600;line-height:1.4', { role: 'alert', hidden: true });
  document.body.prepend(banner);
  async function refresh() {
    const list = [];
    for (const v of known()) if (await w.isVault(v)) list.push(await w.vaultInfo(v));
    s.vaults = list;
    s.bal = w.account ? await w.balances() : null;
    const waiting = list.filter((v) => v.pending);
    banner.hidden = !waiting.length;
    banner.textContent = waiting.map((v) => `A recovery is running on vault ${v.vault.slice(0, 8)}…, for wallet ${v.pending.newOwner.slice(0, 8)}…. It can take over on ${when(v.pending.readyAt)}. If you did not start it, ${v.held > 0n ? 'run untie now, and never send anything to this vault again.' : 'never send anything to this vault again.'}`).join(' ');
    ui.vessel({ tied: mine().length > 0 && !(s.bal?.baskets > 0n), has: !w.account || s.bal.baskets > 0n || mine().length > 0 });
    ui.wallet(w.account ? `${w.account.slice(0, 6)}…${w.account.slice(-4)}` : 'Connect wallet');
    const chips = !w.account ? ['connect']
      : [waiting.some((v) => v.pending.readyAt * 1000n <= BigInt(Date.now())) && 'finish', s.bal.baskets > 0n && 'tie', mine().length && 'untie',
        s.bal.baskets > 0n && 'redeem', s.bal.claims.some((c) => c > 0n) && 'claim', s.bal.usdg > 0n && 'weave 250', config.testnet && s.bal.usdg < 250_000000n && 'faucet', 'status'];
    ui.chips([...chips.filter(Boolean), 'help']);
  }

  async function useChain(p) {
    const id = `0x${config.chainId.toString(16)}`;
    if (Number(await p.request({ method: 'eth_chainId' })) === config.chainId) return;
    try { await p.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: id }] }); }
    catch (e) {
      if (e?.code !== 4902 && e?.data?.originalError?.code !== 4902) throw e;
      await p.request({ method: 'wallet_addEthereumChain', params: [{ chainId: id, chainName: config.chainName, rpcUrls: [config.rpc], nativeCurrency: w.chain.nativeCurrency, blockExplorerUrls: config.explorer ? [config.explorer] : [] }] });
    }
    if (Number(await p.request({ method: 'eth_chainId' })) !== config.chainId) throw new Error(`Switch your wallet to ${config.chainName}.`);
  }
  async function connect(name) {
    let p = name ? wallets.get(name) : wallets.size <= 1 ? [...wallets.values()][0] ?? window.ethereum : null;
    if (!p && name) throw new Error('No such wallet here.');
    if (!p && wallets.size > 1) { say('Which wallet?', 'e'); ui.chips([...wallets.keys()].map((n) => `connect ${n}`)); return false; }
    if (!p) throw new Error('No wallet found in this browser.');
    // Connecting again means another account: wallets answer with the old one unless they are asked to choose.
    if (w.account) {
      try { await p.request({ method: 'wallet_requestPermissions', params: [{ eth_accounts: {} }] }); }
      catch (e) { if (e?.code === 4001) throw e; }
    }
    const [a] = await p.request({ method: 'eth_requestAccounts' });
    if (!a) throw new Error('The wallet shared no account.');
    await useChain(p);
    if (s.provider !== p) p.on?.('accountsChanged', ([b]) => { b ? attach(p, b) : w.attach(null, null); refresh().catch(() => {}); });
    s.provider = p; attach(p, a);
    say(`connected to ${config.chainName}`); say(w.account.slice(0, 20) + '…', 'e');
  }
  const attach = (p, a) => w.attach(createWalletClient({ chain: w.chain, transport: custom(p) }), getAddress(a));
  const need = async () => { if (!w.account) throw new Error('Run connect first.'); await useChain(s.provider); };

  // ------------------------------------------------ knots
  async function tie() {
    const amount = s.bal.baskets, owner = w.account;
    if (!amount) throw new Error('Nothing to tie yet. Run weave 250.');
    const pass = { main: choosePassphrase('Main key passphrase'), recovery: choosePassphrase('Recovery key passphrase') };
    const made = await step({
      title: 'Two keys, one knot',
      body: [
        text('Your browser makes a main key and a recovery key. Opening the vault takes your wallet and the main key together. The recovery key can replace both after a three-day wait, so guard it just as well.'),
        warning('Lose your main key and your recovery key and nobody can open this vault. Not even us.'),
        text('Give each key its own passphrase. Then a stolen passphrase opens only one of the files.'),
        el('a', 'color:#f2f6f9;text-decoration:underline;text-underline-offset:4px;justify-self:start;align-self:flex-start', { href: '/docs#risks', target: '_blank', rel: 'noopener' }, 'Read how the lock works'), ...pass.main.nodes, ...pass.recovery.nodes],
      action: 'Make my keys',
      run: async () => {
        const phrase = { main: pass.main.value(), recovery: pass.recovery.value() }, seeds = { main: newSeed('main'), recovery: newSeed('recovery') };
        const pub = { main: await pq.publicKey('main', seeds.main), recovery: await pq.publicKey('recovery', seeds.recovery) };
        const vault = w.vaultFor(owner, pub.main, pub.recovery), files = {};
        for (const kind of ['main', 'recovery']) files[kind] = await seal({ kind, seed: seeds[kind], publicKey: pub[kind], chainId: config.chainId, vault, owner }, phrase[kind]);
        seeds.main.fill(0); seeds.recovery.fill(0);
        return { pub, vault, files };
      },
    });
    await saveFiles([
      { name: fileName('main', made.vault), label: 'Download the main key', content: made.files.main },
      { name: fileName('recovery', made.vault), label: 'Download the recovery key', content: made.files.recovery }]);
    const main = picker('Main key file'), rec = picker('Recovery key file'), again = { main: secret('Main key passphrase', 'off'), recovery: secret('Recovery key passphrase', 'off') };
    await step({
      title: 'Prove the backups work',
      body: [text('Load both files from where you saved them. Each key signs a test message, and the contracts check it before anything is locked.'), main.node, again.main.node, rec.node, again.recovery.node],
      action: 'Check both files',
      run: async (note) => {
        const digest = w.trial(made.vault);
        for (const [kind, input] of [['main', main.input], ['recovery', rec.input]]) {
          note(`Opening the ${kind} key…`);
          const key = await unseal(await fileText(input, `${kind} key`), again[kind].input.value, kind, pq);
          if (keccak256(key.publicKey) !== keccak256(made.pub[kind]) || key.vault.toLowerCase() !== made.vault.toLowerCase()) throw new Error(`That ${kind} key belongs to another vault.`);
          note(kind === 'main' ? 'Testing the main key on chain…' : 'Testing the recovery key on chain, this one takes a moment…');
          const signature = await signer(key)(digest); key.seed.fill(0);
          if (!await (kind === 'main' ? w.checkMain : w.checkRecovery)(key.publicKey, digest, signature)) throw new Error(`The contracts refused the ${kind} key. Nothing was locked.`);
        }
        again.main.input.value = again.recovery.input.value = '';
      },
    });
    say('both backups opened and checked on chain');
    await step({
      title: 'Tie it', action: `Tie ${units(amount)} baskets`,
      body: [text(`Your wallet will ask twice: once to allow the move and once to tie. After that, opening the vault takes this wallet and your main key.`)],
      run: async (note) => {
        if (w.account !== owner) throw new Error('Your wallet switched accounts. Start again.');
        remember(made.vault); note('Waiting for your wallet…');
        await w.tie(amount, made.pub.main, made.pub.recovery);
      },
    });
    say(`${units(amount)} baskets moved to your vault`); say('tied. your wallet and main key open it', 'e');
  }

  async function untie() {
    let warn = false;
    const file = picker('Main key file'), pass = secret('Your passphrase', 'off');
    const out = await step({
      title: 'Untie', action: 'Sign and untie',
      body: [text(`Everything in the vault goes to the connected wallet, ${w.account.slice(0, 8)}…${w.account.slice(-6)}.`), file.node, pass.node],
      run: async (note) => {
        note('Opening the key…');
        const key = await unseal(await fileText(file.input, 'main key'), pass.input.value, 'main', pq);
        if (key.chainId !== config.chainId || !await w.isVault(key.vault)) throw new Error('The vault of this key is not on this network.');
        remember(getAddress(key.vault)); note('Signing, then your wallet asks…');
        const held = await w.untie(getAddress(key.vault), key, signer(key));
        key.seed.fill(0);
        const { pending } = await w.vaultInfo(getAddress(key.vault)); warn = !!pending && pending.newOwner !== w.account;
        return held;
      },
    });
    say('signature  3,309 bytes, checked on chain'); say(`${units(out)} baskets back in your wallet`, 'e');
    if (warn) { say('a recovery still runs on that vault'); say('never send anything to it again', 'e'); }
  }

  async function recover() {
    const file = picker('Recovery key file'), pass = secret('Its passphrase', 'off');
    const rec = await step({
      title: 'Recover a vault', action: 'Open the recovery key',
      body: [text(`Use this if you lost your main key or your wallet. After three days the vault belongs to the connected wallet, ${w.account.slice(0, 8)}…${w.account.slice(-6)}, with a new main key.`), file.node, pass.node],
      run: async () => {
        const key = await unseal(await fileText(file.input, 'recovery key'), pass.input.value, 'recovery', pq);
        if (key.chainId !== config.chainId || !await w.isVault(key.vault)) throw new Error('The vault of this key is not on this network.');
        return { ...key, vault: getAddress(key.vault) };
      },
    });
    const owner = w.account, fresh = choosePassphrase();
    const made = await step({
      title: 'Make a new main key', action: 'Make the key', body: [text('Choose a passphrase for the new main key.'), ...fresh.nodes],
      run: async () => {
        const phrase = fresh.value(), seed = newSeed('main'), publicKey = await pq.publicKey('main', seed);
        const content = await seal({ kind: 'main', seed, publicKey, chainId: config.chainId, vault: rec.vault, owner }, phrase);
        seed.fill(0); return { publicKey, content };
      },
    });
    const name = `withy-key-main-${rec.vault.slice(2, 8).toLowerCase()}-new.json`;
    await saveFiles([{ name, label: 'Download the new main key', content: made.content }]);
    const back = picker('New main key file'), again = secret('Its passphrase', 'off');
    const pending = await step({
      title: 'Check it and start', action: 'Start the recovery',
      body: [text('Load the new file from where you saved it. Then your wallet asks to send the recovery. The wait is three days.'), back.node, again.node],
      run: async (note) => {
        const key = await unseal(await fileText(back.input, 'new main key'), again.input.value, 'main', pq);
        if (keccak256(key.publicKey) !== keccak256(made.publicKey)) throw new Error('That is not the key you just made.');
        const digest = w.trial(rec.vault); note('Testing the new key on chain…');
        const signature = await signer(key)(digest); key.seed.fill(0);
        if (!await w.checkMain(key.publicKey, digest, signature)) throw new Error('The contracts refused the new key.');
        if (w.account !== owner) throw new Error('Your wallet switched accounts. Start again.');
        remember(rec.vault); note('Signing with the recovery key, this takes a moment…');
        const p = await w.startRecovery(rec.vault, rec, made.publicKey, signer(rec));
        rec.seed.fill(0); return p;
      },
    });
    say('recovery started'); say(`run finish after ${when(pending.readyAt)}`, 'e');
  }

  /** This browser may not know the vault, as on another computer or web address. A key file names it. */
  async function findVault(recovering) {
    const file = picker(recovering ? 'New main key file, or the recovery key file' : 'Main or recovery key file');
    return step({
      title: 'Which vault?', action: 'Find the vault', body: [text(`${recovering ? 'This browser does not know the vault you are recovering.' : 'This page will show a warning whenever a recovery runs on your vault.'} A key file says which vault it is. No passphrase is needed.`), file.node],
      run: async () => {
        let f; try { f = JSON.parse(await fileText(file.input, 'key')); } catch (e) { throw e instanceof SyntaxError ? new Error('That is not a Withy key file.') : e; }
        if (f?.withy !== 1 || !isAddress(f.vault, { strict: false })) throw new Error('That is not a Withy key file.');
        const vault = getAddress(f.vault);
        if (f.chainId !== config.chainId || !await w.isVault(vault)) throw new Error('The vault of this key is not on this network.');
        const v = await w.vaultInfo(vault); if (recovering && !v.pending) throw new Error('No recovery is running on that vault.');
        remember(vault); return v;
      },
    });
  }

  const part = (x) => `${x.symbol} ${Number(x.now * 1000n / x.full) / 10}%`;
  const BURNED = 'The issuer of these Stock Tokens removed part of what the basket holds, so they cannot be paid in full right now.';
  /** Asks what to do with stocks that would be paid only in part. Returns the ones to keep as claims. */
  async function keepShort(amount) {
    const short = await w.shortRedeem(amount), some = short.filter((x) => x.now > 0n);
    if (!some.length) return []; // The basket itself refuses to pay nothing for a stock.
    const box = el('input', 'width:22px;height:22px;flex:none;margin:2px 0 0;accent-color:#6fc0ff', { type: 'checkbox', checked: true, id: 'knot-keep' });
    await step({
      title: 'Some stocks are short', action: 'Redeem', run: async () => {},
      body: [text(BURNED), text(`What you would get now: ${some.map(part).join(', ')}.`),
        el('label', 'display:flex;gap:12px;font-weight:500', { htmlFor: box.id }, box, el('span', '', {}, 'Keep these stocks as claims')),
        text('A claim stays open, and pays more if the issuer returns the stocks. It pays less if the issuer removes more. If you take the smaller amount now, the rest is gone for good.')],
    });
    return box.checked ? some.map((x) => x.i) : [];
  }

  let eligible = false;
  /** Only for buying. Everybody can always untie, redeem, claim and recover what is already theirs. */
  async function mayBuy() {
    if (!config.region) return;
    let place; try { const r = await fetch(config.region, { cache: 'no-store' }); if (r.ok) place = await r.json(); } catch { /* handled below */ }
    if (typeof place?.closed !== 'boolean') throw new Error('Your region could not be checked. Try again.');
    if (place.closed) throw new Error('Weaving is not available in your region.');
    if (eligible) return;
    const box = el('input', 'width:22px;height:22px;flex:none;margin:2px 0 0;accent-color:#6fc0ff', { type: 'checkbox', id: 'knot-eligible' });
    box.onchange = () => box.dispatchEvent(new CustomEvent('knot:update', { bubbles: true }));
    await step({
      title: 'Before you weave', action: 'Continue', ready: () => box.checked, run: async () => {},
      body: [text('Stock Tokens may not be sold to U.S. persons, wherever they are, or to people in the United States, Canada, the United Kingdom, Switzerland, the United Arab Emirates, Belarus, Cuba, Iran, Myanmar, North Korea, Russia, South Sudan, Sudan, Syria, Ukraine or Venezuela. Your own country may have rules as well.'),
        warning('Withy is tested and open source, with no independent audit yet. The issuer can freeze or remove Stock Tokens, also those inside the basket. Start with a small amount.'),
        el('label', 'display:flex;gap:12px;font-weight:500', { htmlFor: box.id }, box, el('span', '', {}, 'I am 18 or older, none of these restrictions apply to me, and I accept the risk'))],
    });
    eligible = true;
  }

  // ------------------------------------------------ commands
  const amountOf = (a, d) => {
    const m = String(a).replace(/[$,_]/g, ''); if (!/^\d+(\.\d+)?$/.test(m)) return 0n;
    return parseUnits(m, d);
  };
  const commands = {
    help() {
      say('weave 250   five stocks, one token'); say('tie, untie  lock it, open it'); say('redeem      take the stocks back');
      say(config.testnet ? 'faucet, status, recover, finish, claim' : 'status, recover, finish, claim'); say('watch       warn me about recoveries');
    },
    connect: (a) => connect(a),
    async faucet() { await need(); if (!config.testnet) throw new Error('Only on the testnet.'); say('asking for test USDG'); await w.faucet(); say('1,000 test USDG in your wallet', 'e'); },
    async weave(a) {
      await need(); const max = amountOf(a ?? '250', 6);
      if (!max) throw new Error('Add an amount, like weave 250.');
      await mayBuy();
      const p = await w.plan(max); say(`about ${units(p.cost, 6)} USDG for ${units(p.baskets)} baskets`); say(`never more than ${units(max, 6)} USDG`);
      for (const note of await w.fairPrice(p.baskets)) say(note, 'e');
      await w.weave(max, p); ui.weave(); say(`${units(p.baskets)} baskets minted. tie to lock them`, 'e');
    },
    async tie() { await need(); await refresh(); await tie(); },
    async untie() { await need(); await untie(); },
    async redeem(a) {
      await need(); await refresh(); const amount = a ? amountOf(a, 18) : s.bal.baskets;
      if (!s.bal.baskets) throw new Error(mine().length ? 'Tied. Run untie first.' : 'No baskets here. Run weave 250.');
      if (!amount || amount > s.bal.baskets) throw new Error(`You have ${units(s.bal.baskets)} baskets.`);
      const keep = await keepShort(amount), stuck = await w.redeem(amount, keep); say(`${units(amount)} baskets in`);
      if (keep.length) say(`${keep.map((i) => w.symbols[i]).join(', ')} kept as claims`, stuck.length ? 'o' : 'e');
      if (stuck.length) { say(`${stuck.join(', ')} cannot move right now`); say('run claim later to collect the rest', 'e'); } else if (!keep.length) say('5 Stock Tokens back in your wallet', 'e');
    },
    async claim() {
      await need(); await refresh(); const open = s.bal.claims.map((c, i) => c > 0n ? i : -1).filter((i) => i >= 0);
      if (!open.length) throw new Error('Nothing to claim.');
      const short = await w.shortClaims(s.bal.claims);
      for (const i of open) { try {
        const x = short.find((y) => y.i === i);
        if (x && x.now === 0n) { say(`${x.symbol}: nothing to pay yet, kept`); continue; }
        if (x) await step({ title: 'This claim is short', action: `Take ${part(x)} now`, run: async () => {}, body: [text(BURNED), text('Taking it now settles the claim, and the rest is gone for good. Cancel keeps the claim open.')] });
        await w.claim(i); say(`${w.symbols[i]} collected`, 'e'); } catch (e) { say(`${w.symbols[i]}: ${e === CANCELLED ? 'claim kept' : explain(e)}`); } }
    },
    async recover() { await need(); await recover(); },
    async finish() {
      await need(); await refresh(); const v = s.vaults.find((x) => x.pending) ?? await findVault(true);
      if (await w.now() < v.pending.readyAt) throw new Error(`Not yet. Ready ${when(v.pending.readyAt)}.`);
      await w.finishRecovery(v.vault); say('recovery finished'); say('the new wallet and key are in charge', 'e');
    },
    /** Works without a wallet, on any computer: an address, or a key file if there is none. */
    async watch(a) {
      let v;
      if (a) {
        if (!isAddress(a, { strict: false })) throw new Error('That is not an address.');
        if (!await w.isVault(getAddress(a))) throw new Error('That is not a Withy vault on this network.');
        v = await w.vaultInfo(getAddress(a)); remember(v.vault);
      } else v = await findVault(false);
      say(`${units(v.held)} baskets in ${v.vault.slice(0, 10)}…`); say(`owner ${v.owner.slice(0, 10)}…`);
      say(v.pending ? 'A RECOVERY IS RUNNING. see the top' : 'no recovery is running', 'e');
      say('open this page every day or two');
    },
    unwatch(a) {
      if (!isAddress(a ?? '', { strict: false }) || !known().includes(getAddress(a))) throw new Error('Not watching that address.');
      forget(getAddress(a)); say('no longer watching it');
    },
    async status() {
      await need(); await refresh();
      say(`${units(s.bal.eth)} ETH, ${units(s.bal.usdg, 6)} USDG`); say(`${units(s.bal.baskets)} baskets in your wallet`, 'e');
      for (const v of s.vaults) say(`${units(v.held)} tied in ${v.vault.slice(0, 10)}…${v.owner === w.account ? '' : ' (other wallet)'}`);
    },
  };

  await refresh();
  setInterval(() => { if (!s.busy && !document.hidden && s.vaults.length) refresh().catch(() => {}); }, 60_000);
  return {
    /** True if the command is one of the live ones. */
    has: (c) => Object.hasOwn(commands, c),
    async run(c, a) {
      if (s.busy) { say('Still busy with the last command.'); return; }
      s.busy = true; ui.render();
      try { if (await commands[c](a) !== false) await refresh(); }
      catch (e) { say(e === CANCELLED ? 'Cancelled. Nothing moved.' : explain(e), 'e'); refresh().then(ui.render, () => {}); }
      finally { s.busy = false; ui.render(); }
    },
  };
}
