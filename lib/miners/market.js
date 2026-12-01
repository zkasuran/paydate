// FINANCIAL_DATA_GENERAL for Solana tokens: market cap and 24-hour volume from Jupiter's token index, cross-checked
// against DexScreener's pool index. Organic volume (Jupiter's estimate of volume not from bots) is reported beside it,
// because raw Solana volume is inflated by arbitrage and that matters to anyone sizing a sale against it.
import { resolveToken } from '../tokens.js';
import * as dex from '../dexscreener.js';
import { fail, round, spreadBps, usd, solscan } from './common.js';

export const intent = 'FINANCIAL_DATA_GENERAL';

export async function answer(q, deps = { resolveToken, dex }) {
  const input = String(q.asset ?? q.token ?? q.symbol ?? '').trim();
  if (!input) throw fail('bad_input', 'Send a Solana token mint address or a symbol such as JUP.');
  const t = await deps.resolveToken(input, { requireVerified: true, nativeOnly: true });
  const pairs = await deps.dex.tokenPairs(t.mint).catch(() => []);
  const ds = dex.summarizePairs(t.mint, pairs);
  if (!t.listed && !(ds.marketCapUsd > 0)) throw fail(t.degraded ? 'upstream_busy' : 'unknown_token', t.degraded ? 'The token index is busy and DexScreener has no market cap for this mint. Try again in a moment.' : 'Neither Jupiter nor DexScreener indexes this mint, so there is no market data to report.');
  const mcap = t.mcapUsd ?? ds.marketCapUsd ?? null;
  if (!(mcap > 0)) throw fail('unpriced', 'Neither index has a market cap for this token.');
  const gap = spreadBps(t.mcapUsd, ds.marketCapUsd);
  const organicShare = t.volume24hUsd > 0 && t.organicVolume24hUsd != null ? t.organicVolume24hUsd / t.volume24hUsd : null;
  const metrics = [
    t.fdvUsd != null ? `FDV ${usd(t.fdvUsd)}` : null,
    `DEX liquidity ${usd(t.liquidityUsd ?? ds.liquidityUsd)}${ds.pools ? ` across ${ds.pools} pools on DexScreener` : ''}`,
    t.holders != null ? `${Math.round(t.holders).toLocaleString('en-US')} holders` : null,
    organicShare != null ? `organic share of 24h volume ${(organicShare * 100).toFixed(1)}%` : null,
    t.usdPrice != null ? `price ${usd(t.usdPrice)}` : null,
  ].filter(Boolean).join('; ');
  return {
    asset: t.symbol || input, token_mint: t.mint, chain: 'solana',
    market_cap_usd: round(mcap, 2), volume_24h_usd: round(t.volume24hUsd ?? ds.volume24hUsd, 2),
    organic_volume_24h_usd: round(t.organicVolume24hUsd, 2), fdv_usd: round(t.fdvUsd, 2), liquidity_usd: round(t.liquidityUsd ?? ds.liquidityUsd, 2),
    circulating_supply: t.circSupply ?? null, price_usd: t.usdPrice ?? ds.priceUsd ?? null, holders: t.holders ?? null,
    metrics, as_of: new Date().toISOString(),
    cross_check: { dexscreener_market_cap_usd: round(ds.marketCapUsd, 2), dexscreener_volume_24h_usd: round(ds.volume24hUsd, 2), market_cap_difference_bps: gap, dexscreener_pools: ds.pools },
    confidence: gap == null ? 0.85 : gap <= 200 ? 0.95 : gap <= 1000 ? 0.85 : 0.7,
    source: t.listed ? 'Jupiter token index (market cap = circulating supply x price), cross-checked with DexScreener' : 'DexScreener pool index only: the Jupiter token index did not answer', explorer: solscan('token', t.mint),
    summary: `${t.symbol} has a market cap of ${usd(mcap)} and traded ${usd(t.volume24hUsd ?? ds.volume24hUsd)} in 24 hours${organicShare != null ? `, ${(organicShare * 100).toFixed(0)}% of it organic` : ''}.`,
  };
}
