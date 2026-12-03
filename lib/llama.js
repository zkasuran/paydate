// DefiLlama: total value locked for a named protocol or chain. Public, no key.
import { getJson, HttpError } from './http.js';

const base = () => process.env.LLAMA_BASE || 'https://api.llama.fi';

/** "Kamino Lend" -> "kamino-lend". DefiLlama slugs are lower case with hyphens. */
export const slugify = (s) => String(s || '').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
const norm = (s) => String(s || '').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, ' ').trim();

/** Words people add to a chain or protocol name that are not part of it. */
export const stripNoise = (s) => String(s || '').replace(/\b(chain|network|blockchain|ecosystem|defi|tvl|total value locked|protocol)\b/gi, ' ').replace(/\s+/g, ' ').trim();

// DefiLlama lists some chains twice. These names go to the entry that holds the value.
const CHAIN_ALIAS = {
  optimism: 'op mainnet', op: 'op mainnet', 'bnb': 'bsc', 'bnb chain': 'bsc', 'bnb smart chain': 'bsc', 'binance smart chain': 'bsc', binance: 'bsc',
  'arbitrum one': 'arbitrum', 'polygon pos': 'polygon', matic: 'polygon', 'avalanche c chain': 'avalanche', avax: 'avalanche', hyperliquid: 'hyperliquid l1',
};

const memo = new Map();
const inflight = new Map();
/** One fetch per TTL, shared by every request this instance serves, and one fetch at a time when several arrive together. A failed refresh serves the older copy for up to staleMs more. */
async function cached(key, ttlMs, load, staleMs = 0) {
  const hit = memo.get(key);
  if (hit && Date.now() - hit.at < ttlMs) return hit.value;
  if (inflight.has(key)) return inflight.get(key);
  const run = (async () => {
    try {
      const value = await load();
      memo.set(key, { at: Date.now(), value });
      return value;
    } catch (e) {
      if (hit && Date.now() - hit.at < ttlMs + staleMs) return hit.value;
      throw e;
    }
  })().finally(() => inflight.delete(key));
  inflight.set(key, run);
  return run;
}
export const _reset = () => { memo.clear(); inflight.clear(); };

/** Current TVL of a protocol slug in USD or null when DefiLlama has no protocol by that slug. */
export async function protocolTvl(slug) {
  try {
    const v = await getJson(`${base()}/tvl/${encodeURIComponent(slug)}`, { timeoutMs: 9000, retries: 2 });
    const x = typeof v === 'number' || (typeof v === 'string' && v.trim() !== '') ? Number(v) : NaN;
    return Number.isFinite(x) && x >= 0 ? x : null;
  } catch (e) {
    if (e instanceof HttpError && e.status >= 400 && e.status < 500) return null;
    if (e instanceof HttpError && e.message === 'invalid JSON') return null; // an empty body is not a figure
    throw e;
  }
}

/** Current TVL of a chain by name (Solana, Ethereum, Base, BNB Chain...) or null. */
export async function chainTvl(name) {
  const list = await cached('chains', 10 * 60_000, () => getJson(`${base()}/v2/chains`, { timeoutMs: 9000, retries: 2 }), 6 * 3600_000);
  const want = norm(name);
  const target = CHAIN_ALIAS[want] || want;
  if (!target) return null;
  const chains = Array.isArray(list) ? list : [];
  const c = chains.find((x) => norm(x.name) === target) || chains.find((x) => norm(x.gecko_id) === target && Number(x.tvl) > 0);
  return c ? { name: c.name, tvlUsd: Number(c.tvl) } : null;
}

/**
 * The slugs a protocol name most likely means, best first (at most three). DefiLlama's own slugs are not the names people use ("Curve" is
 * curve-finance), so this reads the public protocol list: an exact name first (a parent such as Aave covers every version), then a name that
 * starts with it as whole words, the biggest by value locked first. The caller keeps the first slug that DefiLlama can price.
 */
