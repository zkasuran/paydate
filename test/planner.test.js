import test from 'node:test';
import assert from 'node:assert/strict';
import { plan, lumpSum, costByWindow, recommendWindow, totalCost, URGENCY } from '../web/js/planner.js';
import { makeCurve } from '../web/js/model.js';

// A convex curve: cost grows with size. Quoted from $100 up to $20M.
const deep = [[100, 0], [10_000, 0.0002], [100_000, 0.0008], [500_000, 0.003], [2_000_000, 0.012], [8_000_000, 0.05], [20_000_000, 0.14]].map(([usd, cost]) => ({ usd, cost }));
const thin = [[100, 0], [5_000, 0.001], [25_000, 0.006], [100_000, 0.03], [400_000, 0.12], [1_000_000, 0.3]].map(([usd, cost]) => ({ usd, cost }));
const A = (extra = {}) => ({ mint: 'AAA', symbol: 'AAA', valueUsd: 5_000_000, curve: deep, maxSellFraction: 1, volClass: 'stable', ...extra });
const B = (extra = {}) => ({ mint: 'BBB', symbol: 'BBB', valueUsd: 2_000_000, curve: thin, maxSellFraction: 1, volClass: 'volatile', ...extra });

test('the plan raises exactly what is needed', () => {
  const p = plan({ needUsd: 300_000, assets: [A()], days: 5 });
  assert.equal(p.feasible, true);
  assert.ok(Math.abs(p.soldUsd - 300_000) < 1);
  const sum = p.days.flatMap((d) => d.sales).reduce((t, s) => t + s.usd, 0);
  assert.ok(Math.abs(sum - 300_000) < 1);
});

test('more days never cost more', () => {
  const rows = costByWindow({ needUsd: 1_500_000, assets: [A()], stress: 1, costLimit: 0.02 }, 10);
  const costs = rows.filter((r) => r.feasible).map((r) => r.costUsd);
  assert.ok(costs.length >= 3);
  for (let i = 1; i < costs.length; i++) assert.ok(costs[i] <= costs[i - 1] + 1, `day ${i + 1} cost ${costs[i]} vs ${costs[i - 1]}`);
  assert.ok(costs.at(-1) < costs[0] * 0.8, 'spreading must actually save money on a big raise');
});

test('the plan is never dearer than selling it all in one day', () => {
  const args = { needUsd: 1_000_000, assets: [A(), B()], stress: 1 };
  const lump = lumpSum(args);
  const p = plan({ ...args, days: 7, costLimit: 0.03 });
  assert.ok(p.costUsd <= lump.costUsd + 1);
});

test('a stable asset is sold evenly while a volatile one is front-loaded', () => {
  const p = plan({ needUsd: 400_000, assets: [A({ volClass: 'stable' }), B({ volClass: 'volatile' })], days: 6, urgency: URGENCY.strong, costLimit: 0.02 });
  const by = (m) => p.days.map((d) => d.sales.find((s) => s.mint === m)?.usd ?? 0);
  const b = by('BBB');
  assert.ok(b[0] >= b[b.length - 1], 'volatile asset sold earlier');
  const a = by('AAA').filter((x) => x > 0);
  if (a.length > 2) assert.ok(Math.max(...a) / Math.min(...a) < 1.2, 'stable asset spread evenly');
});

test('free USDC on hand reduces what has to be raised', () => {
  const p = plan({ needUsd: 300_000, assets: [A()], days: 4, freeLanes: [{ usd: 120_000 }] });
  assert.equal(p.freeUsd, 120_000);
  assert.ok(Math.abs(p.soldUsd - 180_000) < 1);
  const none = plan({ needUsd: 100_000, assets: [A()], days: 4, freeLanes: [{ usd: 120_000 }] });
  assert.equal(none.feasible, true);
  assert.equal(none.soldUsd, 0);
});

test('a position cap is honoured', () => {
  const p = plan({ needUsd: 600_000, assets: [A({ valueUsd: 1_000_000, maxSellFraction: 0.25 })], days: 10, costLimit: 0.05 });
  assert.ok(p.soldUsd <= 250_001);
  assert.equal(p.feasible, false);
  assert.ok(p.shortfallUsd >= 349_000);
});

test('the per-sale cost limit is honoured on every sale', () => {
  const p = plan({ needUsd: 500_000, assets: [A(), B()], days: 8, costLimit: 0.004 });
  for (const s of p.days.flatMap((d) => d.sales)) assert.ok(s.costPct <= 0.4 + 1e-6, `${s.symbol} ${s.costPct}`);
});

test('stress makes the same raise cost more or take longer', () => {
  const calm = plan({ needUsd: 800_000, assets: [A()], days: 5, stress: 1, costLimit: 0.02 });
  const hard = plan({ needUsd: 800_000, assets: [A()], days: 5, stress: 5, costLimit: 0.02 });
  assert.ok(!hard.feasible || hard.costUsd >= calm.costUsd);
});

test('a raise the market cannot absorb inside the limit is reported as a shortfall', () => {
  const p = plan({ needUsd: 5_000_000, assets: [B({ valueUsd: 600_000 })], days: 3, costLimit: 0.01 });
  assert.equal(p.feasible, false);
  assert.ok(p.shortfallUsd > 4_000_000);
});

test('recommendWindow picks a short window when the raise is small and a longer one when it is large', () => {
  const small = recommendWindow({ needUsd: 20_000, assets: [A()], costLimit: 0.01 });
  const big = recommendWindow({ needUsd: 3_000_000, assets: [A()], costLimit: 0.05 });
  assert.ok(small.days <= 2, `small ${small.days}`);
  assert.ok(big.days > small.days, `big ${big.days} small ${small.days}`);
});

test('recommendWindow says so when nothing works', () => {
  const r = recommendWindow({ needUsd: 9_000_000, assets: [B({ valueUsd: 300_000 })], costLimit: 0.01 });
  assert.equal(r.days, null);
});

test('total cost is zero for a zero sale and infinite beyond the quoted depth', () => {
  const c = makeCurve(deep);
  assert.equal(totalCost(c, 0), 0);
  assert.equal(totalCost(c, 50_000_000), Infinity);
});
