// How many paydays the treasury can fund, selling each cycle with the same planner the Plan page uses.
// Each payday spends USDC on hand first, then plans the sales for the rest over a short window before it. Depth refills
// between days and between cycles (the same measured curves), and holdings shrink by what was sold plus its cost.
// Prices of everything but stablecoins can drift down by a yearly rate. Pure, shared by the Treasury page and the tests.
import { plan, URGENCY } from './planner.js';

export const PRICE_PATHS = {
  flat: { label: 'Prices stay where they are', drop: 0 },
  down30: { label: 'Tokens fall 30% a year', drop: 0.3 },
  down60: { label: 'Tokens fall 60% a year', drop: 0.6 },
};

const sum = (xs) => xs.reduce((t, x) => t + x, 0);

/**
 * assets: [{mint, symbol, valueUsd, curve, volClass, participationCapUsd?}] (status ok only).
 * Returns {funded (paydays covered in full, Infinity when there is no payroll), months, cycles[], stop, firstOut, totalCostUsd}.
 * stop: null when maxCycles were all funded, else {cycle, reason: 'empty' | 'depth', shortfallUsd}.
 */
export function runway({ assets, usdcUsd = 0, payrollUsd, cycleDays = 30.44, maxCycles = 60, reservePct = 0, drop = 0, stress = 1, costLimit = 0.005 }) {
  if (!(payrollUsd > 0)) return { funded: Infinity, months: Infinity, cycles: [], stop: null, firstOut: null, totalCostUsd: 0 };
  const perCycle = (1 - Math.min(0.99, Math.max(0, drop))) ** (cycleDays / 365);
  const windowDays = Math.max(1, Math.min(7, Math.floor(cycleDays) - 1));
  const st = (assets || []).filter((a) => a.valueUsd > 0 && Array.isArray(a.curve) && a.curve.length >= 2).map((a) => ({
    mint: a.mint, symbol: a.symbol, curve: a.curve, volClass: a.volClass, participationCapUsd: a.participationCapUsd ?? undefined,
    value: a.valueUsd, reserve: a.valueUsd * reservePct, initial: a.valueUsd, outAt: null,
  }));
  let usdc = Math.max(0, usdcUsd);
  let totalCost = 0;
  let stop = null;
  const cycles = [];
  for (let n = 1; n <= maxCycles; n++) {
    if (n > 1) for (const a of st) if (a.volClass !== 'stable') { a.value *= perCycle; a.reserve *= perCycle; }
    let need = payrollUsd;
    const fromUsdc = Math.min(usdc, need);
    usdc -= fromUsdc;
    need -= fromUsdc;
    let sold = 0;
    let cost = 0;
    if (need > 0.5) {
      const sellable = st.filter((a) => a.value - a.reserve > 1).map((a) => ({ mint: a.mint, symbol: a.symbol, valueUsd: a.value - a.reserve, curve: a.curve, volClass: a.volClass, maxSellFraction: 1, participationCapUsd: a.participationCapUsd }));
      const available = sum(sellable.map((a) => a.valueUsd));
      const p = sellable.length ? plan({ needUsd: need, assets: sellable, days: windowDays, stress, costLimit, urgency: URGENCY.some }) : null;
      if (!p || !p.feasible) {
        stop = { cycle: n, reason: available < need ? 'empty' : 'depth', shortfallUsd: p ? p.shortfallUsd : need };
        cycles.push({ n, funded: false, valueUsd: sum(st.map((a) => a.value)) + usdc, soldUsd: 0, costUsd: 0, shortfallUsd: stop.shortfallUsd });
        break;
      }
      for (const s of p.days.flatMap((d) => d.sales)) {
        const a = st.find((x) => x.mint === s.mint);
        a.value = Math.max(0, a.value - s.usd - s.costUsd);
        sold += s.usd;
        cost += s.costUsd;
        if (a.outAt == null && a.value - a.reserve <= Math.max(1, a.initial * 0.01)) a.outAt = n;
      }
    }
    totalCost += cost;
    cycles.push({ n, funded: true, valueUsd: sum(st.map((a) => a.value)) + usdc, soldUsd: sold, costUsd: cost, fromUsdc });
  }
  const funded = cycles.filter((c) => c.funded).length;
  const outs = st.filter((a) => a.outAt != null).sort((a, b) => a.outAt - b.outAt);
  return { funded, months: (funded * cycleDays) / 30.44, cycles, stop, firstOut: outs[0] ? { symbol: outs[0].symbol, cycle: outs[0].outAt } : null, totalCostUsd: totalCost, maxCycles, windowDays };
}

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** How long the funded paydays last: months for a monthly payroll, weeks for a weekly one. */
export function runwaySpan(r, cycleDays = 30.44) {
  return cycleDays >= 28 ? `about ${plural(Math.round(r.months), 'month')}` : `about ${plural(Math.round((r.funded * cycleDays) / 7), 'week')}`;
}

/** One sentence for a runway result. */
export function describeRunway(r, { cycleDays = 30.44 } = {}) {
  if (r.funded === Infinity) return 'With no payroll set, there is nothing to fund.';
  if (!r.stop) return `Funds all ${r.maxCycles} paydays modelled (${runwaySpan(r, cycleDays)}) and still has tokens left.`;
  if (r.funded === 0) {
    return r.stop.reason === 'empty' ? 'Cannot fund the next payday: the USDC and every token that can be sold add up to less than it.'
      : 'Cannot fund the next payday: the market cannot absorb the sales inside your cost limit.';
  }
  const why = r.stop.reason === 'empty' ? 'the sellable holdings run out' : 'the market cannot absorb the sales inside your cost limit';
  return `Funds ${plural(r.funded, 'payday')} (${runwaySpan(r, cycleDays)}). At payday ${r.stop.cycle} ${why}.`;
}
