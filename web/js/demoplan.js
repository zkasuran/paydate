// Build and save a sample plan so the Today page has something to show: day two of a four-day plan on the sample treasury.
import { getTreasury } from './api.js';
import { plan as planFn, lumpSum, URGENCY } from './planner.js';
import { today, addDays } from './dates.js';
import { DEMO_VAULT, DEMO_NEED } from './demo.js';
import * as store from './store.js';

export async function saveSamplePlan() {
  const t = await getTreasury(DEMO_VAULT, DEMO_NEED);
  const assets = t.assets.filter((a) => a.status === 'ok').map((a) => ({ mint: a.mint, symbol: a.symbol, valueUsd: a.valueUsd, curve: a.curve, volClass: a.volClass, maxSellFraction: a.maxSellFraction ?? 0.5, participationCapUsd: a.participationCapUsd ?? undefined }));
  const base = { needUsd: DEMO_NEED, assets, stress: 1, costLimit: 0.01, urgency: URGENCY.some, freeLanes: [{ usd: t.usdcUsd }] };
  const days = 4;
  const p = planFn({ ...base, days });
  if (!p.feasible) throw new Error('The sample plan could not be built from today\'s quotes. Try again in a minute.');
  const lump = lumpSum({ needUsd: DEMO_NEED, assets, stress: 1, freeLanes: base.freeLanes });
  const start = addDays(today(), -1); // day one was yesterday and is marked done
  const payday = addDays(start, days);
  const sales = p.days.flatMap((d) => d.sales.map((x) => {
    const a = t.assets.find((y) => y.mint === x.mint);
    const usd = Math.round(x.usd);
    return { date: addDays(start, d.day), mint: x.mint, symbol: x.symbol, usd, decimals: a.decimals, price: a.price, expectedCostUsd: Math.round(x.costUsd * 100) / 100, done: d.day === 0, doneUsd: d.day === 0 ? usd : 0 };
  }));
  store.update((s) => {
    s.plans = s.plans.filter((y) => y.vault !== DEMO_VAULT);
    s.plans.unshift({ id: `${DEMO_VAULT.slice(0, 6)}-${payday}`, vault: DEMO_VAULT, payday, start, needUsd: DEMO_NEED, costPct: 1, created: Date.now(), expectedCostUsd: Math.round(p.costUsd), lumpCostUsd: Number.isFinite(lump.costUsd) ? Math.round(lump.costUsd) : 0, sales });
    s.plans = s.plans.slice(0, 12);
  });
}
