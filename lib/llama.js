// DefiLlama: total value locked for a named protocol or chain. Public, no key.
import { getJson, HttpError } from './http.js';

const BASE = process.env.LLAMA_BASE || 'https://api.llama.fi';

/** "Kamino Lend" -> "kamino-lend". DefiLlama slugs are lower case with hyphens. */
export const slugify = (s) => String(s || '').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');

/** Current TVL of a protocol slug in USD, or null when DefiLlama has no protocol by that slug. */
export async function protocolTvl(slug) {
  try {
    const v = await getJson(`${BASE}/tvl/${encodeURIComponent(slug)}`, { timeoutMs: 9000, retries: 2 });
    const x = Number(v);
    return Number.isFinite(x) && x >= 0 ? x : null;
  } catch (e) {
    if (e instanceof HttpError && e.status >= 400 && e.status < 500) return null;
    throw e;
  }
}

/** Current TVL of a chain by name (for example Solana), or null. */
export async function chainTvl(name) {
  const list = await getJson(`${BASE}/v2/chains`, { timeoutMs: 9000, retries: 2 });
  const want = String(name).toLowerCase();
  const c = (Array.isArray(list) ? list : []).find((x) => String(x.name).toLowerCase() === want || String(x.gecko_id || '').toLowerCase() === want);
  return c ? { name: c.name, tvlUsd: Number(c.tvl) } : null;
}
