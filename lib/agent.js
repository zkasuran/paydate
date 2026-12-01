// The daily agent's decisions. Pure: inputs are today's readings, outputs are actions with reasons a person can check.
// The agent never signs. "go" and "shrink" mean a draft is ready for the multisig; "hold" means nothing is drafted.

const pct = (x) => `${(x * 100).toFixed(2)}%`;
const usd = (x) => `$${Math.round(x).toLocaleString('en-US')}`;
/** Pay amounts are exact: cents shown when there are some. */
const usdc = (x) => { const c = Math.round(x * 100) / 100; return `$${c.toLocaleString('en-US', { minimumFractionDigits: Number.isInteger(c) ? 0 : 2, maximumFractionDigits: 2 })}`; };

/** Sales of a plan that are due on `today` or overdue, not yet done. */
export const dueSales = (plan, today) => plan.sales.filter((s) => !s.done && s.date <= today);

/**
 * The cost of selling, from two quotes taken at the same moment: one tiny, one at the sale's size. Both are USD in and
 * USD out at the same price, so price moves cancel and only the depth cost is left. Same definition as the planner's curve.
 */
export function quoteCost(ref, sale) {
  if (!(ref?.inUsd > 0) || !(ref?.outUsd > 0) || !(sale?.inUsd > 0) || !(sale?.outUsd > 0)) return null;
  return Math.max(0, 1 - (sale.outUsd / sale.inUsd) / (ref.outUsd / ref.inUsd));
}

/** The largest sale that keeps each pool on the route under `participation` of its trusted depth. null when none is known. */
export function depthCap(routes, participation = 0.1) {
  const caps = (routes || []).filter((r) => r.trustedUsd > 0 && r.share > 0).map((r) => (r.trustedUsd * participation) / r.share);
  return caps.length ? Math.min(...caps) : null;
}

/**
 * One sale. sale: {usd, symbol}. costLimit and costNow are fractions. depthCapUsd, holdingUsd: dollars or null when
 * unknown. priceVerdict: 'disagrees' when two independent price sources differ by more than the price tolerance.
 * Returns {action: 'go' | 'shrink' | 'hold', usd, reasons}.
 */
export function decideSale({ sale, costLimit, costNow, depthCapUsd = null, holdingUsd = null, priceVerdict = null }) {
  const reasons = [];
  const hold = (why) => ({ action: 'hold', usd: 0, reasons: [...reasons, why] });
  if (priceVerdict === 'disagrees') return hold(`Two price sources disagree on ${sale.symbol}. Check the price before selling anything.`);
  if (costNow == null) return hold(`No quote for ${sale.symbol} at this size right now. Try again later.`);
  let size = sale.usd;
  if (holdingUsd != null && holdingUsd < size * 0.99) {
    if (holdingUsd < 1) return hold(`The vault holds no ${sale.symbol}.`);
    size = holdingUsd;
    reasons.push(`The vault holds only ${usd(holdingUsd)} of ${sale.symbol}.`);
  }
  if (depthCapUsd != null && depthCapUsd < size) {
    size = depthCapUsd;
    reasons.push(`The pools on today's route hold less than planned: ${usd(depthCapUsd)} keeps the sale under 10% of each.`);
  }
  if (costNow > costLimit * 1.5) return hold(`Selling ${usd(size)} now would cost ${pct(costNow)}, well above your ${pct(costLimit)} limit. Wait for depth to refill, or re-plan.`);
  if (costNow > costLimit) {
    // Cost grows about in proportion to size for small sales, so a smaller sale brings it back under the limit.
    size *= costLimit / costNow;
    reasons.push(`Today's quote costs ${pct(costNow)}, above your ${pct(costLimit)} limit, so the sale is cut to stay under it.`);
  }
  size = Math.floor(size);
  if (size < Math.min(50, sale.usd)) return hold(`What can be sold within the limits today is too small to be worth a transaction.`);
  if (!reasons.length) reasons.push(`Quoted cost ${pct(costNow)} is inside your ${pct(costLimit)} limit.`);
  return { action: size < sale.usd * 0.98 ? 'shrink' : 'go', usd: size, reasons };
}

/** The chat message for a run. */
export function runSummary(run) {
  const lines = [`Paydate daily agent, ${run.date}: ${run.plans.length} plan(s) checked.`];
  for (const p of run.plans) {
    lines.push(`Payday ${p.payday} (${p.vault.slice(0, 4)}…${p.vault.slice(-4)}):`);
    if (!p.sales.length) lines.push('  nothing due.');
    for (const s of p.sales) lines.push(`  ${s.decision.action.toUpperCase()} ${s.symbol} ${usd(s.decision.usd || s.plannedUsd)}${s.decision.action === 'shrink' ? ` (planned ${usd(s.plannedUsd)})` : ''}: ${s.decision.reasons.at(-1)}`);
    if (p.payout) lines.push(`  Payout: ${p.payout.ok ? `${p.payout.drafts} draft(s) for ${usdc(p.payout.totalUsdc)}, ${p.payout.simulated ? 'all simulate ok' : 'not simulated'}` : p.payout.error}`);
  }
  if (run.spentUsd) lines.push(`Bought ${run.purchases} answer(s) from Telegraph for $${run.spentUsd.toFixed(2)} of test USDC.`);
  lines.push('Nothing was signed. Drafts are in the run report for the multisig to import.');
  return lines.join('\n');
}
