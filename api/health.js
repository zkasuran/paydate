import { buyerConfigured } from '../lib/telegraph.js';
export default function handler(req, res) {
  res.setHeader('cache-control', 'no-store');
  res.status(200).json({ ok: true, service: 'paydate', at: new Date().toISOString(), network: buyerConfigured() ? 'buying' : 'chain only' });
}
