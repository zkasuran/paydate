// Buys one independent answer from Telegraph for each of the four checks, scores it against Paydate's own reading and saves the receipts.
//   node --env-file=.env.buyer scripts/second-opinion-evidence.mjs [--rounds 1]
// Each purchase is $0.01 of test USDC. The key comes from the environment only and is never printed or written.
import { mkdirSync, writeFileSync } from 'node:fs';
import { INTEL } from '../lib/intel/index.js';
import { secondOpinion, _reset, spentUsd } from '../lib/intel/second-opinion.js';
import { buyerConfigured, makeBuyer } from '../lib/telegraph.js';

if (!buyerConfigured()) { console.error('set EVM_PRIVATE_KEY in the environment (node --env-file=.env.buyer ...)'); process.exit(2); }
const rounds = Number(process.argv.includes('--rounds') ? process.argv[process.argv.indexOf('--rounds') + 1] : 1);
const cases = [
  ['stable', { asset: 'USDC' }], ['stable', { asset: 'USDT' }], ['stable', { asset: 'DAI' }],
  ['rails', { amount: '5000', recipients: '20', chains: 'ethereum,base,arbitrum,optimism,polygon,bsc' }],
  ['staking', { kind: 'ethereum', validator: '400000' }], ['staking', { kind: 'ethereum', validator: '1200000' }],
  ['infra', { url: 'https://example.com' }], ['infra', { url: 'https://ethereum.org' }],
].slice(0, rounds > 1 ? 8 : 8);

const rows = [];
for (const [module, q] of cases) {
  _reset();
  const result = await INTEL[module].run(q);
  const t = await secondOpinion(module, result, { buyer: makeBuyer({ budgetUsd: 0.02 }) });
  rows.push({ module, input: q, ...t });
  const show = (v) => (typeof v === 'number' ? Number(v.toPrecision(6)) : v);
  console.log(`${module.padEnd(8)} ${JSON.stringify(q).slice(0, 48).padEnd(48)} ${String(t.status).padEnd(10)} ${t.miner ? `${t.miner.slug} (#${t.miner.id}, rank ${t.miner.rank})`.padEnd(40) : ''.padEnd(40)} mine ${show(t.measured)} bought ${show(t.answer)} cost ${t.cost_usd ?? '-'} verified ${t.signal_verified ?? '-'}`);
}
// Every purchase counts, including one whose answer had no usable figure and was skipped for the next miner.
const bought = rows.flatMap((r) => (r.tried || []).filter((x) => x.bought));
const used = rows.filter((r) => r.signal_hash);
const out = { at: new Date().toISOString(), node: 'https://devnode.telegraphprotocol.com', purchases: bought.length, cost_usd: Number(bought.reduce((s, x) => s + x.cost_usd, 0).toFixed(2)), answers_used: used.length, verified_by_node: used.filter((r) => r.signal_verified).length, rows };
mkdirSync(new URL('../evidence/', import.meta.url), { recursive: true });
const file = new URL(`../evidence/second-opinion-${out.at.replace(/[:.]/g, '-')}.json`, import.meta.url);
writeFileSync(file, `${JSON.stringify(out, null, 1)}\n`);
console.log(`\n${out.purchases} purchases, $${out.cost_usd}, ${out.answers_used} answers used, ${out.verified_by_node} verified by the node. Verdicts:`, JSON.stringify(rows.reduce((m, r) => ({ ...m, [r.status]: (m[r.status] || 0) + 1 }), {})));
console.log('saved', file.pathname.replace(/^.*\/evidence\//, 'evidence/'));
