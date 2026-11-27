// The Telegraph buyer. It pays for intelligence from the buyer's escrow balance and returns the answer with its receipt.
// The live node (checked 2026-11-27) offers three schemes: x402 exact on Base Sepolia, x402 exact on Solana, and escrow on
// Ethereum Sepolia. This client uses escrow: one deposit up front, then a signed authorization per call.
// The key comes from the environment only. It is never logged, returned or written to disk.
import { privateKeyToAccount } from 'viem/accounts';
import { randomBytes } from 'node:crypto';

export const NODE = process.env.TELEGRAPH_NODE || 'https://devnode.telegraphprotocol.com';
export const INTENT = 'LIQUIDITY_DEPTH_VERIFY_GENERAL';

/** Hard limits. A single call above maxPerCall is refused before signing. The run stops at the budget. */
export const LIMITS = { maxPerCallUsd: 0.05, budgetUsd: 0.25 };

export function buyerConfigured() {
  return /^0x[0-9a-fA-F]{64}$/.test(process.env.EVM_PRIVATE_KEY || '');
}

const askPath = (minerId) => (minerId ? `/engine/v1/ask/${encodeURIComponent(minerId)}` : '/engine/v1/ask');
const ask402 = async (fetchImpl, intent, params, minerId) => fetchImpl(`${NODE}${askPath(minerId)}`, {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ intent, params }),
});

/** Build the X-PAYMENT header for the escrow scheme from a 402 challenge. Pure apart from the clock and the nonce. */
export async function escrowPayment({ challenge, account, maxPerCallUsd = LIMITS.maxPerCallUsd, now = () => Math.floor(Date.now() / 1000), nonce = () => randomBytes(16).toString('hex') }) {
  const entry = (challenge?.accepts || []).find((a) => a.scheme === 'escrow');
  if (!entry) { const e = new Error('this node does not offer escrow payment'); e.code = 'no_escrow'; throw e; }
  const template = entry.extra?.message;
  const amountMatch = /Amount:\s*(\d+)\s*uUSDC/.exec(template || '');
  if (!template || !amountMatch) { const e = new Error('escrow challenge has no signable message'); e.code = 'bad_challenge'; throw e; }
  const value = amountMatch[1];
  if (Number(value) / 1e6 > maxPerCallUsd + 1e-9) { const e = new Error(`price ${Number(value) / 1e6} is above the per-call limit ${maxPerCallUsd}`); e.code = 'over_limit'; throw e; }
  const from = account.address.toLowerCase();
  const validAfter = String(now() - 5);
  const validBefore = String(now() + 100); // the node allows at most a 2 minute window
  const n = nonce();
  const message = template.replace('{from}', from).replace('{nonce}', n).replace('{validAfter}', validAfter).replace('{validBefore}', validBefore);
  const signature = await account.signMessage({ message });
  const envelope = { x402Version: 2, scheme: 'escrow', network: entry.network, payload: { signature, authorization: { from, to: entry.payTo, value, validAfter, validBefore, nonce: n } } };
  return { header: Buffer.from(JSON.stringify(envelope)).toString('base64'), valueUsd: Number(value) / 1e6, nonce: n };
}

export function makeBuyer({ maxPerCallUsd = LIMITS.maxPerCallUsd, budgetUsd = LIMITS.budgetUsd, fetchImpl = fetch } = {}) {
  if (!buyerConfigured()) { const e = new Error('no buyer key configured'); e.code = 'no_buyer'; throw e; }
  const account = privateKeyToAccount(process.env.EVM_PRIVATE_KEY);
  let spent = 0;
  return {
    address: account.address,
    get spentUsd() { return spent; },
    budgetUsd,
    /** Buy one answer. Throws {code:'budget'} before signing when the budget would be exceeded. */
    async ask(intent, params, { minerId } = {}) {
      if (spent + 0.01 > budgetUsd + 1e-9) { const e = new Error(`budget of $${budgetUsd} reached`); e.code = 'budget'; throw e; }
      const t0 = Date.now();
      const first = await ask402(fetchImpl, intent, params, minerId);
      if (first.status !== 402) {
        const body = await first.json().catch(() => ({}));
        return { ok: first.ok, status: first.status, ms: Date.now() - t0, intent, params, body, receipt: null, paid: false };
      }
      const challenge = await first.json();
      const pay = await escrowPayment({ challenge, account, maxPerCallUsd });
      const res = await fetchImpl(`${NODE}${askPath(minerId)}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-payment': pay.header }, body: JSON.stringify({ intent, params }) });
      const text = await res.text();
      let body; try { body = JSON.parse(text); } catch { body = { raw: text.slice(0, 400) }; }
      let receipt = null;
      const hdr = res.headers.get('x-payment-response') || res.headers.get('x-telegraph-receipt');
      if (hdr) { try { receipt = JSON.parse(Buffer.from(hdr, 'base64').toString()); } catch { receipt = { raw: hdr.slice(0, 300) }; } }
      if (res.ok) spent += Number.isFinite(Number(body?.cost_usd)) ? Number(body.cost_usd) : pay.valueUsd;
      return { ok: res.ok, status: res.status, ms: Date.now() - t0, intent, params, body, receipt, paid: res.ok, authorizedUsd: pay.valueUsd };
    },
  };
}

/** Free read: confirm that the node recorded the raw answer under the hash we were given. */
export async function verifySignal(hash, fetchImpl = fetch) {
  if (!/^0x[0-9a-fA-F]{64}$/.test(hash || '')) return { verified: false, reason: 'bad hash' };
  const res = await fetchImpl(`${NODE}/engine/v1/signal/${hash}`, { headers: { accept: 'application/json' } });
  if (!res.ok) return { verified: false, reason: `node answered ${res.status}` };
  const j = await res.json();
  return { verified: j?.verification?.verified === true, node: j?.verification ?? null };
}
