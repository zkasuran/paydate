// Independent measurement of a pool's total liquidity (USD), read from chain and priced by Jupiter.
// This is the reference the evaluator scores network answers against, and the answer the Track 1 miner serves.
import { poolReserves } from './pools.js';
import * as jup from './jupiter.js';

const STABLE = new Set([
  'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', // USDC
  'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB', // USDT
]);

/** Total liquidity of one pool in USD: both vault balances priced at Jupiter's price. */
export async function measurePool(address, deps = { poolReserves, prices: jup.prices }) {
  const r = await deps.poolReserves(address);
  const want = [r.a.mint, r.b.mint].filter((m) => !STABLE.has(m));
  const px = want.length ? await deps.prices(want) : new Map();
  const price = (m) => (STABLE.has(m) ? 1 : px.get(m)?.usd);
  const pa = price(r.a.mint);
  const pb = price(r.b.mint);
  if (!(pa > 0) || !(pb > 0)) { const e = new Error('a token of this pool has no price'); e.code = 'unpriced'; throw e; }
  const usdA = r.a.amount * pa;
  const usdB = r.b.amount * pb;
  return {
    pool: address, venue: r.venue, chain: 'solana', slot: r.slot, program: r.program ?? null, method: r.method ?? 'layout',
    liquidity_usd: usdA + usdB,
    sides: [{ mint: r.a.mint, vault: r.a.vault ?? null, amount: r.a.amount, usd: usdA, price: pa }, { mint: r.b.mint, vault: r.b.vault ?? null, amount: r.b.amount, usd: usdB, price: pb }],
    balance_skew: Math.min(usdA, usdB) / Math.max(usdA, usdB),
    as_of: new Date().toISOString(),
  };
}
