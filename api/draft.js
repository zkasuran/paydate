import { draftSwap } from '../lib/draft.js';
import { clientIp, limited, validAddress, num } from './_guard.js';

export const config = { maxDuration: 30 };

export default async function handler(req, res) {
  res.setHeader('cache-control', 'no-store');
  res.setHeader('x-content-type-options', 'nosniff');
  if (req.method !== 'GET') return res.status(405).json({ error: 'GET only' });
  const { vault, mint } = req.query;
  const rawAmount = String(req.query.amount || '');
  if (!validAddress(vault) || !validAddress(mint) || !/^[1-9][0-9]{0,19}$/.test(rawAmount)) return res.status(400).json({ error: 'Send vault, mint and a whole-number amount in the token\'s smallest unit.' });
  if (limited(clientIp(req), 20)) return res.status(429).json({ error: 'Too many drafts in a minute.' });
  try {
    return res.status(200).json(await draftSwap({ vault, mint, rawAmount, slippageBps: num(req.query.slippage, 5, 300, 50) }));
  } catch (e) {
    const known = { no_route: 'No route for this size right now.', bad_payer: 'The builder returned a transaction that is not paid by your vault. Nothing was produced.' };
    return res.status(502).json({ error: known[e.code] || 'Could not build the swap right now. Try again in a minute.' });
  }
}
