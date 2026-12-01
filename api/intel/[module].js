// Intelligence modules: /api/intel/stable, /staking, /infra and /rails. See lib/intel/index.js.
import { serve } from '../../lib/intel/index.js';
import { cached, clientIp, limited } from '../_guard.js';

export const config = { maxDuration: 30 };

export default function handler(req, res) {
  return serve(String(req.query?.module || ''), req, res, { cached, clientIp, limited });
}
