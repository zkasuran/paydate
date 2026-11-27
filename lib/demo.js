// Dependencies for the sample treasury: made-up balances, everything else live.
import * as jup from './jupiter.js';
import { DEMO_HOLDINGS, DEMO_USDC_USD } from '../web/js/demo.js';

export function demoDeps(real) {
  let memo = null;
  const px = () => (memo ||= jup.prices([...DEMO_HOLDINGS.map((h) => h.mint), jup.USDC]).catch((e) => { memo = null; throw e; }));
  const amountOf = async (h) => {
    const price = (await px()).get(h.mint)?.usd;
    if (!price) throw new Error(`no price for ${h.symbol}`);
    return h.usd / price;
  };
  return {
    ...real,
    sol: {
      ...real.sol,
      // loadTreasury subtracts 0.02 SOL for fees, so add it here.
      solBalance: async () => (await amountOf(DEMO_HOLDINGS[0])) + 0.02,
      tokenHoldings: async () => {
        const out = new Map();
        for (const h of DEMO_HOLDINGS.slice(1)) out.set(h.mint, { mint: h.mint, decimals: h.decimals, ui: await amountOf(h) });
        const usdc = (await px()).get(jup.USDC)?.usd || 1;
        out.set(jup.USDC, { mint: jup.USDC, decimals: 6, ui: DEMO_USDC_USD / usdc });
        return out;
      },
    },
  };
}
