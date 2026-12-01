// The four intelligence modules next to the miners: what a treasury checks around a payroll that is not a Telegraph intent.
// One HTTP front (api/intel/[module].js) serves them. Unlike a miner, a failure here is an ordinary HTTP error: nobody scores these.
import * as stable from './stable.js';
import * as staking from './staking.js';
import * as infra from './infra.js';
import * as rails from './rails.js';
import { failureBody, readQuery } from '../miners/index.js';
import { secondOpinion, INTENTS as SECOND } from './second-opinion.js';

export const INTEL = {
  stable: {
    name: 'stable', path: '/stablecoins', title: 'Stablecoin watch', run: stable.answer, ttlMs: 30_000, rate: 60,
    blurb: 'Price against the peg, supply, where it sits and what the contract says, for the dollar tokens a treasury pays in.',
    use: 'Check the token you are about to pay a team in.', second: true,
    params: [{ name: 'asset', hint: 'USDC, USDT, DAI, PYUSD, USDe. Empty for the board of the largest.' }, { name: 'limit', hint: 'Board rows, 1 to 50' }],
    demos: [['The 15 largest', {}], ['USDC', { asset: 'USDC' }], ['PYUSD', { asset: 'PYUSD' }], ['USDe', { asset: 'USDe' }]],
  },
  staking: {
    name: 'staking', path: '/staking', title: 'Staking desk', run: staking.answer, ttlMs: 60_000, rate: 60,
    blurb: 'Solana validators ranked for a delegation, liquid staking rates and any Ethereum validator.',
    use: 'Choose where to stake treasury SOL and check a provider\'s Ethereum validator.', second: true,
    params: [{ name: 'kind', hint: 'solana, pools or ethereum' }, { name: 'validator', hint: 'Solana: name, vote or identity. Ethereum: index' }, { name: 'max_commission', hint: 'Solana, percent, default 10' }, { name: 'max_skip_rate', hint: 'Solana, percent, default 5' }, { name: 'max_stake_share', hint: 'Solana, percent of all stake, default 1.5' }, { name: 'jito', hint: 'true for Jito MEV validators only' }, { name: 'limit', hint: 'Rows, 1 to 50' }],
    demos: [['Top Solana validators', { kind: 'solana' }], ['Jito validators under 5% commission', { kind: 'solana', jito: 'true', max_commission: '5' }], ['Liquid staking rates', { kind: 'pools' }], ['Ethereum validator 400000', { kind: 'ethereum', validator: '400000' }]],
  },
  infra: {
    name: 'infra', path: '/infra', title: 'Endpoint and node health', run: infra.answer, ttlMs: 5_000, rate: 20,
    blurb: 'Is a URL up, how fast and when does its certificate expire. Which public RPC nodes are healthy right now.',
    use: 'Check the endpoints and nodes a payout depends on before it runs.', second: true,
    params: [{ name: 'url', hint: 'https://example.com' }, { name: 'rpc', hint: 'ethereum, base, arbitrum, optimism, polygon, avalanche, bsc or solana' }],
    demos: [['example.com', { url: 'https://example.com' }], ['Ethereum nodes', { rpc: 'ethereum' }], ['Base nodes', { rpc: 'base' }], ['Solana nodes', { rpc: 'solana' }]],
  },
  rails: {
    name: 'rails', path: '/rails', title: 'Payment rails', run: rails.answer, ttlMs: 10_000, rate: 60,
    blurb: 'What it costs right now to pay a team in USDC on each chain, cheapest first.',
    use: 'Pick the chain to pay contributors on before payday.', second: true,
    params: [{ name: 'amount', hint: 'Payment size in dollars' }, { name: 'recipients', hint: 'How many people are paid' }, { name: 'chains', hint: 'Comma list, default all eight' }],
    demos: [['20 people, $5,000 each', { amount: '5000', recipients: '20' }], ['A single $250 payout', { amount: '250', recipients: '1' }], ['Ethereum against Base', { chains: 'ethereum,base', amount: '1000', recipients: '40' }]],
  },
};

const DEADLINE_MS = 25_000;
const within = (promise, ms) => { let t; return Promise.race([promise, new Promise((_, rej) => { t = setTimeout(() => rej(Object.assign(new Error('A data source took too long.'), { code: 'upstream_error' })), ms); })]).finally(() => clearTimeout(t)); };

/** Serve one module. guard: {limited, clientIp, cached}. Writes the response. */
export async function serve(name, req, res, guard) {
  res.setHeader('cache-control', 'no-store');
  res.setHeader('x-content-type-options', 'nosniff');
  res.setHeader('access-control-allow-origin', '*');
  const mod = INTEL[name];
  if (!mod) return res.status(404).json({ error: 'unknown_module', message: 'No such module.', modules: Object.keys(INTEL) });
  if (req.method !== 'GET' && req.method !== 'POST') return res.status(405).json({ error: 'method_not_allowed', message: 'GET or POST.' });
  if (guard.limited(`${guard.clientIp(req)}|${name}`, mod.rate)) return res.status(429).json({ error: 'rate_limited', message: 'Slow down.' });
  const q = readQuery(req);
  const key = `intel|${name}|${Object.keys(q).sort().map((k) => `${k}=${q[k]}`).join('&')}`;
  try {
    const result = await within(guard.cached(key, mod.ttlMs, () => mod.run(q)), guard.deadlineMs ?? DEADLINE_MS);
    // Opt in per request: buy one independent answer from Telegraph and score it against this one. Only the HTTP route does this.
    // The MCP server calls mod.run directly, so it never spends anything.
    if (SECOND[name] && /^(1|true|yes)$/i.test(String(q.second_opinion ?? ''))) {
      const telegraph = guard.limited(`${guard.clientIp(req)}|${name}|second`, 6)
        ? { status: 'unavailable', reason: 'Six second opinions a minute is the limit. Wait a moment.' }
        : await Promise.race([secondOpinion(name, result, guard.secondDeps || {}), new Promise((r) => setTimeout(() => r({ status: 'unavailable', reason: 'Telegraph did not answer in time.' }), 20_000))]);
      return res.status(200).json({ ...result, telegraph });
    }
    return res.status(200).json(result);
  } catch (e) {
    const f = failureBody(name, e);
    return res.status(f.status).json(f.body);
  }
}
