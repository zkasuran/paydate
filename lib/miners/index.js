// One HTTP front for every Solana miner. Each capability is a module with answer(query) that returns the body or throws a
// typed failure (lib/miners/common.js). This file turns a failure into the refusal answer (HTTP 200, status unverified, see
// refusal()), applies the rate limit and a short cache.
import { byName } from '../../web/js/catalog.js';
import { HttpError } from '../http.js';
import { fail } from './common.js';
import { measurePool } from '../measure.js';
import { resolvePool } from '../resolve.js';
import * as liquidity from './liquidity.js';
import * as balance from './balance.js';
import * as tx from './tx.js';
import * as supply from './supply.js';
import * as market from './market.js';
import * as tvl from './tvl.js';
import * as price from './price.js';
import * as gas from './gas.js';
import * as onchainMetric from './onchain-metric.js';
import * as validator from './validator.js';

export const MODULES = { liquidity, balance, tx, supply, market, 'token-liquidity': tvl, price, gas, 'onchain-metric': onchainMetric, validator };

/** How long one answer may be reused, per capability. Balances and prices move, supplies and protocol TVL barely do. */
export const TTL_MS = { liquidity: 10_000, balance: 5_000, tx: 15_000, supply: 60_000, market: 60_000, 'token-liquidity': 60_000, price: 10_000, gas: 8_000, 'onchain-metric': 15_000, validator: 30_000 };

// The HTTP status each typed failure stands for. refusal() sends it in the body and in x-original-status, never as the reply's status.
const STATUS = { bad_input: 400, not_found: 404, unknown_token: 404, no_route: 404, no_pools: 404, sources_disagree: 409, unsupported_chain: 422, unsupported_venue: 422, unpriced: 422, too_many_accounts: 422, rate_limited: 429, upstream_error: 503 };
// The depth miner was registered with these error names. Keep them.
const NAMES = { liquidity: { not_found: 'pool_not_found', unpriced: 'unpriced_token' } };
const MESSAGES = { liquidity: { not_found: 'No account with that address on Solana.', unpriced: 'A token in this pool has no price, so a dollar figure would be a guess.' } };

/** The query a capability is called with: GET query string or a JSON body for POST. Only string values, capped. */
export function readQuery(req) {
  const src = req.method === 'POST' ? (req.body && typeof req.body === 'object' ? req.body : {}) : (req.query || {});
  const out = {};
  for (const [k, v] of Object.entries(src)) {
    if (k === 'capability') continue;
    if (v == null || typeof v === 'object') continue;
    out[k] = String(v).slice(0, k === 'question' || k === 'query' ? 600 : 256);
  }
  return out;
}

/** How long one answer may take. Vercel stops a function at 30 s and Telegraph's sandbox waits 30 s, so give up a little earlier and say so. */
export const DEADLINE_MS = 20_000;

/**
 * The reply a miner sends when it cannot give a verified number.
 *
 * Telegraph asks every miner one scoring question per declared intent each epoch. A timeout or any non-2xx reply counts as "no usable
 * answer" and two epochs in a row disqualify the miner for that intent until its owner lifts it on chain. Refusing an input a miner does not
 * cover (another chain, a pool layout it cannot read, two price sources that disagree) is honest, so it goes out as HTTP 200 that keeps
 * every field of the refusal and adds status, verified:false, confidence:0 and the HTTP status it would have had (also in x-original-status).
 * The node scores a 200 with no usable answer 0 instead of counting it as missing. status is "unavailable" when a data source is the reason (a 429 or a 5xx), else "unverified".
 */
export function refusal(status, body) {
  return {
    status: 200,
    headers: { 'x-original-status': String(status) },
    body: { ...body, status: status === 429 || status >= 500 ? 'unavailable' : 'unverified', verified: false, confidence: 0, http_status_original: status },
  };
}

/** Reject after ms so a slow upstream becomes an answer the node can read instead of a Vercel 504. */
function within(promise, ms) {
  let timer;
  const late = new Promise((_, reject) => { timer = setTimeout(() => reject(fail('upstream_error', 'A data source took too long.')), ms); });
  return Promise.race([promise, late]).finally(() => clearTimeout(timer));
}

/** Turn a thrown failure into {status, body}. Unknown errors never leak their message. */
export function failureBody(name, e) {
  if ((e instanceof HttpError && e.status === 429) || e?.code === 'upstream_busy') return { status: 503, body: { error: 'upstream_busy', message: e?.code === 'upstream_busy' ? e.message : 'A data source is rate-limiting this miner. Try again in a moment.' } };
  const code = e?.code;
  const status = STATUS[code] ?? 502;
  if (status === 502) return { status, body: { error: 'upstream_error', message: 'Could not read the chain right now. Try again in a moment.' } };
  const body = { error: NAMES[name]?.[code] || code, message: MESSAGES[name]?.[code] || e.message };
  for (const k of ['supported_chains', 'supported_venues', 'prices']) if (e[k]) body[k] = e[k];
  return { status, body };
}

/**
 * Serve one capability. guard: {limited(ip, max), clientIp(req), cached(key, ttl, fn)} from api/_guard.js, plus deadlineMs for tests.
 * Returns nothing; writes the response.
 */
export async function serve(name, req, res, guard) {
  res.setHeader('cache-control', 'no-store');
  res.setHeader('x-content-type-options', 'nosniff');
  const mod = MODULES[name];
  if (!mod || !byName[name]) return res.status(404).json({ error: 'unknown_capability', message: 'No such miner endpoint.', capabilities: Object.keys(MODULES) });
  if (req.method !== 'GET' && req.method !== 'POST') return res.status(405).json({ error: 'method_not_allowed', message: 'GET or POST.' });
  if (guard.limited(guard.clientIp(req), 60)) return res.status(429).json({ error: 'rate_limited', message: 'Slow down.' });
  const q = readQuery(req);
  const key = `${name}|${Object.keys(q).sort().map((k) => `${k}=${q[k]}`).join('&')}`;
  try {
    // The depth miner caches each pool reading itself, because a pair resolves to a pool first.
    const run = name === 'liquidity'
      ? mod.answer(q, { measurePool, resolvePool, cached: guard.cached })
      : guard.cached(key, TTL_MS[name], () => mod.answer(q));
    return res.status(200).json(await within(run, guard.deadlineMs ?? DEADLINE_MS));
  } catch (e) {
    const failed = failureBody(name, e);
    const { status, headers, body } = refusal(failed.status, failed.body);
    for (const [k, v] of Object.entries(headers)) res.setHeader(k, v);
    return res.status(status).json(body);
  }
}
