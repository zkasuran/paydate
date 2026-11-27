// Measured cost curve for selling one token into USDC: Jupiter quotes at several sizes, cost relative to a tiny sale.
import * as jup from './jupiter.js';
import { pool } from './http.js';

const GRID = [0.02, 0.1, 0.3, 1, 2.5, 6, 14];

const raw = (usd, price, decimals) => BigInt(Math.max(1, Math.floor((usd / price) * 10 ** decimals))).toString();

/** points: [{usd, cost}] (cost null when the size has no route). routes: pools the biggest quote went through. */
export async function ladder({ mint, decimals, price, anchorUsd, deps = jup, concurrency = 3 }) {
  const ref = Math.max(10, Math.min(100, anchorUsd * 0.02));
  const sizes = [ref, ...GRID.map((g) => anchorUsd * g).filter((s) => s > ref * 1.5)];
  const res = await pool(sizes.map((usd) => async () => ({ usd, q: await deps.quoteToUsdc(mint, raw(usd, price, decimals)) })), concurrency);
  if (res.some((r) => !r.ok)) { const e = new Error('quote service did not answer'); e.code = 'quotes_unavailable'; throw e; }
  const first = res[0].value;
  if (first.q.noRoute) return { points: sizes.map((usd) => ({ usd, cost: null })), routable: false };
  const refRate = first.q.outUsd / first.usd;
  return {
    routable: true,
    points: res.map(({ value: { usd, q } }) => ({ usd, cost: q.noRoute ? null : Math.max(0, 1 - q.outUsd / usd / refRate) })),
  };
}
