// Buy an answer for any intent from a panel of Telegraph miners and check each one against Paydate's own reading.
// The same rule as the depth check (lib/depth.js), generalised: measure first, buy, score every answer with the intent's
// profile (web/js/score.js), drop answers that disagree, then act on the figure the profile trusts.
import { PROFILES, judgeIntent, trustedFor } from '../web/js/score.js';
import { verifySignal } from './telegraph.js';

/** Panel for an intent: PAYDATE_PANEL_<INTENT> (comma-separated miner ids, "routed" for the router's pick). */
export function panelFor(intent, env = process.env) {
  const v = env[`PAYDATE_PANEL_${intent}`];
  return (v || 'routed').split(',').map((s) => s.trim()).filter(Boolean);
}

/** Which intents the app buys while reading a treasury: PAYDATE_BUY, comma-separated capability names. Depth by default. */
export function buying(env = process.env) {
  return new Set(String(env.PAYDATE_BUY ?? 'liquidity').split(',').map((s) => s.trim()).filter(Boolean));
}

/**
 * measured: the reference reading (a number, or {status, block_number} for a transaction lookup). null when Paydate
 * could not read it. Returns {intent, params, measured, purchases[], trusted, coverage, notes[]}.
 */
export async function crossCheck({ intent, params, measured, buyer = null, panel = panelFor(intent), deps = { verifySignal } }) {
  const profile = PROFILES[intent];
  if (!profile) throw new RangeError(`no scoring profile for ${intent}`);
  const out = { intent, params, measured: measured ?? null, purchases: [], trusted: null, coverage: 'none', notes: [] };
  if (buyer) {
    for (const minerId of panel) {
      const p = { minerId, ok: false };
      try {
        const r = await buyer.ask(intent, params, { minerId: minerId === 'routed' ? undefined : minerId });
        p.ok = r.ok; p.status = r.status; p.ms = r.ms;
        p.costUsd = r.body?.cost_usd ?? null;
        p.minerName = r.body?.miner_name ?? null;
        p.servedBy = r.body?.miner_id != null ? String(r.body.miner_id) : null;
        p.signalHash = r.body?.signal_hash ?? null;
        const result = r.body?.result || {};
        p.answer = profile.kind === 'tx' ? { status: result.status ?? null, block_number: result.block_number ?? null } : result[profile.field] ?? null;
        if (!r.ok) p.error = r.body?.reason || r.body?.error || `status ${r.status}`;
        if (r.ok && p.signalHash) p.signalVerified = (await deps.verifySignal(p.signalHash)).verified;
        if (r.ok && measured != null && p.answer != null) p.judgement = judgeIntent(intent, p.answer, measured);
      } catch (e) { p.error = e.code === 'budget' ? 'budget reached' : e.message; }
      out.purchases.push(p);
      if (p.error === 'budget reached') break;
    }
  }
  const good = out.purchases.filter((p) => p.ok && p.answer != null && (!p.judgement || !['disagrees', 'unusable'].includes(p.judgement.verdict)));
  const rejected = out.purchases.filter((p) => p.judgement && ['disagrees', 'unusable'].includes(p.judgement.verdict));
  if (rejected.length) out.notes.push(`${rejected.length} purchased answer(s) disagreed with the chain reading and were not used.`);
  out.trusted = profile.kind === 'tx' ? (measured ?? good[0]?.answer ?? null) : trustedFor(intent, measured ?? null, good.map((p) => p.answer));
  if (out.trusted == null) out.coverage = 'none';
  else if (measured != null && good.some((p) => p.judgement)) out.coverage = 'cross-checked';
  else if (measured != null) out.coverage = 'chain only';
  else out.coverage = 'network only';
  return out;
}
