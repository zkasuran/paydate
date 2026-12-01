import { getJson, HttpError } from './http.js';

const BASE = process.env.JUPITER_BASE || 'https://lite-api.jup.ag';
export const USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';

// Prices are reused for 15 seconds. One treasury read measures several pools that share SOL or USDC, and the lite API
// rate-limits a burst of identical lookups.
const priceMemo = new Map();
const PRICE_TTL = 15_000;

export async function prices(mints) {
  const out = new Map();
  const now = Date.now();
  const want = [];
  for (const m of mints) { const hit = priceMemo.get(m); if (hit && now - hit.at < PRICE_TTL) out.set(m, hit.value); else want.push(m); }
  for (let i = 0; i < want.length; i += 50) {
    const batch = want.slice(i, i + 50);
    const res = await getJson(`${BASE}/price/v3?ids=${batch.join(',')}`, { timeoutMs: 9000 });
    for (const m of batch) {
      if (!(res[m]?.usdPrice > 0)) continue;
      const value = { usd: res[m].usdPrice, liquidity: res[m].liquidity ?? null, blockId: res[m].blockId ?? null };
      out.set(m, value);
      priceMemo.set(m, { at: now, value });
    }
  }
  if (priceMemo.size > 2000) priceMemo.clear();
  return out;
}

const n = (x) => (typeof x === 'number' && Number.isFinite(x) ? x : null);

/** The fields of a Jupiter token record that Paydate uses, with missing numbers as null. */
export function profile(t) {
  const s = t.stats24h || {};
  const volume = n(s.buyVolume) != null || n(s.sellVolume) != null ? (n(s.buyVolume) || 0) + (n(s.sellVolume) || 0) : null;
  const organic = n(s.buyOrganicVolume) != null || n(s.sellOrganicVolume) != null ? (n(s.buyOrganicVolume) || 0) + (n(s.sellOrganicVolume) || 0) : null;
  return {
    mint: t.id, symbol: t.symbol, name: t.name, decimals: t.decimals, usdPrice: n(t.usdPrice), priceBlockId: t.priceBlockId ?? null,
    liquidityUsd: n(t.liquidity), mcapUsd: n(t.mcap), fdvUsd: n(t.fdv), circSupply: n(t.circSupply), totalSupply: n(t.totalSupply),
    holders: n(t.holderCount), volume24hUsd: volume, organicVolume24hUsd: organic, verified: t.isVerified === true, tags: Array.isArray(t.tags) ? t.tags : [],
    organicScoreLabel: t.organicScoreLabel ?? null, tokenProgram: t.tokenProgram ?? null,
    mintAuthorityDisabled: t.audit?.mintAuthorityDisabled ?? null, topHoldersPct: n(t.audit?.topHoldersPercentage),
  };
}

/** Jupiter's token search. A query is a symbol, a name or up to 100 comma-separated mints. */
export async function tokenSearch(query) {
  const list = await getJson(`${BASE}/tokens/v2/search?query=${encodeURIComponent(query)}`, { timeoutMs: 9000, retries: 2 });
  return Array.isArray(list) ? list : [];
}

/** Token records for many mints, keyed by mint. Symbol, name and decimals plus market fields (see profile). */
export async function metadata(mints) {
  const out = new Map();
  for (let i = 0; i < mints.length; i += 50) {
    const batch = mints.slice(i, i + 50);
    const res = await getJson(`${BASE}/tokens/v2/search?query=${batch.join(',')}`, { timeoutMs: 9000, retries: 3 });
    for (const t of res) if (batch.includes(t.id)) out.set(t.id, profile(t));
  }
  return out;
}

/** Quote a sale into USDC. Returns {outUsd} or {noRoute:true}. Throws on rate limit or outage. */
export async function quoteToUsdc(mint, rawAmount) {
  const url = `${BASE}/swap/v1/quote?inputMint=${mint}&outputMint=${USDC}&amount=${rawAmount}&slippageBps=50`;
  try {
    const q = await getJson(url, { timeoutMs: 9000, retries: 3 });
    const out = Number(q.outAmount) / 1e6;
    return out > 0 ? { outUsd: out } : { noRoute: true };
  } catch (e) {
    if (e instanceof HttpError && (e.status === 400 || e.status === 404)) return { noRoute: true };
    throw e;
  }
}
