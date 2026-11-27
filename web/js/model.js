// Exit model. Pure functions, no network. The server and the browser both import this file,
// so the page can re-grade for any stress or cost limit without another request.

export const GRADES = ['A', 'B', 'C', 'D', 'E'];
export const DEFAULTS = { stress: 5, tolerancePct: 0.5, intervalHours: 1 };

const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
const finite = (x) => typeof x === 'number' && Number.isFinite(x);

/** Cost of selling `usd` worth, relative to a tiny reference sale. 0.004 means 0.4 percent. */
export function costFromQuotes(ref, q) {
  if (!ref || !q || !(ref.inUsd > 0) || !(q.inUsd > 0) || !(ref.outUsd > 0) || !(q.outUsd > 0)) return null;
  const refRate = ref.outUsd / ref.inUsd;
  const rate = q.outUsd / q.inUsd;
  return Math.max(0, 1 - rate / refRate);
}

/** points: [{usd, cost}] with cost as a fraction. cost null means that size had no route. */
export function makeCurve(points) {
  const clean = (points || [])
    .filter((p) => finite(p.usd) && p.usd > 0)
    .map((p) => ({ usd: p.usd, cost: p.cost == null ? Infinity : clamp(p.cost, 0, 1) }))
    .sort((a, b) => a.usd - b.usd);
  // Cost never falls as size grows. Enforce it so a noisy quote cannot make a bigger sale look cheaper.
  let floor = 0;
  for (const p of clean) {
    floor = Math.max(floor, p.cost);
    p.cost = floor;
  }
  return clean;
}

/** Cost at a size, interpolated over log size. Beyond the last quote, or past a size with no route, returns Infinity. */
export function costAt(curve, usd) {
  if (!curve.length || !(usd > 0)) return Infinity;
  if (usd <= curve[0].usd) return curve[0].cost;
  for (let i = 1; i < curve.length; i++) {
    const a = curve[i - 1];
    const b = curve[i];
    if (usd <= b.usd) {
      if (a.cost === Infinity || b.cost === Infinity) return Infinity;
      const t = (Math.log(usd) - Math.log(a.usd)) / (Math.log(b.usd) - Math.log(a.usd));
      return a.cost + (b.cost - a.cost) * t;
    }
  }
  return Infinity;
}

/** Largest single sale s (USD) such that selling k*s still costs at most tol. 0 when even the smallest size is too dear. */
export function maxSliceUsd(curve, k, tol) {
  if (!curve.length) return 0;
  if (costAt(curve, curve[0].usd) > tol) return 0;
  let lo = curve[0].usd / k;
  let hi = curve[curve.length - 1].usd / k;
  if (costAt(curve, hi * k) <= tol) return hi;
  for (let i = 0; i < 60; i++) {
    const mid = Math.sqrt(lo * hi);
    if (costAt(curve, mid * k) <= tol) lo = mid; else hi = mid;
  }
  return lo;
}

/**
 * How a position leaves by selling in slices. Each slice must cost at most tol under stress k,
 * and depth is assumed to refill between slices (intervalHours apart). Time is until the last slice starts.
 */
export function planExit({ valueUsd, curve, k = 1, tol = 0.005, intervalHours = 1 }) {
  if (!(valueUsd > 0) || !curve.length) return { feasible: false, reason: 'no quotes' };
  const slice = maxSliceUsd(curve, k, tol);
  if (slice <= 0) return { feasible: false, reason: 'too costly at any tested size' };
  const slices = Math.max(1, Math.ceil(valueUsd / slice));
  const sliceUsd = Math.min(valueUsd, slice);
  const cost = costAt(curve, k * sliceUsd);
  const oneClip = costAt(curve, k * valueUsd);
  return {
    feasible: true,
    slices,
    sliceUsd,
    hours: (slices - 1) * intervalHours,
    costPct: finite(cost) ? cost * 100 : null,
    oneClipCostPct: finite(oneClip) ? oneClip * 100 : null,
  };
}

