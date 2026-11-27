import { loadTreasury, realDeps } from '../lib/treasury.js';
import { demoDeps } from '../lib/demo.js';
import { DEMO_VAULT } from '../web/js/demo.js';
import { makeBuyer, buyerConfigured } from '../lib/telegraph.js';
import { cached, clientIp, limited, validAddress, num } from './_guard.js';

export const config = { maxDuration: 60 };

// Paid depth purchases are on only when a buyer key is configured on the server. Each answer costs $0.01 of test USDC.
// A per-instance budget caps the spend. Cached answers (6 hours) are free.
let instanceSpent = 0;
const INSTANCE_BUDGET = Number(process.env.PAYDATE_BUDGET_USD || 0.5);

export default async function handler(req, res) {
  res.setHeader('cache-control', 'no-store');
  res.setHeader('x-content-type-options', 'nosniff');
  if (req.method !== 'GET') return res.status(405).json({ error: 'GET only' });
  const vault = String(req.query.vault || '');
  if (!validAddress(vault)) return res.status(400).json({ error: 'That does not look like a Solana address.' });
  const needUsd = num(req.query.need, 1000, 50_000_000, 100_000);
  if (limited(clientIp(req))) return res.status(429).json({ error: 'Too many checks in a minute. Wait a little and try again.' });
  const wantNet = req.query.network !== '0' && buyerConfigured() && instanceSpent < INSTANCE_BUDGET;
  try {
    const buyer = wantNet ? makeBuyer({ budgetUsd: Math.min(0.2, INSTANCE_BUDGET - instanceSpent) }) : null;
    const key = `${vault}|${Math.round(needUsd / 10_000)}|${wantNet}`;
    const out = await cached(key, 60_000, async () => { const t = await loadTreasury(vault, { needUsd, buyer }, vault === DEMO_VAULT ? demoDeps(realDeps) : realDeps); if (buyer) instanceSpent += buyer.spentUsd; return { ...t, sample: vault === DEMO_VAULT, network: { enabled: Boolean(buyer), buyer: buyer?.address ?? null, spentUsd: buyer?.spentUsd ?? 0 } }; });
    return res.status(200).json(out);
  } catch {
    return res.status(502).json({ error: 'Could not read this treasury right now. Try again in a minute.' });
  }
}
