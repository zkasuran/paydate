// Shared pieces of the intelligence pages: one call to the API, status chips, share bars and compact numbers.
import { h, clear, fill } from './ui.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Call one module. A busy upstream (502, 503) is tried once more. Returns {ok, data} or {ok:false, error}. */
export async function getIntel(module, params = {}, { retry = true } = {}) {
  const qs = new URLSearchParams(Object.entries(params).filter(([, v]) => v !== '' && v != null));
  const once = async () => {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), 28_000);
    try {
      const r = await fetch(`/api/intel/${module}?${qs}`, { signal: ctl.signal });
      let j = null;
      try { j = await r.json(); } catch { /* not JSON */ }
      return { status: r.status, j };
    } catch { return { status: 0, j: null }; } finally { clearTimeout(t); }
  };
  let got = await once();
  if (retry && [0, 502, 503].includes(got.status)) { await sleep(1500); got = await once(); }
  if (got.status === 200 && got.j) return { ok: true, data: got.j };
  return { ok: false, error: got.j?.message || (got.status === 429 ? 'Too many requests. Wait a moment.' : 'The data source did not answer. Try again in a moment.') };
}

export const usdShort = (x) => {
  if (x == null || !Number.isFinite(x)) return 'n/a';
  const a = Math.abs(x);
  if (a >= 1e12) return `$${(x / 1e12).toFixed(2)}T`;
  if (a >= 1e9) return `$${(x / 1e9).toFixed(2)}B`;
  if (a >= 1e6) return `$${(x / 1e6).toFixed(1)}M`;
  if (a >= 1e3) return `$${Math.round(x).toLocaleString('en-US')}`;
  if (a >= 1) return `$${x.toFixed(2)}`;
  return `$${x.toPrecision(3)}`;
};
export const signed = (x, d = 1, unit = '%') => (x == null || !Number.isFinite(x) ? 'n/a' : `${x > 0 ? '+' : ''}${x.toFixed(d)}${unit}`);
export const CHAIN_LABEL = { ethereum: 'Ethereum', base: 'Base', arbitrum: 'Arbitrum', optimism: 'OP Mainnet', polygon: 'Polygon', avalanche: 'Avalanche', bsc: 'BNB Chain', solana: 'Solana' };
export const chainName = (c) => CHAIN_LABEL[c] || c;
export const num = (x) => (x == null || !Number.isFinite(x) ? 'n/a' : Number(x).toLocaleString('en-US'));

/** A small status chip. kind: ok, warn, bad or empty. */
export const chip = (text, kind = '') => h('span', { class: `tag ${kind}`.trim() }, text);

/** A share bar. pct 0 to 100, kind warn or bad changes the colour. */
export function bar(pct, kind = '') {
  const i = h('i', { class: kind });
  i.style.setProperty('width', `${Math.max(1, Math.min(100, pct))}%`);
  return h('div', { class: 'meter', role: 'img', 'aria-label': `${Math.round(pct)} percent` }, i);
}

export const loading = (root, text = 'Reading live data…') => fill(root, h('div', { class: 'card' }, h('div', { class: 'skel' }), h('p', { class: 'muted small mt', role: 'status' }, text)));
export const problem = (root, text) => fill(root, h('div', { class: 'err', role: 'alert' }, text));

/** A row of demo buttons that fill and run a form. */
export const demoRow = (demos, run) => h('div', { class: 'pill-row' }, demos.map(([label, params]) => h('button', { class: 'chip', type: 'button', onclick: () => run(params) }, label)));

/** Findings go behind a closed details element: useful to read, never the headline. */
export const worthKnowing = (flags) => (flags?.length ? h('details', { class: 'more' }, h('summary', {}, `${flags.length} thing${flags.length === 1 ? '' : 's'} worth knowing`), h('ul', {}, flags.map((f) => h('li', {}, f)))) : null);

/** A figure in the unit its intent uses. */
export function formatFor(intent, v) {
  if (v == null) return 'n/a';
  if (intent === 'CRYPTO_PRICE_USD') return `$${Number(v).toFixed(4)}`;
  if (intent === 'GAS_PRICE_GENERAL') return `${Number(v)} gwei`;
  if (intent === 'VALIDATOR_PERFORMANCE_VERIFY_GENERAL') return `${Number(v) / 1e9} ETH`;
  if (intent === 'SSL_VERIFICATION_CERT') return v ? 'valid' : 'not valid';
  return String(v);
}

/** What a Telegraph second opinion says: the miner, both figures, the verdict and the node's receipt. */
export function telegraphCard(t) {
  const verdict = { agrees: ['Agrees', 'ok'], loose: ['Close', 'warn'], disagrees: ['Disagrees', 'bad'] }[t?.status];
  if (!verdict) return h('p', { class: 'small muted' }, t?.reason || 'No second opinion just now.');
  return h('div', { class: 'card' },
    h('div', { class: 'row between' }, h('h3', {}, 'Telegraph second opinion'), chip(verdict[0], verdict[1])),
    h('p', { class: 'small mt' }, `${t.miner.name} (miner ${t.miner.id}, ranked ${t.miner.rank} for ${t.intent}) says ${formatFor(t.intent, t.answer)}. Paydate read ${formatFor(t.intent, t.measured)}.`),
    h('p', { class: 'small muted' }, `${t.detail ? `${t.detail}. ` : ''}Cost $${Number(t.cost_usd).toFixed(2)} of test USDC. ${t.signal_verified ? 'The node confirms it recorded this answer.' : 'The node did not confirm the receipt.'}${t.cached ? ' Reused from the last ten minutes, so nothing new was bought.' : ''}`),
    t.receipt_url ? h('a', { class: 'small', href: t.receipt_url, rel: 'noopener' }, `Receipt ${String(t.signal_hash).slice(0, 12)}…`) : null);
}

/** A button that buys one independent answer for the check on screen and shows it under the button. params are the same ones that made the answer. */
export function askTelegraph(module, params, label = 'Ask Telegraph for a second opinion') {
  const out = h('div', { 'aria-live': 'polite' });
  const btn = h('button', { class: 'btn', type: 'button' }, label);
  btn.addEventListener('click', async () => {
    btn.disabled = true;
    fill(out, h('p', { class: 'small muted', role: 'status' }, 'Buying one independent answer from Telegraph…'));
    const r = await getIntel(module, { ...params, second_opinion: '1' }, { retry: false });
    btn.disabled = false;
    fill(out, r.ok ? telegraphCard(r.data.telegraph) : h('p', { class: 'small muted' }, r.error));
  });
  return h('div', { class: 'stack' }, h('div', { class: 'row' }, btn, h('span', { class: 'tiny muted' }, '$0.01 of test USDC. One miner that is not ours.')), out);
}

export { h, clear, fill };