/** Grade from hours to leave at normal depth (t1) and at stress depth (tk). null means it cannot leave. */
export function gradeFromTimes(t1, tk) {
  if (t1 == null || tk == null) return t1 == null ? 'E' : 'D';
  if (t1 <= 1 && tk <= 1) return 'A';
  if (t1 <= 1 && tk <= 24) return 'B';
  if (t1 <= 24 && tk <= 24 * 7) return 'C';
  if (t1 <= 24 * 7) return 'D';
  return 'E';
}

export const worse = (a, b) => (GRADES.indexOf(a) >= GRADES.indexOf(b) ? a : b);

/** Grade a swappable token. native is optional: {hours} for a liquid staking token that can unstake. */
export function gradeSwap({ valueUsd, curve, stress, tolerancePct, intervalHours, native }) {
  const tol = tolerancePct / 100;
  const now = planExit({ valueUsd, curve, k: 1, tol, intervalHours });
  const hard = planExit({ valueUsd, curve, k: stress, tol, intervalHours });
  let t1 = now.feasible ? now.hours : null;
  let tk = hard.feasible ? hard.hours : null;
  let via = 'swap';
  if (native && finite(native.hours)) {
    if (t1 == null || native.hours < t1) { t1 = native.hours; via = 'unstake'; }
    if (tk == null || native.hours < tk) { tk = native.hours; via = via === 'unstake' ? 'unstake' : 'swap or unstake when stressed'; }
  }
  return { kind: 'swap', grade: gradeFromTimes(t1, tk), now, hard, native: native || null, via, hoursNow: t1, hoursStress: tk };
}

/** Kamino vault: how much of the position can leave at once. All amounts in the vault's underlying token. */
export function vaultWithdrawable({ idle, reserves }, k = 1) {
  const fromReserves = (reserves || []).reduce((sum, r) => sum + Math.min(r.supplied, Math.max(0, r.available) / k), 0);
  return Math.max(0, idle) + fromReserves;
}

export function gradeVault({ value, idle, reserves, stress }) {
  const w1 = vaultWithdrawable({ idle, reserves }, 1);
  const wk = vaultWithdrawable({ idle, reserves }, stress);
  const f1 = value > 0 ? Math.min(1, w1 / value) : 1;
  const fk = value > 0 ? Math.min(1, wk / value) : 1;
  let grade;
  if (f1 < 1) grade = 'E';
  else if (fk >= 1) grade = 'A';
  else if (fk >= 0.6) grade = 'B';
  else if (fk >= 0.3) grade = 'C';
  else grade = 'D';
  return { kind: 'vault', grade, fractionNow: f1, fractionStress: fk, withdrawableNow: w1, withdrawableStress: wk };
}

/** Wallet summary: how much of the value leaves within an hour, normal and stressed. */
export function summarize(positions) {
  let total = 0;
  let readyNow = 0;
  let readyStress = 0;
  for (const p of positions) {
    if (!(p.usd > 0) || !p.result) continue;
    total += p.usd;
    const r = p.result;
    if (r.kind === 'vault') {
      readyNow += p.usd * (r.fractionNow >= 1 ? 1 : 0);
      readyStress += p.usd * (r.fractionStress >= 1 ? 1 : 0);
    } else {
      readyNow += p.usd * (r.hoursNow != null && r.hoursNow <= 1 ? 1 : 0);
      readyStress += p.usd * (r.hoursStress != null && r.hoursStress <= 1 ? 1 : 0);
    }
  }
  const pct = (x) => (total > 0 ? (x / total) * 100 : 0);
  return { totalUsd: total, readyNowPct: pct(readyNow), readyStressPct: pct(readyStress) };
}

export function formatHours(h) {
  if (h == null) return 'cannot exit';
  if (h <= 0.02) return 'now';
  if (h < 1.5) return 'about 1 hour';
  if (h < 48) return `about ${Math.round(h)} hours`;
  return `about ${Math.round(h / 24)} days`;
}
