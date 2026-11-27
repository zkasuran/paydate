// Payroll unwind planner. Pure functions, shared by the server and the browser.
//
// Problem: the treasury owes `needUsd` USDC on payday and holds tokens, not USDC. Selling it all the day before moves the
// market against you. Selling a little each day from the earliest day you choose costs far less, because depth refills.
//
// Model (same curve model as the exit grade):
//  - Selling s dollars of asset a in one day costs s * c_a(k * s), where c_a is the measured cost curve and k the stress.
//  - Depth refills between days, so every day has the same curve.
//  - Holding a volatile asset one more day risks the payroll shortfall. That is priced as a per-day penalty r_a on its sales.
// The cheapest plan equalises marginal cost across every (asset, day) slot. We find the common marginal cost by bisection.

import { costAt, makeCurve } from './model.js';

export const VOL_PER_DAY = { stable: 0, lst: 0.035, volatile: 0.06 };
export const URGENCY = { none: 0, some: 0.02, strong: 0.1 };

const finite = (x) => typeof x === 'number' && Number.isFinite(x);

/** Total cost (USD) of selling s dollars in one day at stress k. */
export function totalCost(curve, s, k = 1) {
  if (!(s > 0)) return 0;
  const c = costAt(curve, s * k);
  return finite(c) ? s * c : Infinity;
}

/** Marginal cost (fraction) of the next dollar at size s. Numeric derivative of total cost, never below the average cost. */
export function marginal(curve, s, k = 1) {
  const h = Math.max(s * 0.02, curve[0].usd * 0.05);
  const a = totalCost(curve, Math.max(0, s - h / 2), k);
  const b = totalCost(curve, s + h / 2, k);
  if (!finite(a) || !finite(b)) return Infinity;
  const avg = s > 0 ? totalCost(curve, s, k) / s : 0;
  return Math.max(avg, (b - a) / (s + h / 2 - Math.max(0, s - h / 2)));
}

/** Largest single-day sale of one asset whose marginal cost stays at or under lambda, and whose average cost stays within the limit. */
function sizeAtLambda(curve, lambda, k, cap, costLimit) {
  if (cap <= 0) return 0;
  if (marginal(curve, curve[0].usd * 0.5, k) > lambda) return 0;
  let lo = 0;
  let hi = cap;
  if (marginal(curve, hi, k) <= lambda && costAt(curve, hi * k) <= costLimit) return hi;
  for (let i = 0; i < 48; i++) {
    const mid = (lo + hi) / 2;
    const ok = marginal(curve, mid, k) <= lambda && costAt(curve, mid * k) <= costLimit;
    if (ok) lo = mid; else hi = mid;
  }
  return lo;
}

/**
 * assets: [{ mint, symbol, valueUsd, curve (raw points), maxSellFraction, volClass, participationCapUsd? }]
 * Returns the day-by-day plan. days is how many sale days there are (day 0 is the earliest).
 */
