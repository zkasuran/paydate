// CRYPTO_PRICE_USD.
// The large coins (BTC, ETH, SOL, BNB, XRP and about thirty more) are priced from public exchange spot tickers and one aggregator, read at the same time:
// the answer is their median, a feed more than 2% away from it is dropped and named, and one reachable source is enough to answer (with less confidence).
// Any other token is a Solana token: Jupiter's price checked against DexScreener's liquidity-weighted pool price, refused when the two disagree by more than 5%.
// If no exchange answers for a large coin, the Solana route prices it through its verified bridged token and the answer names the token used.
import { resolveToken } from '../tokens.js';
import * as jup from '../jupiter.js';
import * as dex from '../dexscreener.js';
import * as cexModule from '../cex.js';
import { fail, spreadBps, usd, solscan } from './common.js';

export const intent = 'CRYPTO_PRICE_USD';
export const MAX_SPREAD_BPS = 500;

/** A price with cents where they matter: $59,270.21, $1,658.67, $70.94, $0.9282, $0.0000091. */
export function money(x) {
  if (!(x > 0)) return 'n/a';
  if (x >= 1000) return `$${x.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  if (x >= 1) return `$${x.toFixed(2)}`;
  return `$${Number(x.toPrecision(4))}`;
}

const lastGood = new Map();
const STALE_MS = 120_000;

function majorAnswer(sym, c, cex, asOf) {
  const price = Number(c.price.toPrecision(8));
  const name = cex.COINS[sym].name;
  const list = c.kept.map((q) => `${q.label} ${money(q.price)}`);
  const agree = c.kept.length > 1 ? `; they agree within ${(c.spreadBps / 100).toFixed(2)}%` : '; only one source answered';
  const out = c.dropped.length ? ` ${c.dropped.map((q) => q.label).join(' and ')} ${c.dropped.length === 1 ? 'was' : 'were'} left out for being more than 2% from the median.` : '';
  const confidence = c.kept.length >= 4 && c.spreadBps <= 100 ? 0.98 : c.kept.length >= 3 && c.spreadBps <= 150 ? 0.95 : c.kept.length >= 2 ? 0.9 : 0.75;
  const text = `${name} (${sym}) is trading at about ${money(price)}, the median of ${c.kept.length} public spot price${c.kept.length === 1 ? '' : 's'} (${list.join(', ')})${agree}.${out} Read ${asOf}.`;
  return {
    symbol: sym, name, token_mint: null, chain: null, price_usd: price,
    sources: Object.fromEntries(c.kept.map((q) => [`${q.source}_usd`, q.price])), source_count: c.kept.length, dropped_sources: c.dropped.map((q) => q.source), spread_bps: c.spreadBps,
    priced_through: null, as_of: asOf, confidence,
    source: `Median of public spot prices (${c.kept.map((q) => q.label).join(', ')})`,
    answer: text, summary: text,
  };
}

export async function answer(q, deps = { resolveToken, jup, dex, cex: cexModule }) {
  const input = String(q.symbol ?? q.asset ?? q.token ?? q.query ?? q.question ?? '').trim();
  if (!input) throw fail('bad_input', 'Send a token symbol such as SOL or a Solana mint address.');
  const cex = deps.cex || cexModule;
  const major = cex.majorOf(input);
  if (major) {
    const list = await cex.quotes(major).catch(() => []);
    const c = cex.consensus(list);
    if (c) {
      const out = majorAnswer(major, c, cex, new Date().toISOString());
      lastGood.set(major, { at: Date.now(), out });
      return out;
    }
    const old = lastGood.get(major);
    if (old && Date.now() - old.at < STALE_MS) return { ...old.out, confidence: Math.min(old.out.confidence, 0.7), stale_seconds: Math.round((Date.now() - old.at) / 1000) };
    // No exchange answered. The Solana route below can still price it through a bridged token.
  }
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
  const text = `${t.via ? `${input.toUpperCase()} (through ${t.via})` : t.symbol} is ${money(price)} on Solana markets${gap != null ? `; Jupiter and DexScreener agree within ${(gap / 100).toFixed(2)}%` : '; only one source had a price'}.`;
  return {
    symbol: t.symbol, token_mint: t.mint, chain: 'solana', price_usd: price,
    sources: { jupiter_usd: a, dexscreener_usd: b, dexscreener_pools: ds.pools }, spread_bps: gap,
    priced_through: t.via || null, as_of: new Date().toISOString(), confidence,
    source: 'Jupiter price API, cross-checked with DexScreener pool prices', explorer: solscan('token', t.mint),
    answer: text, summary: text,
  };
}
