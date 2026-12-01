// Draft a payday payout for Squads: POST {vault, recipients: [{wallet, amount, name?}], memo?}. Never signs, never sends.
import { buildPayout } from '../lib/payout.js';
import { clientIp, limited } from './_guard.js';

export const config = { maxDuration: 60 };

const STATUS = { bad_input: 400, bad_recipient: 422, insufficient_usdc: 422, insufficient_sol: 422, no_usdc_account: 422 };

export default async function handler(req, res) {
  res.setHeader('cache-control', 'no-store');
  res.setHeader('x-content-type-options', 'nosniff');
  if (req.method !== 'POST') return res.status(405).json({ error: 'method_not_allowed', message: 'POST a JSON body: {vault, recipients: [{wallet, amount}]}.' });
  if (limited(clientIp(req), 10)) return res.status(429).json({ error: 'rate_limited', message: 'Too many payout drafts in a minute.' });
  let body = req.body;
  if (typeof body === 'string') { try { body = JSON.parse(body); } catch { body = null; } }
  if (!body || typeof body !== 'object') return res.status(400).json({ error: 'bad_input', message: 'Send a JSON body.' });
  try {
    return res.status(200).json(await buildPayout({ vault: body.vault, recipients: body.recipients, memo: body.memo }));
  } catch (e) {
    const status = STATUS[e.code];
    if (!status) return res.status(502).json({ error: 'upstream_error', message: 'Could not read Solana right now. Try again in a minute.' });
    const out = { error: e.code, message: e.message };
    for (const k of ['problems', 'haveUsd', 'needUsd', 'haveSol', 'needSol']) if (e[k] != null) out[k] = e[k];
    return res.status(status).json(out);
  }
}
