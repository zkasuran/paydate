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
/** One fetch per TTL, shared by every request this instance serves. */
async function cached(key, ttlMs, load) {
  const hit = memo.get(key);
  if (hit && Date.now() - hit.at < ttlMs) return hit.value;
  const value = await load();
  memo.set(key, { at: Date.now(), value });
  return value;
}
export const _reset = () => memo.clear();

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
  const list = await cached('chains', 10 * 60_000, () => getJson(`${base()}/v2/chains`, { timeoutMs: 9000, retries: 2 }));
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
