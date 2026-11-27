// Which pools a sale actually goes through, from Jupiter's route plan.
import { getJson } from './http.js';
import { USDC } from './jupiter.js';

const BASE = process.env.JUPITER_BASE || 'https://lite-api.jup.ag';

/** The pools of the route for selling `rawAmount` of `mint` into USDC, biggest share first. */
export async function routePools(mint, rawAmount) {
  const q = await getJson(`${BASE}/swap/v1/quote?inputMint=${mint}&outputMint=${USDC}&amount=${rawAmount}&slippageBps=50`, { timeoutMs: 9000, retries: 3 });
  const pools = new Map();
  for (const leg of q.routePlan || []) {
    const s = leg.swapInfo;
    const share = (leg.percent ?? 100) / 100;
    const prev = pools.get(s.ammKey) || { pool: s.ammKey, venue: s.label, share: 0 };
    prev.share += share;
    pools.set(s.ammKey, prev);
  }
  return [...pools.values()].sort((a, b) => b.share - a.share);
}
