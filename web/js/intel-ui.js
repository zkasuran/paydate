// Shared pieces of the intelligence pages: one call to the API, status chips, share bars and compact numbers.
import { h, clear, fill } from './ui.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Call one module. A busy upstream (502, 503) is tried once more. Returns {ok, data} or {ok:false, error}. */
export async function getIntel(module, params = {}) {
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
  if ([0, 502, 503].includes(got.status)) { await sleep(1500); got = await once(); }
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

export { h, clear, fill };
