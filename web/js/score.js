// Score a network answer against a measured reference. Same rule as the network's comparator (RelTol):
//   error = |miner - truth| * 10000 / max(|truth|, 1)   (basis points of the truth)
//   score = 10000 at zero error, falling linearly to 0 at an error of twice the tolerance.
// Integer arithmetic on a fixed-point scale, truncation toward zero, so it is deterministic and identical in every runtime.

export const SCALE = 1_000_000n; // answers are USD with six decimals

export function toFixed(x) {
  if (!Number.isFinite(x) || x < 0) throw new RangeError('not a usable amount');
  return BigInt(Math.round(x * 1e6));
}

/** truth and miner are BigInt fixed-point values. tolBps is the tolerance in basis points. Returns 0..10000. */
export function relTolScore(truth, miner, tolBps) {
  if (truth <= 0n) throw new RangeError('truth must be positive');
  if (tolBps <= 0n) return miner === truth ? 10000n : 0n;
  const diff = miner > truth ? miner - truth : truth - miner;
  const errBps = (diff * 10000n) / (truth > 1n ? truth : 1n);
  const window = 2n * tolBps;
  if (errBps >= window) return 0n;
  return (10000n * (window - errBps)) / window;
}

/** Verdict a buyer can act on. Two independent measurements make it harder to be fooled by one bad read. */
export function judge({ answerUsd, measuredUsd, tolBps = 2000 }) {
  if (!(answerUsd > 0) || !(measuredUsd > 0)) return { score: 0, verdict: 'unusable', ratio: null };
  const score = Number(relTolScore(toFixed(measuredUsd), toFixed(answerUsd), BigInt(tolBps)));
  const ratio = answerUsd / measuredUsd;
  const verdict = score >= 7500 ? 'agrees' : score >= 2500 ? 'loose' : 'disagrees';
  return { score, verdict, ratio };
}

/** Which number the planner should trust: the lower of the two when they disagree, because overstated depth is the costly error. */
export function trusted({ answerUsd, measuredUsd }) {
  if (!(measuredUsd > 0)) return answerUsd > 0 ? answerUsd : 0;
  if (!(answerUsd > 0)) return measuredUsd;
  return Math.min(answerUsd, measuredUsd);
}

// ---- One scoring profile per intent ---------------------------------------------------------------------------------
// field: the response field the network scores. tolBps: the relative tolerance; the score falls to 0 at twice it.
// trust: which figure the app acts on when a bought answer and the chain reading are both present.
//   lower    the smaller one, for depth-like figures where overstating is the costly error;
//   measured the chain reading, for facts the chain records exactly (a bought answer only checks it).
// Why these tolerances: a balance or a supply read seconds apart should match to the unit, so 10 bps only absorbs an
// active wallet moving between reads. Market caps differ between indexes on circulating supply, so 5%. Pool and token
// liquidity differ between indexes on which pools they count, so 20%, the same as the depth rule. Prices use the
// network's own CRYPTO_PRICE comparator tolerance, 100 bps.
export const PROFILES = {
  LIQUIDITY_DEPTH_VERIFY_GENERAL: { field: 'liquidity_usd', kind: 'reltol', tolBps: 2000, trust: 'lower', unit: 'USD' },
  WALLET_BALANCE_CHECK_GENERAL: { field: 'balance', kind: 'reltol', tolBps: 10, trust: 'measured', unit: 'whole token units', zeroAbs: 1e-9 },
  TOKEN_TOTAL_SUPPLY_VERIFY_GENERAL: { field: 'total_supply', kind: 'reltol', tolBps: 10, trust: 'measured', unit: 'whole tokens' },
  FINANCIAL_DATA_GENERAL: { field: 'market_cap_usd', kind: 'reltol', tolBps: 500, trust: 'measured', unit: 'USD' },
  TVL_LOOKUP_GENERAL: { field: 'tvl_usd', kind: 'reltol', tolBps: 2000, trust: 'lower', unit: 'USD' },
  CRYPTO_PRICE_USD: { field: 'price_usd', kind: 'reltol', tolBps: 100, trust: 'measured', unit: 'US dollars' },
  ONCHAIN_TX_LOOKUP_GENERAL: { field: 'status', kind: 'tx', trust: 'measured', unit: null },
  // Gas moves block to block, so two reads a few seconds apart can differ by a fifth: 25%. A balance read at a named block and a
  // validator's effective balance are recorded facts, so they follow the balance rule.
  GAS_PRICE_GENERAL: { field: 'gas_price_gwei', kind: 'reltol', tolBps: 2500, trust: 'measured', unit: 'gwei' },
  ONCHAIN_METRIC_VERIFY_GENERAL: { field: 'balance_gwei', kind: 'reltol', tolBps: 10, trust: 'measured', unit: 'Gwei', zeroAbs: 1e-9 },
  VALIDATOR_PERFORMANCE_VERIFY_GENERAL: { field: 'effective_balance', kind: 'reltol', tolBps: 10, trust: 'measured', unit: 'gwei', zeroAbs: 1e-9 },
  // A yes or no fact the chain-side reading settles. Used to score a bought answer in the endpoint health second opinion.
  SSL_VERIFICATION_CERT: { field: 'certificate_valid', kind: 'bool', trust: 'measured', unit: null },
};

