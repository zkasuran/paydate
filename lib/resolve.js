// Turn what a caller typed into a pool address. An address passes through. "SOL/USDC" or "JitoSOL-SOL" is resolved to the pool that
// carries most of a small sale of the first token into the second, using Jupiter's own route plan.
import { getJson, HttpError } from './http.js';
import { ADDRESS } from './solana.js';

const BASE = process.env.JUPITER_BASE || 'https://lite-api.jup.ag';
const PAIR = /^\s*([A-Za-z0-9._$-]{1,16})\s*[\/\-:]\s*([A-Za-z0-9._$-]{1,16})\s*$/;
const memo = new Map();
const TTL = 3600_000;

async function token(symbolOrMint) {
  const key = symbolOrMint.toLowerCase();
  const hit = memo.get(key);
  if (hit && Date.now() - hit.at < TTL) return hit.value;
  const list = await getJson(`${BASE}/tokens/v2/search?query=${encodeURIComponent(symbolOrMint)}`, { timeoutMs: 9000, retries: 2 });
  const pick = ADDRESS.test(symbolOrMint)
    ? list.find((t) => t.id === symbolOrMint)
    : list.filter((t) => String(t.symbol).toLowerCase() === key).sort((a, b) => (b.liquidity ?? 0) - (a.liquidity ?? 0))[0];
  const value = pick ? { id: pick.id, decimals: pick.decimals, usdPrice: pick.usdPrice ?? null } : null;
  if (value) memo.set(key, { at: Date.now(), value });
  return value;
}

export async function resolvePool(input) {
  const text = String(input || '').trim();
  if (ADDRESS.test(text)) return { pool: text, candidates: [{ pool: text, venue: 'unknown' }], how: 'address' };
  const m = PAIR.exec(text);
  if (!m) throw Object.assign(new Error('Send a pool address or a pair such as SOL/USDC.'), { code: 'bad_input' });
  try {
    const a = await token(m[1]);
    const b = await token(m[2]);
    if (!a || !b) throw Object.assign(new Error(`Could not find the token ${!a ? m[1] : m[2]}.`), { code: 'unknown_token' });
    const price = a.usdPrice ?? (await getJson(`${BASE}/price/v3?ids=${a.id}`, { timeoutMs: 9000 }))[a.id]?.usdPrice;
    if (!price) throw Object.assign(new Error('No price for the first token.'), { code: 'unknown_token' });
    const amount = BigInt(Math.max(1, Math.floor((250000 / price) * 10 ** a.decimals))).toString();
    let q;
    try { q = await getJson(`${BASE}/swap/v1/quote?inputMint=${a.id}&outputMint=${b.id}&amount=${amount}&slippageBps=100`, { timeoutMs: 9000, retries: 2 }); }
    catch (e) { if (e instanceof HttpError && e.status < 500 && e.status !== 429) throw Object.assign(new Error('No route between these two tokens.'), { code: 'no_route' }); throw e; }
    const legs = q?.routePlan || [];
    if (!legs.length) throw Object.assign(new Error('No route between these two tokens.'), { code: 'no_route' });
    const ranked = legs.slice().sort((x, y) => (y.percent ?? 0) - (x.percent ?? 0)).map((l) => ({ pool: l.swapInfo.ammKey, venue: l.swapInfo.label }));
    const seen = new Set();
    const candidates = ranked.filter((c) => !seen.has(c.pool) && seen.add(c.pool));
    return { pool: candidates[0].pool, candidates, how: `largest readable pool on the ${m[1]} to ${m[2]} route` };
  } catch (e) {
    if (e.code) throw e;
    throw Object.assign(new Error('The price service is busy. Try again in a moment.'), { code: 'upstream_error' });
  }
}
