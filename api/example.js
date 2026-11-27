// Landing-page example: what $50,000 of a deep token and of a thin token costs to sell in one day against five days.
import * as jup from '../lib/jupiter.js';
import { ladder } from '../lib/ladder.js';
import { totalCost } from '../web/js/planner.js';
import { makeCurve } from '../web/js/model.js';
import { cached, clientIp, limited } from './_guard.js';

export const config = { maxDuration: 60 };
const TOKENS = [
  { symbol: 'JitoSOL', mint: 'J1toso1uCk3RLmjorhTtrVwY9HJ7X8V9yYac6Y7kGCPn', decimals: 9 },
  { symbol: 'JUP', mint: 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN', decimals: 6 },
  { symbol: 'BONK', mint: 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263', decimals: 5 },
];
const NEED = 50_000;
const DAYS = 5;

async function compute() {
  const prices = await jup.prices(TOKENS.map((t) => t.mint));
  const rows = [];
  for (const t of TOKENS) {
    const px = prices.get(t.mint)?.usd;
    if (!px) continue;
    const l = await ladder({ mint: t.mint, decimals: t.decimals, price: px, anchorUsd: NEED });
    if (!l.routable) continue;
    const curve = makeCurve(l.points);
    const lump = totalCost(curve, NEED);
    const spread = DAYS * totalCost(curve, NEED / DAYS);
    if (Number.isFinite(lump) && Number.isFinite(spread)) rows.push({ symbol: t.symbol, lumpCostUsd: lump, planCostUsd: spread });
    await new Promise((r) => setTimeout(r, 800));
  }
  return { needUsd: NEED, days: DAYS, rows, asOf: new Date().toISOString() };
}

export default async function handler(req, res) {
  res.setHeader('cache-control', 'public, max-age=300');
  if (limited(clientIp(req), 20)) return res.status(429).json({ error: 'Too many requests.' });
  try { return res.status(200).json(await cached('example', 600_000, compute)); }
  catch { return res.status(502).json({ error: 'Quotes are unavailable right now.' }); }
}
