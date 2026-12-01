// A second opinion from Telegraph. Paydate's four checks read chains and public APIs directly. On request, one check buys the same fact
// from an independently ranked Telegraph miner (never one of Paydate's own), scores the answer against Paydate's reading with the intent's
// profile (web/js/score.js) and returns the miner, the price, the verdict and the node's receipt. Opt in per request, never automatic.
//
// Money: each purchase is $0.01 of Telegraph test USDC from the server's buyer wallet. A request buys at most two answers, a result is
// reused for ten minutes, one instance spends at most PAYDATE_SECOND_BUDGET_USD (default $0.30) and the escrow balance is the hard ceiling.
import { readFileSync } from 'node:fs';
import { makeBuyer, buyerConfigured, verifySignal, NODE } from '../telegraph.js';
import { crossCheck } from '../intel.js';

const ttlMs = 10 * 60_000;
const cache = new Map();
let spent = 0;
export const spentUsd = () => spent;
export const _reset = () => { cache.clear(); spent = 0; };
const budget = () => Number(process.env.PAYDATE_SECOND_BUDGET_USD || 0.3);

/** What each check can be checked against. Also how Paydate's own figure is read out of its answer. plan() returns null when the answer has nothing to check. */
export const INTENTS = {
  stable: {
    intent: 'CRYPTO_PRICE_USD', what: 'the price of the token',
    plan: (r) => (r.kind === 'asset' && r.price_usd != null ? { params: { symbol: r.symbol }, measured: r.price_usd } : null),
  },
  rails: {
    intent: 'GAS_PRICE_GENERAL', what: 'the gas price of the cheapest EVM chain',
    plan: (r) => {
      const row = (r.rails || []).find((x) => x.chain !== 'solana' && x.gas_price_gwei != null);
      return row ? { params: { chain: row.chain }, measured: row.gas_price_gwei } : null;
    },
  },
  staking: {
    intent: 'VALIDATOR_PERFORMANCE_VERIFY_GENERAL', what: 'the validator\'s effective balance',
    plan: (r) => (r.kind === 'ethereum-validator' && r.validator?.effective_balance != null ? { params: { validator_index: String(r.validator.validator_index) }, measured: r.validator.effective_balance } : null),
  },
  infra: {
    intent: 'SSL_VERIFICATION_CERT', what: 'whether the certificate is valid',
    plan: (r) => {
      if (r.kind !== 'url' || !r.tls) return null;
      let host = null;
      try { host = new URL(r.final_url || r.url).hostname; } catch { /* no host */ }
      return host ? { params: { host }, measured: !!r.tls.valid } : null;
    },
  },
};

let panelFile = null;
/** The independent miners to ask, best first: lib/intel/panels.json, built by scripts/build-panels.mjs. */
export function panelFor(intent) {
  try { panelFile ||= JSON.parse(readFileSync(new URL('./panels.json', import.meta.url), 'utf8')); } catch { return []; }
  return (panelFile.panels?.[intent] || []).map((m) => ({ ...m }));
}

/** From a board's rows, the best miners that do not belong to ours and are active. A slug in skip is left out. Pure, so it can be tested. */
export function pickPanel(rows, bySlug, ours, size = 3, skip = []) {
  const out = [];
  for (const r of rows || []) {
    const m = bySlug.get(r.miner_slug);
    if (skip.includes(r.miner_slug)) continue;
    if (!m || String(m.wallet_address || '').toLowerCase() === String(ours).toLowerCase() || m.activation_status !== 'active') continue;
    out.push({ id: String(m.id), slug: m.slug, rank: r.rank, score: r.score });
    if (out.length >= size) break;
  }
  return out;
}

const VERDICT = { agrees: 'agrees', loose: 'loose', disagrees: 'disagrees' };

/**
 * module: stable | rails | staking | infra. result: that module's own answer. Returns {status, ...}. Never throws.
 * status: agrees, loose, disagrees (a purchase was scored), no_answer, off, not_applicable, unavailable.
 * deps are for tests: buyer, panel, verifySignal, now.
 */
export async function secondOpinion(module, result, deps = {}) {
  const spec = INTENTS[module];
  if (!spec) return { status: 'not_applicable', reason: 'This check has no second opinion.' };
  const plan = spec.plan(result);
  if (!plan) return { status: 'not_applicable', intent: spec.intent, reason: 'There is nothing in this answer to check against Telegraph. Ask about one token, one validator or one URL.' };
  const buyerOk = deps.buyer || buyerConfigured();
  if (!buyerOk) return { status: 'off', intent: spec.intent, reason: 'This server has no Telegraph buyer configured.' };
  const key = `${spec.intent}|${JSON.stringify(plan.params)}`;
  const now = deps.now || Date.now;
  const hit = cache.get(key);
  if (hit && now() - hit.at < ttlMs) return { ...hit.value, cached: true };
  if (spent >= budget() - 1e-9) return { status: 'unavailable', intent: spec.intent, reason: 'The spending limit of this server is used up for now.' };

  const panel = deps.panel || panelFor(spec.intent);
  if (!panel.length) return { status: 'unavailable', intent: spec.intent, reason: 'No independent miner is on the panel for this intent.' };
  const buyer = deps.buyer || makeBuyer({ budgetUsd: 0.02 });
  const before = buyer.spentUsd ?? 0;
  let chosen = null;
  const tried = [];
  for (const miner of panel.slice(0, 2)) {
    const r = await crossCheck({ intent: spec.intent, params: plan.params, measured: plan.measured, buyer, panel: [miner.id], deps: { verifySignal: deps.verifySignal || verifySignal } }).catch(() => null);
    const p = r?.purchases?.[0];
    tried.push({ miner: miner.slug, id: miner.id, bought: !!p?.ok, answered: p?.answer != null, cost_usd: p?.ok ? (p.costUsd ?? 0.01) : 0, error: p?.error ?? null });
    if (p?.ok && p.answer != null) { chosen = { miner, p }; break; }
  }
  spent += Math.max(0, (buyer.spentUsd ?? 0) - before);
  let value;
  if (!chosen) {
    value = { status: 'no_answer', intent: spec.intent, params: plan.params, measured: plan.measured, tried, reason: 'The independent miners did not answer just now.' };
  } else {
    const { miner, p } = chosen;
    const verdict = VERDICT[p.judgement?.verdict] || 'unusable';
    value = {
      status: verdict === 'unusable' ? 'no_answer' : verdict, intent: spec.intent, checks: spec.what, params: plan.params,
      measured: plan.measured, answer: p.answer, score: p.judgement ? p.judgement.score / 10000 : null, detail: p.judgement?.reason ?? null,
      miner: { id: miner.id, slug: miner.slug, name: p.minerName ?? miner.slug, rank: miner.rank }, served_by: p.servedBy,
      cost_usd: p.costUsd ?? 0.01, signal_hash: p.signalHash ?? null, signal_verified: p.signalVerified ?? null,
      receipt_url: p.signalHash ? `${NODE}/engine/v1/signal/${p.signalHash}` : null, tried, as_of: new Date(now()).toISOString(),
    };
  }
  if (value.status !== 'no_answer') cache.set(key, { at: now(), value });
  if (cache.size > 100) cache.clear();
  return value;
}