const verdictOf = (score) => (score >= 7500 ? 'agrees' : score >= 2500 ? 'loose' : 'disagrees');
const STATUSES = new Set(['confirmed', 'reverted', 'pending', 'not_found']);

/** Read a number from an answer that may be a number, a numeric string or "1,234.5". */
export function asNumber(v) {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v !== 'string') return null;
  const s = v.replace(/[,\s$]/g, '');
  if (!/^-?\d+(\.\d+)?([eE][-+]?\d+)?$/.test(s)) return null;
  const x = Number(s);
  return Number.isFinite(x) ? x : null;
}

/**
 * Score one answer against a reference for an intent. For numeric intents answer and reference are numbers (or the
 * scored field of a response object). For ONCHAIN_TX_LOOKUP_GENERAL they are {status, block_number} objects: the status
 * must match and a matching status with a different or missing slot earns half.
 * Returns {score 0..10000, verdict, ratio?, reason}.
 */
export function judgeIntent(intent, answer, reference) {
  const p = PROFILES[intent];
  if (!p) throw new RangeError(`no scoring profile for ${intent}`);
  if (p.kind === 'tx') {
    const a = typeof answer === 'object' && answer ? answer : { status: answer };
    const r = typeof reference === 'object' && reference ? reference : { status: reference };
    const as = String(a.status ?? '').toLowerCase();
    const rs = String(r.status ?? '').toLowerCase();
    if (!STATUSES.has(as) || !STATUSES.has(rs)) return { score: 0, verdict: 'unusable', reason: 'status is not one of confirmed, reverted, pending, not_found' };
    if (as !== rs) return { score: 0, verdict: 'disagrees', reason: `status ${as}, chain says ${rs}` };
    if (rs === 'not_found' || rs === 'pending') return { score: 10000, verdict: 'agrees', reason: `status ${rs} matches` };
    const ab = asNumber(a.block_number);
    const rb = asNumber(r.block_number);
    if (ab != null && rb != null && ab === rb) return { score: 10000, verdict: 'agrees', reason: 'status and slot match' };
    return { score: 5000, verdict: 'loose', reason: ab == null ? 'status matches, no slot given' : `status matches, slot ${ab} is not ${rb}` };
  }
  if (p.kind === 'bool') {
    const yn = (v) => { const x = typeof v === 'object' && v ? v[p.field] : v; return x === true || /^(true|yes|valid|1)$/i.test(String(x)) ? true : x === false || /^(false|no|invalid|0)$/i.test(String(x)) ? false : null; };
    const a = yn(answer);
    const r = yn(reference);
    if (a == null || r == null) return { score: 0, verdict: 'unusable', reason: 'not a yes or no' };
    return a === r ? { score: 10000, verdict: 'agrees', reason: `both say ${r ? 'yes' : 'no'}` } : { score: 0, verdict: 'disagrees', reason: `the answer says ${a ? 'yes' : 'no'}, the reading says ${r ? 'yes' : 'no'}` };
  }
  const read = (v) => asNumber(typeof v === 'object' && v ? v[p.field] : v);
  const a = read(answer);
  const r = read(reference);
  if (a == null || r == null || a < 0 || r < 0) return { score: 0, verdict: 'unusable', ratio: null, reason: 'no usable number' };
  if (r === 0) {
    const ok = Math.abs(a) <= (p.zeroAbs ?? 0);
    return { score: ok ? 10000 : 0, verdict: ok ? 'agrees' : 'disagrees', ratio: null, reason: ok ? 'both zero' : 'the chain reads zero' };
  }
  // Fixed point scaled to the reference, so a $0.000002 token is scored as precisely as a $20M pool.
  const k = Math.min(30, Math.max(0, 12 - Math.floor(Math.log10(r))));
  const fx = (x) => BigInt(Math.round(x * 10 ** k));
  const score = Number(relTolScore(fx(r), fx(a), BigInt(p.tolBps)));
  return { score, verdict: verdictOf(score), ratio: a / r, reason: `${((Math.abs(a - r) / r) * 100).toFixed(3)}% from the reference, tolerance ${p.tolBps / 100}%` };
}

/** The figure to act on, given the chain reading and the bought answers that did not disagree with it. */
export function trustedFor(intent, measured, goodAnswers) {
  const p = PROFILES[intent];
  const nums = goodAnswers.map(asNumber).filter((x) => x != null && x >= 0);
  if (p.kind === 'tx' || p.trust === 'measured') return measured ?? (nums.length ? nums.sort((x, y) => x - y)[Math.floor((nums.length - 1) / 2)] : null);
  if (measured == null) return nums.length ? Math.min(...nums) : null;
  return Math.min(measured, ...nums);
}
