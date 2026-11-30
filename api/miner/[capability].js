// Telegraph miners for Solana treasury questions: /api/miner/balance, /tx, /supply, /market, /token-liquidity, /price.
// One function serves them all (see lib/miners/index.js), so the deployment stays well under the function limit.
import { serve } from '../../lib/miners/index.js';
import { cached, clientIp, limited } from '../_guard.js';

export const config = { maxDuration: 30 };

export default function handler(req, res) {
  return serve(String(req.query?.capability || ''), req, res, { cached, clientIp, limited });
}
