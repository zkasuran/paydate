// node scripts/live-treasury.mjs <vault> [needUsd]   (add --net to buy depth from Telegraph, needs EVM_PRIVATE_KEY)
import { loadTreasury } from '../lib/treasury.js';
import { makeBuyer } from '../lib/telegraph.js';
const [vault, need = '300000', flag] = process.argv.slice(2);
const buyer = flag === '--net' ? makeBuyer({ budgetUsd: 0.2 }) : null;
const t0 = Date.now();
const t = await loadTreasury(vault, { needUsd: Number(need), buyer });
console.log(`${Date.now() - t0} ms | USDC $${Math.round(t.usdcUsd)} | total $${Math.round(t.totalUsd)} | assets ${t.assets.length}${buyer ? ` | spent $${buyer.spentUsd.toFixed(2)}` : ''}`);
for (const a of t.assets) {
  console.log(`${a.symbol.padEnd(10)} $${Math.round(a.valueUsd).toLocaleString().padEnd(11)} ${a.status}  cap/day ${a.participationCapUsd != null ? '$' + Math.round(a.participationCapUsd).toLocaleString() : 'none'}  ${a.volClass}`);
  for (const r of a.routes || []) console.log(`    ${r.venue.padEnd(16)} ${(r.share * 100).toFixed(0)}%  trusted ${r.trustedUsd ? '$' + Math.round(r.trustedUsd).toLocaleString() : 'n/a'} (${r.source})${r.measured ? '' : '  not readable from chain'}`);
}
