// Telegraph miner: LIQUIDITY_DEPTH_VERIFY_GENERAL for Solana pools. Reads the pool's vaults from chain and prices both sides
// with Jupiter. The logic lives in lib/miners/liquidity.js; this file keeps the registered path.
import { serve } from '../../lib/miners/index.js';
import { cached, clientIp, limited } from '../_guard.js';

export const config = { maxDuration: 30 };

export default function handler(req, res) {
  return serve('liquidity', req, res, { cached, clientIp, limited });
}