export function plan({ needUsd, assets, days, stress = 1, costLimit = 0.005, urgency = URGENCY.some, freeLanes = [] }) {
  const free = freeLanes.reduce((s, l) => s + Math.max(0, l.usd), 0);
  const need = Math.max(0, needUsd - free);
  const usable = assets.map((a) => {
    const curve = makeCurve(a.curve);
    const room = Math.max(0, a.valueUsd * (a.maxSellFraction ?? 1));
    const perDay = Math.min(curve.length ? curve[curve.length - 1].usd / Math.max(1, stress) : 0, room, a.participationCapUsd ?? Infinity);
    const r = (VOL_PER_DAY[a.volClass] ?? VOL_PER_DAY.volatile) * urgency;
    return { ...a, curve, room, perDay, r };
  }).filter((a) => a.curve.length >= 2 && a.perDay > 0);

  const slots = (lambda) => {
    const out = [];
    for (const a of usable) {
      const row = [];
      let left = a.room;
      for (let d = 0; d < days; d++) {
        const l = lambda - a.r * d;
        const s = l <= 0 ? 0 : Math.min(left, sizeAtLambda(a.curve, l, stress, a.perDay, costLimit));
        row.push(s);
        left -= s;
      }
      out.push(row);
    }
    return out;
  };
  const sum = (m) => m.reduce((t, row) => t + row.reduce((u, x) => u + x, 0), 0);

  let result = { feasible: false, plan: [], sold: 0 };
  if (need <= 0) result = { feasible: true, plan: [], sold: 0 };
  else if (usable.length) {
    let lo = 0;
    let hi = Math.max(costLimit * 4, 0.02);
    const max = sum(slots(hi));
    if (max < need) result = { feasible: false, plan: shape(usable, slots(hi), days, stress), sold: max };
    else {
      for (let i = 0; i < 60; i++) { const mid = (lo + hi) / 2; if (sum(slots(mid)) >= need) hi = mid; else lo = mid; }
      const m = slots(hi);
      const scale = need / sum(m);
      result = { feasible: true, plan: shape(usable, m.map((row) => row.map((x) => x * Math.min(1, scale))), days, stress), sold: need };
    }
  }

  const sales = result.plan.flatMap((d) => d.sales);
  const costUsd = sales.reduce((t, s) => t + s.costUsd, 0);
  const sold = sales.reduce((t, s) => t + s.usd, 0);
  return {
    feasible: result.feasible,
    needUsd, freeUsd: free, raiseUsd: need, soldUsd: sold, shortfallUsd: Math.max(0, need - sold),
    costUsd, avgCostBps: sold > 0 ? (costUsd / sold) * 1e4 : 0,
    days: result.plan, stress, costLimit,
  };
}

function shape(usable, matrix, days, k) {
  const out = Array.from({ length: days }, (_, d) => ({ day: d, sales: [] }));
  usable.forEach((a, i) => {
    matrix[i].forEach((s, d) => {
      if (s < 1) return;
      const cost = totalCost(a.curve, s, k);
      out[d].sales.push({ mint: a.mint, symbol: a.symbol, usd: s, costUsd: cost, costPct: (cost / s) * 100 });
    });
  });
  for (const d of out) d.sales.sort((x, y) => y.usd - x.usd);
  return out;
}

/** The same raise done in one day, with no cost limit: what "sell it all the day before" costs. */
export function lumpSum({ needUsd, assets, stress = 1, freeLanes = [] }) {
  const p = plan({ needUsd, assets, days: 1, stress, costLimit: 1, urgency: 0, freeLanes });
  return { feasible: p.feasible, costUsd: p.feasible ? p.costUsd : Infinity, avgCostBps: p.avgCostBps, shortfallUsd: p.shortfallUsd };
}

/** Cost of the best plan for each window length, so the owner can see where more days stop helping. */
export function costByWindow(args, maxDays = 14) {
  const rows = [];
  for (let d = 1; d <= maxDays; d++) {
    const p = plan({ ...args, days: d });
    rows.push({ days: d, feasible: p.feasible, costUsd: p.feasible ? p.costUsd : null, shortfallUsd: p.shortfallUsd });
  }
  return rows;
}

/**
 * Pick the start date: the fewest days whose cost is within `slack` of the best cost over the whole window.
 * Returns {days, rows, best}. days is null when no window can raise the money inside the cost limit.
 */
export function recommendWindow(args, { maxDays = 14, slack = 0.15, minSavingUsd = 25 } = {}) {
  const rows = costByWindow(args, maxDays);
  const ok = rows.filter((r) => r.feasible);
  if (!ok.length) return { days: null, rows, best: null };
  const best = Math.min(...ok.map((r) => r.costUsd));
  const pick = ok.find((r) => r.costUsd <= best * (1 + slack) + minSavingUsd * 0.2);
  return { days: pick.days, rows, best };
}
