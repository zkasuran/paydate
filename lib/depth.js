// Depth intelligence for the pools a sale goes through.
// 1. Measure each pool from chain (independent, free). 2. When a buyer is configured, buy the same figure from a panel of
// vetted Telegraph miners and score each answer against the measurement. 3. Trust the lower of the two numbers.
import { measurePool } from './measure.js';
import { judge, trusted } from '../web/js/score.js';
import { INTENT, verifySignal } from './telegraph.js';

// Vetted by agent/benchmark.mjs on 2026-11-27: within 0.2% of the chain reading on all five test pools.
// The router's own pick (miner 501) returned $36,000,000 for every pool and is not on the panel.
export const DEFAULT_PANEL = (process.env.PAYDATE_PANEL || '880401,7420317').split(',').map((s) => s.trim()).filter(Boolean);

const cache = new Map();
const TTL_MS = 6 * 3600_000;

export async function depthFor(pool, { buyer = null, panel = DEFAULT_PANEL, deps = { measurePool, verifySignal }, now = Date.now } = {}) {
  const key = `${pool}|${buyer ? 'net' : 'chain'}`;
  const hit = cache.get(key);
  if (hit && now() - hit.at < TTL_MS) return { ...hit.value, cached: true };

  const out = { pool, measured: null, purchases: [], trustedUsd: null, source: 'none', notes: [] };
  try {
    const m = await deps.measurePool(pool);
    out.measured = { liquidityUsd: m.liquidity_usd, venue: m.venue, slot: m.slot, asOf: m.as_of, balanceSkew: m.balance_skew };
  } catch (e) {
    out.notes.push(e.code === 'unsupported_venue' ? 'This venue cannot be read from chain here, so only the network answer is available.' : `chain read failed: ${e.message}`);
  }
  if (buyer) {
    for (const minerId of panel) {
      const p = { minerId, ok: false };
      try {
        const r = await buyer.ask(INTENT, { pool, chain: 'solana' }, { minerId });
        p.ok = r.ok; p.status = r.status; p.ms = r.ms;
        p.costUsd = r.body?.cost_usd ?? null;
        p.minerName = r.body?.miner_name ?? null;
        p.answerUsd = Number(r.body?.result?.liquidity_usd);
        p.signalHash = r.body?.signal_hash ?? null;
        if (!r.ok) p.error = r.body?.reason || r.body?.error || `status ${r.status}`;
        if (r.ok && p.signalHash) p.signalVerified = (await deps.verifySignal(p.signalHash)).verified;
        if (r.ok && out.measured && p.answerUsd > 0) p.judgement = judge({ answerUsd: p.answerUsd, measuredUsd: out.measured.liquidityUsd });
      } catch (e) { p.error = e.code === 'budget' ? 'budget reached' : e.message; }
      out.purchases.push(p);
      if (p.error === 'budget reached') break;
    }
  }
  const good = out.purchases.filter((p) => p.ok && p.answerUsd > 0 && (!p.judgement || p.judgement.verdict !== 'disagrees'));
  const bought = good.length ? Math.min(...good.map((p) => p.answerUsd)) : null;
  const measured = out.measured?.liquidityUsd ?? null;
  if (bought && measured) { out.trustedUsd = trusted({ answerUsd: bought, measuredUsd: measured }); out.source = 'network + chain'; }
  else if (bought) { out.trustedUsd = bought; out.source = 'network only'; }
  else if (measured) { out.trustedUsd = measured; out.source = buyer ? 'chain (network answers rejected or missing)' : 'chain'; }
  const rejected = out.purchases.filter((p) => p.judgement?.verdict === 'disagrees');
  if (rejected.length) out.notes.push(`${rejected.length} purchased answer(s) disagreed with the chain reading and were not used.`);
  if (out.trustedUsd == null) {
    out.coverage = 'none';
    out.notes.push('No depth figure is available for this pool, from chain or from the network. The plan relies on the measured quote curve alone and does not cap participation.');
  } else out.coverage = out.source.startsWith('network + chain') ? 'cross-checked' : out.source.startsWith('network') ? 'network only' : 'chain only';
  if (out.trustedUsd != null) cache.set(key, { at: now(), value: out });
  return out;
}

export const _clearDepthCache = () => cache.clear();
