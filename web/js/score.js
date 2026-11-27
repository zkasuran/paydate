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
