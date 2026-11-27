import { getJson, HttpError } from './http.js';

const BASE = process.env.JUPITER_BASE || 'https://lite-api.jup.ag';
export const USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';

export async function prices(mints) {
  const out = new Map();
  for (let i = 0; i < mints.length; i += 50) {
    const batch = mints.slice(i, i + 50);
    const res = await getJson(`${BASE}/price/v3?ids=${batch.join(',')}`, { timeoutMs: 9000 });
    for (const m of batch) if (res[m]?.usdPrice > 0) out.set(m, { usd: res[m].usdPrice, liquidity: res[m].liquidity ?? null });
  }
  return out;
}

export async function metadata(mints) {
  const out = new Map();
  for (let i = 0; i < mints.length; i += 50) {
    const batch = mints.slice(i, i + 50);
    const res = await getJson(`${BASE}/tokens/v2/search?query=${batch.join(',')}`, { timeoutMs: 9000 });
    for (const t of res) if (batch.includes(t.id)) out.set(t.id, { symbol: t.symbol, name: t.name, decimals: t.decimals });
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
