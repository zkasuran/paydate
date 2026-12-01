// What could go wrong with the treasury before a payday: how long each holding takes to sell, and plain warnings drawn
// from data the treasury read already has. Pure, shared by the Treasury page and the tests.
import { makeCurve, maxSliceUsd } from './model.js';

/**
 * Days to sell the whole position, one sale a day, each at or under `costLimit` at `stress` times thinner depth and
 * under the pool participation cap. null when even the smallest measured sale costs more than the limit.
 * Sizes beyond the largest quote are not assumed: the largest quote caps a day's sale, so the answer errs long.
 */
export function exitDays({ valueUsd, curve, participationCapUsd, costLimit = 0.005, stress = 1 }) {
  const c = makeCurve(curve || []);
  if (!c.length || !(valueUsd > 0)) return null;
  const slice = maxSliceUsd(c, stress, costLimit);
  const cap = participationCapUsd > 0 ? participationCapUsd / stress : Infinity;
  const daily = Math.min(slice, cap);
  if (!(daily > 0)) return null;
  return Math.max(1, Math.ceil(valueUsd / daily));
}

/** A from one day to E for more than 90 days or never. */
export const gradeDays = (d) => (d == null ? 'E' : d <= 1 ? 'A' : d <= 7 ? 'B' : d <= 30 ? 'C' : d <= 90 ? 'D' : 'E');

export function exitReadiness(asset, { costLimit = 0.005, stress = 3 } = {}) {
  if (asset.status !== 'ok') return { daysNow: null, daysStress: null, grade: 'E' };
  const args = { valueUsd: asset.valueUsd, curve: asset.curve, participationCapUsd: asset.participationCapUsd, costLimit };
  const daysNow = exitDays({ ...args, stress: 1 });
  const daysStress = exitDays({ ...args, stress });
  return { daysNow, daysStress, grade: daysNow == null ? 'E' : gradeDays(daysStress) };
}

/** Share of holdings (by value) that can be sold within `days` at normal depth. */
export function readyShare(assets, { days = 7, costLimit = 0.005 } = {}) {
  const ok = (assets || []).filter((a) => a.valueUsd > 0);
  const total = ok.reduce((t, a) => t + a.valueUsd, 0);
  if (!total) return null;
  const ready = ok.reduce((t, a) => { const d = a.status === 'ok' ? exitDays({ valueUsd: a.valueUsd, curve: a.curve, participationCapUsd: a.participationCapUsd, costLimit }) : null; return t + (d != null && d <= days ? a.valueUsd : 0); }, 0);
  return ready / total;
}

const pct = (x, d = 1) => `${(x * 100).toFixed(d)}%`;
const RANK = { high: 0, medium: 1, info: 2 };

/**
 * Warnings for a treasury read (the /api/treasury answer). Each is {level: high | medium | info, symbol, text}.
 * opts.payrollUsd lets the stablecoin check say how many paydays are already in hand.
 */
export function riskFlags(t, { costLimit = 0.005, stress = 3, payrollUsd = null } = {}) {
  const flags = [];
  const total = t.totalUsd || 0;
  const add = (level, symbol, text) => flags.push({ level, symbol, text });
  for (const a of t.assets || []) {
    const sym = a.symbol;
    const share = total ? a.valueUsd / total : 0;
    if (a.status === 'no_route') add('high', sym, `${sym} has no Jupiter route to USDC right now, so it cannot fund payroll.`);
    if (a.volClass !== 'stable' && share >= 0.5) add('high', sym, `${sym} is ${pct(share, 0)} of the treasury. A fall in its price cuts the payroll runway fast.`);
    else if (a.volClass !== 'stable' && share >= 0.3) add('medium', sym, `${sym} is ${pct(share, 0)} of the treasury.`);
    const held = a.supply?.heldPct;
    if (held >= 5) add('high', sym, `The treasury holds ${held.toFixed(1)}% of all ${sym}. Every sale is a large part of its market: keep each day small.`);
    else if (held >= 1) add('medium', sym, `The treasury holds ${held.toFixed(2)}% of all ${sym}.`);
    if (a.volClass === 'volatile' && a.supply?.supplyFixed === false) add('medium', sym, `${sym}'s mint authority is still set, so its supply can grow.`);
    const pc = a.priceCheck;
    if (pc?.verdict === 'disagrees') add('high', sym, `Jupiter and DexScreener disagree on ${sym}'s price by ${(pc.spreadBps / 100).toFixed(1)}%. Check the price before selling.`);
    else if (pc?.verdict === 'loose') add('medium', sym, `Jupiter and DexScreener differ on ${sym}'s price by ${(pc.spreadBps / 100).toFixed(1)}%.`);
    const v = a.market?.volume24hUsd;
    const o = a.market?.organicVolume24hUsd;
    // A low organic share matters only where organic volume is also small in dollars: SOL's share is tiny, its market is not.
    if (a.volClass !== 'stable' && v > 0 && o != null && o / v < 0.1 && o < 2_000_000) add('medium', sym, `Only ${pct(o / v)} of ${sym}'s 24-hour volume is organic ($${Math.round(o).toLocaleString('en-US')}). The rest is mostly bots trading with each other, which would not absorb a real sale.`);
    const dark = (a.routes || []).filter((r) => r.coverage === 'none').reduce((s, r) => s + (r.share || 0), 0);
    const venues = [...new Set((a.routes || []).filter((r) => r.coverage === 'none').map((r) => r.venue))].join(', ');
    if (dark >= 0.5) add('info', sym, `Most of a ${sym} sale goes through venues nobody can read the depth of (${venues}). Its daily cap rests on the quote curve alone.`);
    if (a.status === 'ok') {
      const e = exitReadiness(a, { costLimit, stress });
      if (e.daysNow == null) add('high', sym, `Even a small ${sym} sale costs more than your ${pct(costLimit, 2)} limit.`);
      else if (e.daysStress == null || e.daysStress > 90) add('medium', sym, `Selling all ${sym} at no more than ${pct(costLimit, 2)} a sale would take ${e.daysStress == null ? 'forever' : `${e.daysStress} days`} if depth were ${stress}x thinner.`);
    }
  }
  const stables = (t.usdcUsd || 0) + (t.assets || []).filter((a) => a.volClass === 'stable').reduce((s, a) => s + a.valueUsd, 0);
  if (payrollUsd > 0) {
    const n = stables / payrollUsd;
    if (n < 1) add('info', 'USDC', `Stablecoins on hand cover ${pct(n, 0)} of one payday. The rest has to be sold.`);
    else add('info', 'USDC', `Stablecoins on hand cover ${Math.floor(n)} payday${Math.floor(n) === 1 ? '' : 's'} without selling anything.`);
  }
  return flags.sort((a, b) => RANK[a.level] - RANK[b.level]);
}
