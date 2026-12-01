// How the sales and payouts actually went, from what was confirmed on chain. Pure, shared by Report, Today and tests.

/**
 * Slippage of one confirmed sale against the quote of its draft: 1 - received / (quoted rate x tokens sold).
 * null when the sale has no confirmation or no quote. Positive means the sale filled worse than quoted.
 */
export function saleSlippage(s) {
  if (!s.sig || !(s.soldTokens > 0) || !(s.doneUsd > 0) || !(s.quoteUsdc > 0) || !(s.quoteTokens > 0)) return null;
  const expected = s.quoteUsdc * (s.soldTokens / s.quoteTokens);
  return 1 - s.doneUsd / expected;
}

/** Totals for one plan. */
export function planStats(plan) {
  const sales = plan.sales;
  const planned = sales.reduce((t, s) => t + s.usd, 0);
  const done = sales.filter((s) => s.done);
  const confirmed = done.filter((s) => s.sig);
  const raised = done.reduce((t, s) => t + (s.doneUsd || s.usd), 0);
  const slips = confirmed.map((s) => ({ s, x: saleSlippage(s) })).filter((x) => x.x != null);
  const quoted = slips.reduce((t, { s }) => t + s.quoteUsdc * (s.soldTokens / s.quoteTokens), 0);
  const got = slips.reduce((t, { s }) => t + s.doneUsd, 0);
  return {
    planned, raised, salesTotal: sales.length, salesDone: done.length, salesConfirmed: confirmed.length,
    progress: planned > 0 ? Math.min(1, raised / planned) : 1,
    expectedCostUsd: plan.expectedCostUsd, lumpCostUsd: plan.lumpCostUsd, savingUsd: plan.lumpCostUsd ? plan.lumpCostUsd - plan.expectedCostUsd : null,
    slippage: quoted > 0 ? 1 - got / quoted : null, slippageSales: slips.length,
  };
}

/** What is left to sell in a plan, in planned dollars. */
export const remainingUsd = (plan) => plan.sales.filter((s) => !s.done).reduce((t, s) => t + s.usd, 0);
