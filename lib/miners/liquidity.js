// LIQUIDITY_DEPTH_VERIFY_GENERAL for Solana pools. Reads the pool's vaults from chain and prices both sides with Jupiter.
// Takes a pool address, or a pair such as SOL/USDC that it resolves to the deepest readable pool on the Jupiter route.
// Says so plainly for a pool it cannot read instead of guessing.
import { measurePool } from '../measure.js';
import { resolvePool } from '../resolve.js';
import { PROGRAMS, OWNED_VAULT_PROGRAMS } from '../pools.js';
import { fail } from './common.js';

export const intent = 'LIQUIDITY_DEPTH_VERIFY_GENERAL';
export const SUPPORTED = [...Object.values(PROGRAMS).map((p) => p.venue), ...Object.values(OWNED_VAULT_PROGRAMS)];

const r2 = (x) => Math.round(x * 100) / 100;

export async function answer(q, deps = { measurePool, resolvePool, cached: (_k, _t, fn) => fn() }) {
  const chain = String(q.chain || 'solana').toLowerCase();
  if (chain !== 'solana') throw fail('unsupported_chain', 'This miner answers for Solana pools only.', { supported_chains: ['solana'] });
  const target = await deps.resolvePool(q.pool || q.question || q.query);
  let m = null;
  let unsupported = 0;
  let lastErr = null;
  for (const c of target.candidates.slice(0, 4)) {
    try { m = await deps.cached(`m|${c.pool}`, 10_000, () => deps.measurePool(c.pool)); target.pool = c.pool; break; }
    catch (e) { lastErr = e; if (e.code === 'unsupported_venue') { unsupported++; continue; } throw e; }
  }
  if (!m) {
    if (lastErr?.code === 'unsupported_venue') throw fail('unsupported_venue', `That account is not a pool this miner can read. Supported: ${SUPPORTED.join(', ')}, and other pools that hold their own funds.`, { supported_venues: SUPPORTED });
    throw lastErr;
  }
  return {
    liquidity_usd: r2(m.liquidity_usd),
    pool: m.pool, pool_resolved_by: unsupported ? `${target.how}, skipping ${unsupported} pool(s) this miner cannot read` : target.how, chain: 'solana', venue: m.venue,
    token_a: { mint: m.sides[0].mint, amount: m.sides[0].amount, usd: r2(m.sides[0].usd) },
    token_b: { mint: m.sides[1].mint, amount: m.sides[1].amount, usd: r2(m.sides[1].usd) },
    balance_skew: Math.round(m.balance_skew * 1000) / 1000,
    slot: m.slot, as_of: m.as_of, confidence: m.method === 'owned-vaults' ? 0.9 : 0.97,
    read_method: m.method === 'owned-vaults' ? 'token accounts owned by the pool and referenced in its data' : 'vault addresses at the program layout offsets',
    source: 'Solana RPC vault balances, priced by Jupiter',
    summary: `${m.venue} pool ${m.pool.slice(0, 6)}… holds about $${Math.round(m.liquidity_usd).toLocaleString('en-US')} across both sides.`,
  };
}
