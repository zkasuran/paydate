// Buy a depth answer for each pool from Telegraph, measure the pool independently from chain, and score the answer.
//   node --env-file=.env.buyer agent/benchmark.mjs [pools.json] [--max 12]
// Writes evidence/benchmark-<time>.json. Spends at most --max cents of test USDC (default 12 purchases, $0.12).
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { makeBuyer, verifySignal, INTENT } from '../lib/telegraph.js';
import { measurePool } from '../lib/measure.js';
import { judge } from '../web/js/score.js';

const args = process.argv.slice(2);
const minerIdx = args.indexOf('--miner');
const minerId = minerIdx >= 0 ? args[minerIdx + 1] : undefined;
const maxIdx = args.indexOf('--max');
const max = maxIdx >= 0 ? Number(args[maxIdx + 1]) : 12;
const file = args.find((a) => a.endsWith('.json')) || new URL('./pools.json', import.meta.url).pathname;
const pools = JSON.parse(readFileSync(file, 'utf8')).slice(0, max);
const buyer = makeBuyer({ budgetUsd: max * 0.01 + 1e-6 });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const rows = [];
for (const p of pools) {
  const row = { name: p.name, pool: p.pool };
  try {
    const m = await measurePool(p.pool);
    row.measured = { liquidity_usd: m.liquidity_usd, venue: m.venue, slot: m.slot, balance_skew: m.balance_skew };
  } catch (e) { row.measureError = e.message; }
  await sleep(600);
  try {
    const r = await buyer.ask(INTENT, { pool: p.pool, chain: 'solana' }, { minerId });
    row.purchase = { ok: r.ok, status: r.status, ms: r.ms, costUsd: r.body?.cost_usd ?? null, minerId: r.body?.miner_id ?? null, minerName: r.body?.miner_name ?? null, signalHash: r.body?.signal_hash ?? null, answerUsd: r.body?.result?.liquidity_usd ?? null, fieldStatus: r.body?.result ? r.body.field_status : null, error: r.ok ? null : (r.body?.reason || r.body?.error || null) };
    if (r.ok && r.body?.signal_hash) row.signal = await verifySignal(r.body.signal_hash);
    if (row.measured && row.purchase.answerUsd) row.judgement = judge({ answerUsd: row.purchase.answerUsd, measuredUsd: row.measured.liquidity_usd });
  } catch (e) { row.purchaseError = e.message; if (e.code === 'budget') { rows.push(row); break; } }
  rows.push(row);
  const j = row.judgement;
  console.log(`${(p.name || '').padEnd(22)} measured ${row.measured ? '$' + Math.round(row.measured.liquidity_usd).toLocaleString() : 'n/a'}`.padEnd(48), `bought ${row.purchase?.answerUsd != null ? '$' + Number(row.purchase.answerUsd).toLocaleString() : (row.purchase?.error || 'none')}`.padEnd(34), j ? `${j.verdict} (${j.ratio.toFixed(2)}x, score ${j.score})` : '', row.purchase?.minerName ? `| ${row.purchase.minerName}` : '');
  await sleep(800);
}
mkdirSync('evidence', { recursive: true });
const out = `evidence/benchmark-${minerId ? 'miner' + minerId + '-' : 'routed-'}${new Date().toISOString().replace(/[:.]/g, '-')}.json`;
writeFileSync(out, JSON.stringify({ at: new Date().toISOString(), buyer: buyer.address, intent: INTENT, minerId: minerId ?? 'routed', spentUsd: buyer.spentUsd, rows }, null, 1));
const done = rows.filter((r) => r.judgement);
const by = (v) => done.filter((r) => r.judgement.verdict === v).length;
console.log(`\n${rows.length} pools, ${done.length} scored: agrees ${by('agrees')}, loose ${by('loose')}, disagrees ${by('disagrees')}, spent $${buyer.spentUsd.toFixed(2)}\nsaved ${out}`);
