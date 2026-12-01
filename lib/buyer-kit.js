// Spend controls for an agent that buys intelligence from the Telegraph network. It wraps the buyer in lib/telegraph.js with three rules:
// only intents on an allow list, a price check before anything is signed and a hard budget per run. Every purchase is appended to a
// receipts file, and a bought answer can be checked against the node's own record of it. Nothing here runs unless the caller opts in.
import { appendFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { LIMITS, NODE, makeBuyer, verifySignal, buyerConfigured } from './telegraph.js';
import { CAPABILITIES } from '../web/js/catalog.js';

export const ALLOWED_INTENTS = new Set(CAPABILITIES.map((c) => c.intent));

/** What the node asks for one answer, without paying. Reads the 402 challenge: nothing is signed and no money moves. */
export async function quote(intent, params, { fetchImpl = fetch, node = NODE } = {}) {
  if (!ALLOWED_INTENTS.has(intent)) throw Object.assign(new Error(`${intent} is not an intent this kit buys. Allowed: ${[...ALLOWED_INTENTS].join(', ')}.`), { code: 'intent_not_allowed' });
  const res = await fetchImpl(`${node}/engine/v1/ask`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ intent, params }) });
  if (res.status !== 402) {
    const body = await res.json().catch(() => ({}));
    return { priced: false, status: res.status, message: body?.message || body?.error || 'The node did not ask for payment.' };
  }
  const challenge = await res.json();
  const entry = (challenge?.accepts || []).find((a) => a.scheme === 'escrow');
  const m = /Amount:\s*(\d+)\s*uUSDC/.exec(entry?.extra?.message || '');
  if (!entry || !m) return { priced: false, status: 402, message: 'The node offers no payment scheme this kit can sign.' };
  return { priced: true, price_usd: Number(m[1]) / 1e6, network: entry.network, pay_to: entry.payTo, scheme: 'escrow' };
}

/**
 * A buying kit. policy: {maxPerCallUsd, budgetUsd}, never above the hard limits in lib/telegraph.js. receiptsPath: a JSONL file.
 * deps are for tests: buyer, quote, verify.
 */
export function makeKit({ policy = {}, receiptsPath = null, deps = {} } = {}) {
  const maxPerCallUsd = Math.min(policy.maxPerCallUsd ?? LIMITS.maxPerCallUsd, LIMITS.maxPerCallUsd);
  const budgetUsd = Math.min(policy.budgetUsd ?? LIMITS.budgetUsd, LIMITS.budgetUsd);
  const buyer = deps.buyer || (buyerConfigured() ? makeBuyer({ maxPerCallUsd, budgetUsd }) : null);
  const q = deps.quote || quote;
  const verify = deps.verify || verifySignal;
  const log = (entry) => {
    if (!receiptsPath) return;
    mkdirSync(dirname(receiptsPath), { recursive: true });
    appendFileSync(receiptsPath, `${JSON.stringify({ at: new Date().toISOString(), ...entry })}\n`);
  };
  return {
    limits: { maxPerCallUsd, budgetUsd },
    get spentUsd() { return buyer?.spentUsd ?? 0; },
    get ready() { return !!buyer; },
    quote: (intent, params) => q(intent, params),
    /** Buy one answer. Refuses before signing when the intent, the price or the budget is wrong. */
    async buy(intent, params, { minerId, confirmPrice } = {}) {
      if (!buyer) throw Object.assign(new Error('No buyer key is configured. Set EVM_PRIVATE_KEY in the environment of this process.'), { code: 'no_buyer' });
      const price = await q(intent, params);
      if (!price.priced) { log({ intent, params, outcome: 'not_priced', message: price.message }); throw Object.assign(new Error(price.message), { code: 'not_priced' }); }
      if (price.price_usd > maxPerCallUsd + 1e-9) { log({ intent, params, outcome: 'over_limit', price_usd: price.price_usd }); throw Object.assign(new Error(`The price ${price.price_usd} is above the per-call limit ${maxPerCallUsd}.`), { code: 'over_limit' }); }
      if (confirmPrice != null && Math.abs(confirmPrice - price.price_usd) > 1e-9) { log({ intent, params, outcome: 'price_changed', price_usd: price.price_usd }); throw Object.assign(new Error(`The price is now ${price.price_usd}, not the ${confirmPrice} you confirmed.`), { code: 'price_changed' }); }
      const r = await buyer.ask(intent, params, { minerId });
      const check = r.ok && r.body?.signal_hash ? await verify(r.body.signal_hash).catch(() => ({ verified: false, reason: 'node unreachable' })) : null;
      log({ intent, params, minerId: minerId ?? null, outcome: r.ok ? 'bought' : 'failed', status: r.status, price_usd: price.price_usd, spent_usd: buyer.spentUsd, signal_hash: r.body?.signal_hash ?? null, signal_verified: check?.verified ?? null });
      return { ok: r.ok, status: r.status, price_usd: price.price_usd, spent_usd: buyer.spentUsd, budget_usd: budgetUsd, answer: r.body, signal_verified: check?.verified ?? null };
    },
    verify,
  };
}
