// CRYPTO_PRICE_USD from Solana markets: Jupiter's price for the token, checked against DexScreener's liquidity-weighted
// pool price. When the two disagree by more than 5% the miner refuses rather than pick one.
// Majors that live on other chains (BTC, ETH, XRP...) are priced through their verified bridged token, and the answer
// names the token used.
import { resolveToken } from '../tokens.js';
import * as jup from '../jupiter.js';
import * as dex from '../dexscreener.js';
import { fail, spreadBps, usd, solscan } from './common.js';

export const intent = 'CRYPTO_PRICE_USD';
export const MAX_SPREAD_BPS = 500;

export async function answer(q, deps = { resolveToken, jup, dex }) {
  const input = String(q.symbol ?? q.asset ?? q.token ?? '').trim();
  if (!input) throw fail('bad_input', 'Send a token symbol such as SOL, or a Solana mint address.');
  const t = await deps.resolveToken(input, { requireVerified: true, allowAlias: true });
  const [px, pairs] = await Promise.all([
    deps.jup.prices([t.mint]).then((m) => m.get(t.mint) || null).catch(() => null),
    deps.dex.tokenPairs(t.mint).catch(() => []),
  ]);
  const ds = dex.summarizePairs(t.mint, pairs);
  const a = px?.usd ?? null;
  const b = ds.priceUsd ?? null;
  if (!(a > 0) && !(b > 0)) throw fail('unpriced', 'No Solana market prices this token right now.');
  const gap = spreadBps(a, b);
  if (gap != null && gap > MAX_SPREAD_BPS) throw fail('sources_disagree', `Jupiter (${usd(a)}) and DexScreener (${usd(b)}) differ by ${(gap / 100).toFixed(1)}%, so a single price would be a guess.`, { prices: { jupiter: a, dexscreener: b } });
  const price = a > 0 ? a : b;
  const confidence = gap == null ? 0.8 : gap <= 50 ? 0.97 : gap <= 200 ? 0.9 : 0.75;
  return {
    symbol: t.symbol, token_mint: t.mint, chain: 'solana', price_usd: price,
    sources: { jupiter_usd: a, dexscreener_usd: b, dexscreener_pools: ds.pools }, spread_bps: gap,
    priced_through: t.via || null, as_of: new Date().toISOString(), confidence,
    source: 'Jupiter price API, cross-checked with DexScreener pool prices', explorer: solscan('token', t.mint),
    summary: `${t.via ? `${input.toUpperCase()} (through ${t.via})` : t.symbol} is ${usd(price)} on Solana markets${gap != null ? `; the two sources agree within ${(gap / 100).toFixed(2)}%` : '; only one source had a price'}.`,
  };
}