export async function findProtocol(name) {
  const want = norm(stripNoise(name));
  if (want.length < 2) return [];
  const { parents, items } = await cached('protocols', 60 * 60_000, async () => {
    // The list is about 7 MB. Keep only names, slugs and value locked so the full document can be freed.
    const data = await getJson(`${base()}/lite/protocols2`, { timeoutMs: 12000, retries: 1, maxBytes: 20_000_000 });
    return {
      parents: (data?.parentProtocols || []).map((p) => ({ slug: String(p.id || '').replace(/^parent#/, ''), name: norm(p.name) })).filter((p) => p.slug),
      items: (data?.protocols || []).map((p) => ({ slug: slugify(p.name), name: norm(p.name), tvl: Number(p.tvl) || 0 })),
    };
  });
  const starts = (n) => n === want || n.startsWith(`${want} `);
  const out = [];
  const add = (slug) => { if (slug && !out.includes(slug)) out.push(slug); };
  for (const p of parents.filter((x) => x.name === want)) add(p.slug);
  for (const p of items.filter((x) => x.name === want).sort((a, b) => b.tvl - a.tvl)) add(p.slug);
  for (const p of parents.filter((x) => starts(x.name)).sort((a, b) => a.name.length - b.name.length)) add(p.slug);
  for (const p of items.filter((x) => starts(x.name)).sort((a, b) => b.tvl - a.tvl)) add(p.slug);
  return out.slice(0, 3);
}

// ---------------------------------------------------------------------------------------------------------------------------
// The protocol directory: every protocol DefiLlama lists, its parent, category, chains and value locked, read once and indexed.
// A name people type is matched against it exactly first, then by whole words, then by spelling.

const VERSION = /^(v\d+(\.\d+)?|version \d+)$/;
const NOT_A_CHAIN = /(^|-)(borrowed|staking|pool2|doublecounted|liquidstaking|vesting|offers|treasury)$/i;

/** Protocol names people use that DefiLlama lists under another name. */
const NAME_ALIAS = { instadapp: 'fluid', sushi: 'sushiswap', pancake: 'pancakeswap', uni: 'uniswap', maker: 'sky lending', makerdao: 'sky lending', 'maker dao': 'sky lending', sky: 'sky lending', yearn: 'yearn finance', rocketpool: 'rocket pool', 'ether fi': 'ether.fi', etherfi: 'ether.fi' };

const compact = (s) => norm(s).replace(/ /g, '');
const cleanChains = (o) => { const out = {}; for (const [k, v] of Object.entries(o || {})) { const n = Number(v); if (Number.isFinite(n) && n > 0 && !NOT_A_CHAIN.test(k) && !/^(borrowed|staking|pool2|doublecounted|liquidstaking|vesting|offers)$/i.test(k)) out[k] = n; } return out; };

export function buildDirectory(full, lite) {
  const parentNames = new Map((lite?.parentProtocols || []).map((p) => [p.id, p]));
  const items = (Array.isArray(full) ? full : []).map((p) => ({
    kind: 'protocol', name: String(p.name || ''), norm: norm(p.name), compact: compact(p.name), slug: p.slug || slugify(p.name), symbol: p.symbol && p.symbol !== '-' ? String(p.symbol) : null,
    geckoId: p.gecko_id || null, category: p.category || null, tvl: Number(p.tvl) || 0, change1d: Number.isFinite(Number(p.change_1d)) ? Number(p.change_1d) : null,
    change7d: Number.isFinite(Number(p.change_7d)) ? Number(p.change_7d) : null, chains: cleanChains(p.chainTvls), chainNames: Array.isArray(p.chains) ? p.chains : [], parent: p.parentProtocol || null,
  })).filter((p) => p.norm);
  const parents = new Map();
  for (const it of items) {
    if (!it.parent) continue;
    let g = parents.get(it.parent);
    if (!g) {
      const meta = parentNames.get(it.parent);
      const slug = it.parent.replace(/^parent#/, '');
      const name = meta?.name || slug.split('-').map((w) => w[0]?.toUpperCase() + w.slice(1)).join(' ');
      g = { kind: 'parent', id: it.parent, name, norm: norm(name), compact: compact(name), slug, geckoId: meta?.gecko_id || null, symbol: null, children: [], description: meta?.description || '' };
      parents.set(it.parent, g);
    }
    g.children.push(it);
  }
  for (const g of parents.values()) {
    g.tvl = g.children.reduce((s, c) => s + c.tvl, 0);
    const prev = g.children.reduce((s, c) => s + (c.change1d != null && c.change1d > -100 ? c.tvl / (1 + c.change1d / 100) : c.tvl), 0);
    const prev7 = g.children.reduce((s, c) => s + (c.change7d != null && c.change7d > -100 ? c.tvl / (1 + c.change7d / 100) : c.tvl), 0);
    g.change1d = prev > 0 ? ((g.tvl / prev) - 1) * 100 : null;
    g.change7d = prev7 > 0 ? ((g.tvl / prev7) - 1) * 100 : null;
    const byCat = new Map();
    for (const c of g.children) byCat.set(c.category, (byCat.get(c.category) || 0) + c.tvl);
    g.category = [...byCat.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || null;
    g.chains = {};
    for (const c of g.children) for (const [k, v] of Object.entries(c.chains)) g.chains[k] = (g.chains[k] || 0) + v;
    g.chainNames = [...new Set(g.children.flatMap((c) => c.chainNames))];
  }
  // A parent that has the same name as one of its children (Lido, Aave) stands for the whole family; the child stays reachable by its own name.
  const categories = new Map();
  for (const it of items) if (it.category) categories.set(norm(it.category), it.category);
  return { items, parents: [...parents.values()], categories };
}

/** The directory, read once per half hour. DefiLlama's own list carries the parent link; the lite list carries the parents' names. */
export async function directory() {
  return cached('directory', 30 * 60_000, async () => {
    const [full, lite] = await Promise.all([
      getJson(`${base()}/protocols`, { timeoutMs: 14000, retries: 1, maxBytes: 40_000_000 }),
      getJson(`${base()}/lite/protocols2`, { timeoutMs: 12000, retries: 1, maxBytes: 20_000_000 }).catch(() => null),
    ]);
    return buildDirectory(full, lite);
  }, 6 * 3600_000);
}

/** Character-bigram Dice similarity of two compact strings, 0 to 1. */
export function dice(a, b) {
  if (a === b) return 1;
  if (a.length < 2 || b.length < 2) return 0;
  const grams = (s) => { const m = new Map(); for (let i = 0; i < s.length - 1; i++) { const g = s.slice(i, i + 2); m.set(g, (m.get(g) || 0) + 1); } return m; };
  const x = grams(a); const y = grams(b);
  let hit = 0;
  for (const [g, n] of x) hit += Math.min(n, y.get(g) || 0);
  return (2 * hit) / (a.length - 1 + b.length - 1);
}

const tokens = (s) => norm(s).split(' ').filter((w) => w && !VERSION.test(w));

/**
 * The directory entries a name most likely means, best first, each {entry, how}. how is exact, compact, alias, whole-words, renamed (same CoinGecko id), family, spelling or described-as.
 * A parent beats a child of the same name. Nothing is returned for a name that matches only by chance.
 */
export function match(dir, name) {
  const want = norm(stripNoiseLight(name));
  if (want.length < 2) return [];
  const w = compact(want);
  const pool = [...dir.parents, ...dir.items];
  const byTvl = (a, b) => (b.tvl || 0) - (a.tvl || 0);
  const parentFirst = (a, b) => (a.kind === b.kind ? byTvl(a, b) : a.kind === 'parent' ? -1 : 1);
  const out = [];
  const add = (list, how) => { for (const e of list) if (!out.some((o) => o.entry === e)) out.push({ entry: e, how }); };
  add(pool.filter((e) => e.norm === want).sort(parentFirst), 'exact');
  add(pool.filter((e) => e.compact === w).sort(parentFirst), 'compact');
  const alias = NAME_ALIAS[want];
  if (alias) add(pool.filter((e) => e.norm === alias || e.norm.startsWith(`${alias} `)).sort(parentFirst), 'alias');
  if (out.length) return out.slice(0, 3);
  add(pool.filter((e) => e.norm.startsWith(`${want} `)).sort(parentFirst), 'whole-words');
  add(pool.filter((e) => e.geckoId && e.geckoId === want.replace(/ /g, '-')).sort(byTvl).slice(0, 1), 'renamed');
  const wt = tokens(want);
  if (!out.length && wt.length >= 2) add(pool.filter((e) => { const et = tokens(e.name); return wt.every((t) => et.includes(t)); }).sort((a, b) => (tokens(a.name).length - tokens(b.name).length) || parentFirst(a, b)).slice(0, 2), 'family');
  if (!out.length && w.length >= 4) {
    const scored = pool.map((e) => ({ e, s: dice(w, e.compact) })).filter((x) => x.s >= 0.8).sort((a, b) => (b.s - a.s) || byTvl(a.e, b.e));
    if (scored.length && (scored.length === 1 || scored[0].s - scored[1].s >= 0.04 || scored[0].e.tvl > scored[1].e.tvl)) add([scored[0].e], 'spelling');
  }
  // A product family that DefiLlama renamed (Instadapp became Fluid): the parent's own description names it.
  if (!out.length && w.length >= 5) add(dir.parents.filter((p) => p.description && new RegExp(`\\bby ${want.replace(/[^a-z0-9 ]/g, '')}\\b`, 'i').test(norm(p.description))).sort(byTvl).slice(0, 1), 'described-as');
  return out.slice(0, 3);
}

/** A name without the words that describe the question instead of the protocol. Keeps "Defi Saver" whole. */
export function stripNoiseLight(s) {
  return String(s || '').replace(/\b(total value locked|tvl|right now|currently|today|at the moment)\b/gi, ' ').replace(/^\s*(the|protocol)\s+/i, ' ').replace(/\s+(protocol|contracts)\s*$/i, ' ').replace(/\s+/g, ' ').trim();
}

/** The chains a protocol or parent entry holds value on, largest first. */
export const chainBreakdown = (entry) => Object.entries(entry.chains || {}).sort((a, b) => b[1] - a[1]).map(([chain, tvl]) => ({ chain, tvl }));

/** Total value locked by category (sum over the protocols listed under it). Null when no category by that name. */
export async function categoryTvl(name, dir) {
  dir = dir || await directory();
  const key = norm(name).replace(/^(dexes|dex|decentralized exchanges?)$/, 'dexs');
  const cat = dir.categories.get(key) || dir.categories.get(key.replace(/s$/, '')) || dir.categories.get(`${key}s`);
  if (!cat) return null;
  const items = dir.items.filter((i) => i.category === cat);
  return { name: cat, tvlUsd: items.reduce((s, i) => s + i.tvl, 0), protocols: items.length, top: items.sort((a, b) => b.tvl - a.tvl).slice(0, 3).map((i) => ({ name: i.name, tvl: i.tvl })) };
}

/** Total value locked across DeFi: DefiLlama's own latest figure with double counting removed. */
export async function totalTvl() {
  const rows = await cached('total', 10 * 60_000, () => getJson(`${base()}/v2/historicalChainTvl`, { timeoutMs: 12000, retries: 1, maxBytes: 12_000_000 }), 6 * 3600_000);
  const last = Array.isArray(rows) ? rows[rows.length - 1] : null;
  const prev = Array.isArray(rows) && rows.length > 1 ? rows[rows.length - 2] : null;
  return last && Number(last.tvl) > 0 ? { tvlUsd: Number(last.tvl), change1d: prev && Number(prev.tvl) > 0 ? ((Number(last.tvl) / Number(prev.tvl)) - 1) * 100 : null, date: new Date(last.date * 1000).toISOString().slice(0, 10) } : null;
}
