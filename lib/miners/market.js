// FINANCIAL_DATA_GENERAL. A coin or token that CoinGecko lists (BTC, ETH, DOGE, USDT, USDS, JUP and thousands more) is answered with its market cap,
// 24-hour volume, price and rank from CoinGecko, cross-read on CoinPaprika when that answers too. A Solana mint address, or a Solana token the public
// indexes do not list, is read from Jupiter's token index and cross-checked against DexScreener's pool index. Organic volume (Jupiter's estimate of volume
// not from bots) is reported beside it, because raw Solana volume is inflated by arbitrage and that matters to anyone sizing a sale against it.
import { resolveToken } from '../tokens.js';
import * as dex from '../dexscreener.js';
import * as coinsModule from '../coins.js';
import { ADDRESS } from '../solana.js';
import { fail, round, spreadBps, usd, solscan } from './common.js';

export const intent = 'FINANCIAL_DATA_GENERAL';

const dollars = (x) => (x == null ? 'n/a' : usd(x).replace(/^\$(\d+\.\d\d)B$/, '$$$1 billion').replace(/^\$(\d+\.\d\d)M$/, '$$$1 million'));
const price = (x) => (x == null ? 'n/a' : x >= 1000 ? `$${x.toLocaleString('en-US', { maximumFractionDigits: 2 })}` : x >= 1 ? `$${x.toFixed(2)}` : x >= 0.1 ? `$${x.toFixed(4)}` : `$${Number(x.toPrecision(4))}`);
const signed = (x) => (x == null ? null : `${x > 0 ? '+' : ''}${x.toFixed(2)}%`);

function coinAnswer(m, input) {
  const { coin, sources } = m;
  const [first, second] = sources;
  const mcap = first.marketCap ?? second?.marketCap ?? null;
  const vol = first.volume24h ?? second?.volume24h ?? null;
  const px = first.price ?? second?.price ?? null;
  const gap = first.marketCap > 0 && second?.marketCap > 0 ? spreadBps(first.marketCap, second.marketCap) : null;
  const asOf = new Date().toISOString();
  const bits = [first.rank != null ? `rank ${first.rank}` : null, px != null ? `price ${price(px)}` : null, first.change24h != null ? `${signed(first.change24h)} over 24 hours` : null].filter(Boolean);
  const both = second && second.marketCap > 0 && first.marketCap > 0
    ? ` ${second.label} reports a market cap of ${dollars(second.marketCap)}${gap != null && gap > 100 ? `, ${(gap / 100).toFixed(0)}% ${second.marketCap > first.marketCap ? 'higher' : 'lower'}, because the indexes count circulating supply differently` : ', in line with that'}.` : '';
  const text = `${coin.name} (${coin.symbol}) has a market cap of ${mcap > 0 ? `about ${dollars(mcap)}` : 'no figure in the index'} and traded ${vol != null ? `about ${dollars(vol)}` : 'an unknown amount'} in the last 24 hours, according to ${first.label}${bits.length ? ` (${bits.join(', ')})` : ''}.${both} Read ${asOf}.`;
  return {
    asset: `${coin.name} (${coin.symbol})`, symbol: coin.symbol, name: coin.name, coin_id: coin.geckoId, chain: null, market_cap_usd: round(mcap, 2), volume_24h_usd: round(vol, 2), price_usd: px,
    change_24h_pct: round(first.change24h, 2), rank: first.rank ?? null, fdv_usd: round(first.fdv, 2), circulating_supply: first.circulating ?? null,
    metrics: [first.rank != null ? `rank ${first.rank}` : null, px != null ? `price ${price(px)}` : null, first.fdv != null ? `FDV ${dollars(first.fdv)}` : null, first.change24h != null ? `24h change ${signed(first.change24h)}` : null].filter(Boolean).join('; '),
    as_of: asOf, sources: sources.map((s) => ({ source: s.source, market_cap_usd: round(s.marketCap, 2), volume_24h_usd: round(s.volume24h, 2), price_usd: s.price })),
    cross_check: second ? { market_cap_difference_bps: gap } : null, confidence: (m.stale_seconds ? 0.7 : gap != null && gap <= 1500 ? 0.92 : sources.length > 1 ? 0.85 : 0.8),
    source: `${sources.map((s) => s.label).join(' and ')} market data${m.stale_seconds ? ` (repeated from ${m.stale_seconds} seconds ago: the indexes did not answer)` : ''}`, ...(m.stale_seconds ? { stale_seconds: m.stale_seconds } : {}),
    answer: text, summary: text,
  };
}

export async function answer(q, deps = { resolveToken, dex, coins: coinsModule }) {
  const input = String(q.asset ?? q.token ?? q.symbol ?? q.query ?? q.question ?? '').trim();
  if (!input) throw fail('bad_input', 'Send a coin or token such as BTC, DOGE or JUP, or a Solana mint address.');
  if (deps.coins && !ADDRESS.test(input.replace(/^\$/, ''))) {
    // A coin the indexes know is answered from them. When they are busy it is not guessed from a Solana token that happens to share the symbol
    // (USDS on Solana is a small copy of an Ethereum stablecoin): the caller is told to try again. Only a name the indexes do not know goes on to Solana.
    let found;
    try { found = await deps.coins.find(input); } catch { throw fail('upstream_busy', 'The public market indexes are busy. Try again in a moment.'); }
    if (found) {
      let m;
      try { m = await deps.coins.market(found); } catch { throw fail('upstream_busy', `The public market indexes did not answer for ${found.name} just now. Try again in a moment.`); }
      return coinAnswer(m, input);
    }
  }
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
    answer: `${t.symbol} has a market cap of ${usd(mcap)} and traded ${usd(t.volume24hUsd ?? ds.volume24hUsd)} in 24 hours${organicShare != null ? `, ${(organicShare * 100).toFixed(0)}% of it organic` : ''}.`,
    summary: `${t.symbol} has a market cap of ${usd(mcap)} and traded ${usd(t.volume24hUsd ?? ds.volume24hUsd)} in 24 hours${organicShare != null ? `, ${(organicShare * 100).toFixed(0)}% of it organic` : ''}.`,
  };
}
