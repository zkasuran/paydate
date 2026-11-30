// Buy an answer for each case from Telegraph, read the same fact independently with Paydate's own miner code, and score
// the answer with the intent's profile (web/js/score.js).
//   node --env-file=.env.buyer agent/benchmark.mjs [pools.json] [--max 12]                 depth, the original run
//   node --env-file=.env.buyer agent/benchmark.mjs --intent balance --max 5                any capability or intent
//   node --env-file=.env.buyer agent/benchmark.mjs --intent tx --miner 7420317             one miner directly
// Cases: agent/cases/<capability>.json ([{name, params}]), or agent/pools.json for depth.
// Writes evidence/benchmark-<...>.json. Spends at most --max cents of test USDC (default 12 purchases, $0.12).
import { mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { makeBuyer, verifySignal, INTENT } from '../lib/telegraph.js';
import { measurePool } from '../lib/measure.js';
import { resolvePool } from '../lib/resolve.js';
import { judge, judgeIntent, PROFILES } from '../web/js/score.js';
import { byName, byIntent } from '../web/js/catalog.js';
import { MODULES } from '../lib/miners/index.js';

const args = process.argv.slice(2);
const opt = (k) => (args.includes(k) ? args[args.indexOf(k) + 1] : undefined);
const minerId = opt('--miner');
const max = Number(opt('--max')) || 12;
const cap = byName[opt('--intent')] || byIntent[opt('--intent')] || byName.liquidity;
const intent = cap.intent;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const buyer = makeBuyer({ budgetUsd: max * 0.01 + 1e-6 });
const out = `evidence/benchmark-${intent === INTENT ? '' : `${cap.name}-`}${minerId ? 'miner' + minerId + '-' : 'routed-'}${new Date().toISOString().replace(/[:.]/g, '-')}.json`;

if (intent === INTENT) {
  // The original depth run, kept in its own shape so the evidence page and the README numbers stay comparable.
  const file = args.find((a) => a.endsWith('.json')) || new URL('./pools.json', import.meta.url).pathname;
  const pools = JSON.parse(readFileSync(file, 'utf8')).slice(0, max);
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
  save({ at: new Date().toISOString(), buyer: buyer.address, intent: INTENT, minerId: minerId ?? 'routed', spentUsd: buyer.spentUsd, rows });
} else {
  const casesFile = new URL(`./cases/${cap.name}.json`, import.meta.url);
  if (!existsSync(casesFile)) { console.error(`no cases file agent/cases/${cap.name}.json`); process.exit(2); }
  const cases = JSON.parse(readFileSync(casesFile, 'utf8')).slice(0, max);
  const field = PROFILES[intent].field;
  const rows = [];
  for (const c of cases) {
    const row = { name: c.name, params: c.params };
    try {
      const a = await MODULES[cap.name].answer(c.params, cap.name === 'liquidity' ? { measurePool, resolvePool, cached: (_k, _t, f) => f() } : undefined);
      row.reference = cap.kind === 'tx' ? { status: a.status, block_number: a.block_number } : a[field];
      row.referenceDetail = { slot: a.slot ?? null, as_of: a.as_of ?? null, source: a.source ?? null };
    } catch (e) { row.referenceError = `${e.code || 'error'}: ${e.message}`; }
    await sleep(600);
    try {
      const r = await buyer.ask(intent, c.params, { minerId });
      const result = r.body?.result || {};
      const answer = cap.kind === 'tx' ? { status: result.status ?? null, block_number: result.block_number ?? null } : result[field] ?? null;
      row.purchase = { ok: r.ok, status: r.status, ms: r.ms, costUsd: r.body?.cost_usd ?? null, minerId: r.body?.miner_id ?? null, minerName: r.body?.miner_name ?? null, signalHash: r.body?.signal_hash ?? null, answer, fieldStatus: r.body?.field_status ?? null, error: r.ok ? null : (r.body?.reason || r.body?.error || null) };
      if (r.ok && r.body?.signal_hash) row.signal = await verifySignal(r.body.signal_hash);
      if (row.reference != null && answer != null) row.judgement = judgeIntent(intent, answer, row.reference);
    } catch (e) { row.purchaseError = e.message; if (e.code === 'budget') { rows.push(row); break; } }
    rows.push(row);
    const j = row.judgement;
    console.log(`${(c.name || '').padEnd(30)} reference ${JSON.stringify(row.reference ?? row.referenceError).slice(0, 40)}`.padEnd(80), `bought ${JSON.stringify(row.purchase?.answer ?? row.purchase?.error ?? row.purchaseError ?? 'none').slice(0, 40)}`.padEnd(50), j ? `${j.verdict} (score ${j.score})` : '', row.purchase?.minerName ? `| ${row.purchase.minerName}` : '');
    await sleep(800);
  }
  save({ at: new Date().toISOString(), buyer: buyer.address, intent, capability: cap.name, minerId: minerId ?? 'routed', spentUsd: buyer.spentUsd, rows });
}

function save(doc) {
  mkdirSync('evidence', { recursive: true });
  writeFileSync(out, JSON.stringify(doc, null, 1));
  const done = doc.rows.filter((r) => r.judgement);
  const by = (v) => done.filter((r) => r.judgement.verdict === v).length;
  console.log(`\n${doc.rows.length} cases, ${done.length} scored: agrees ${by('agrees')}, loose ${by('loose')}, disagrees ${by('disagrees')}, spent $${buyer.spentUsd.toFixed(2)}\nsaved ${out}`);
}
