// DexScreener: an independent index of Solana pools, used to cross-check Jupiter's price, volume and market cap.
// Public, no key. Rate limit 300 requests a minute on these endpoints.
import { getJson } from './http.js';

const BASE = process.env.DEXSCREENER_BASE || 'https://api.dexscreener.com';
const num = (x) => { const v = Number(x); return Number.isFinite(v) ? v : null; };

/** Venue label in the same words the miner uses. */
export function venueOf(p) {
  const labels = (p.labels || []).map((l) => String(l).toLowerCase());
  if (p.dexId === 'orca') return labels.includes('wp') ? 'Orca Whirlpool' : 'Orca';
  if (p.dexId === 'raydium') return labels.includes('clmm') ? 'Raydium CLMM' : labels.includes('cpmm') ? 'Raydium CPMM' : 'Raydium AMM';
  if (p.dexId === 'meteora') return labels.includes('dlmm') ? 'Meteora DLMM' : labels.includes('dyn2') ? 'Meteora DAMM v2' : 'Meteora DAMM';
  if (p.dexId === 'pumpswap') return 'PumpSwap';
  return p.dexId || 'unknown';
}

function pair(p) {
  return {
    pool: p.pairAddress, venue: venueOf(p), dexId: p.dexId, base: p.baseToken?.address, quote: p.quoteToken?.address,
    baseSymbol: p.baseToken?.symbol, quoteSymbol: p.quoteToken?.symbol, priceUsd: num(p.priceUsd), liquidityUsd: num(p.liquidity?.usd),
    volume24hUsd: num(p.volume?.h24), marketCapUsd: num(p.marketCap), fdvUsd: num(p.fdv), url: p.url,
  };
}

/** Every Solana pool DexScreener lists for a token (at most 30), deepest first. */
export async function tokenPairs(mint) {
  const list = await getJson(`${BASE}/token-pairs/v1/solana/${mint}`, { timeoutMs: 9000, retries: 2 });
  return (Array.isArray(list) ? list : []).filter((p) => p.chainId === 'solana').map(pair).sort((a, b) => (b.liquidityUsd ?? 0) - (a.liquidityUsd ?? 0));
}

/** One reference pool per token for up to 30 mints in one call. Map(mint -> pair) where the token is the pool's base. */
export async function tokensBatch(mints) {
  const out = new Map();
  for (let i = 0; i < mints.length; i += 30) {
    const batch = mints.slice(i, i + 30);
    const list = await getJson(`${BASE}/tokens/v1/solana/${batch.join(',')}`, { timeoutMs: 9000, retries: 2 });
    for (const p of Array.isArray(list) ? list : []) {
      const x = pair(p);
      if (!batch.includes(x.base)) continue;
      const prev = out.get(x.base);
      if (!prev || (x.liquidityUsd ?? 0) > (prev.liquidityUsd ?? 0)) out.set(x.base, x);
    }
  }
  return out;
}

/**
 * Summary of a token's pools: total liquidity, 24h volume and a liquidity-weighted price from the pools where it is the base.
 * DexScreener returns at most 30 pools, so the totals are a floor for tokens with a long tail of tiny pools.
 */
export function summarizePairs(mint, pairs) {
  const mine = pairs.filter((p) => p.base === mint || p.quote === mint);
  const asBase = mine.filter((p) => p.base === mint && p.priceUsd > 0 && p.liquidityUsd > 0);
  return {
    pools: mine.length,
    liquidityUsd: mine.reduce((t, p) => t + (p.liquidityUsd ?? 0), 0),
    volume24hUsd: mine.reduce((t, p) => t + (p.volume24hUsd ?? 0), 0),
    priceUsd: weightedMedian(asBase.map((p) => [p.priceUsd, p.liquidityUsd])),
    marketCapUsd: asBase[0]?.marketCapUsd ?? null,
    capped: pairs.length >= 30,
  };
}

/**
 * The liquidity-weighted median of [value, weight] pairs. A mean is not used on purpose: DexScreener sometimes carries a
 * stale price for one deep pool (Raydium's SOL/USDC at $37 when SOL traded at $72, on 2026-11-30), and one bad deep pool
 * would drag a mean far off. The median ignores it as long as most of the liquidity agrees.
 */
export function weightedMedian(pairs) {
  const xs = pairs.filter(([v, w]) => Number.isFinite(v) && w > 0).sort((a, b) => a[0] - b[0]);
  const total = xs.reduce((t, [, w]) => t + w, 0);
  if (!total) return null;
  let acc = 0;
  for (const [v, w] of xs) { acc += w; if (acc >= total / 2) return v; }
  return xs.at(-1)[0];
}
