// Telegraph miner: LIQUIDITY_DEPTH_VERIFY_GENERAL for Solana pools. Reads the pool's vaults from chain and prices both sides with Jupiter.
// Covers Orca Whirlpool, Raydium CLMM, Meteora DLMM and Manifest. Says so plainly for anything else instead of guessing.
import { measurePool } from '../../lib/measure.js';
import { resolvePool } from '../../lib/resolve.js';
import { PROGRAMS } from '../../lib/pools.js';
import { cached, clientIp, limited } from '../_guard.js';

export const config = { maxDuration: 30 };
const SUPPORTED = Object.values(PROGRAMS).map((p) => p.venue);

// A refusal is an honest answer, not a failure: send it as HTTP 200 with verified:false so the node scores it 0 instead of treating the miner as unresponsive.
// The original status stays in the body and in x-original-status. Rate limits (429) stay real errors.
function refuse(res, status, body) {
  res.setHeader('x-original-status', String(status));
  return res.status(200).json({ ...body, status: 'unverified', verified: false, confidence: 0, http_status_original: status });
}

export default async function handler(req, res) {
  res.setHeader('cache-control', 'no-store');
  res.setHeader('x-content-type-options', 'nosniff');
  const q = req.method === 'POST' ? (req.body || {}) : req.query;
  const chain = String(q.chain || 'solana').toLowerCase();
  if (chain !== 'solana') return refuse(res, 422, { error: 'unsupported_chain', message: 'This miner answers for Solana pools only.', supported_chains: ['solana'] });
  if (limited(clientIp(req), 60)) return res.status(429).json({ error: 'rate_limited', message: 'Slow down.' });
  let target;
  try { target = await resolvePool(q.pool || q.question || q.query); }
  catch (e) {
    const status = { bad_input: 400, unknown_token: 404, no_route: 404, upstream_error: 503 }[e.code] ?? 503;
    return refuse(res, status, { error: e.code || 'upstream_error', message: e.message });
  }
  try {
    let m = null;
    let unsupported = 0;
    let lastErr = null;
    for (const c of target.candidates.slice(0, 4)) {
      try { m = await cached(`m|${c.pool}`, 10_000, () => measurePool(c.pool)); target.pool = c.pool; break; }
      catch (e) { lastErr = e; if (e.code === 'unsupported_venue') { unsupported++; continue; } throw e; }
    }
    if (!m) throw lastErr;
    return res.status(200).json({
      liquidity_usd: Math.round(m.liquidity_usd * 100) / 100,
      pool: m.pool, pool_resolved_by: unsupported ? `${target.how}, skipping ${unsupported} pool(s) this miner cannot read` : target.how, chain: 'solana', venue: m.venue,
      token_a: { mint: m.sides[0].mint, amount: m.sides[0].amount, usd: Math.round(m.sides[0].usd * 100) / 100 },
      token_b: { mint: m.sides[1].mint, amount: m.sides[1].amount, usd: Math.round(m.sides[1].usd * 100) / 100 },
      balance_skew: Math.round(m.balance_skew * 1000) / 1000,
      slot: m.slot, as_of: m.as_of, confidence: 0.97,
      source: 'Solana RPC vault balances, priced by Jupiter',
      summary: `${m.venue} pool ${m.pool.slice(0, 6)}… holds about $${Math.round(m.liquidity_usd).toLocaleString('en-US')} across both sides.`,
    });
  } catch (e) {
    if (e.code === 'unsupported_venue') return refuse(res, 422, { error: 'unsupported_venue', message: `That account is not a pool this miner can read. Supported: ${SUPPORTED.join(', ')}.`, supported_venues: SUPPORTED });
    if (e.code === 'not_found') return refuse(res, 404, { error: 'pool_not_found', message: 'No account with that address on Solana.' });
    if (e.code === 'unpriced') return refuse(res, 422, { error: 'unpriced_token', message: 'A token in this pool has no price, so a dollar figure would be a guess.' });
    return refuse(res, 502, { error: 'upstream_error', message: 'Could not read the pool right now.' });
  }
}
