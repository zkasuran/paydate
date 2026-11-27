// Collect saved purchases into one public file for the Evidence page. Reads evidence/*.json, writes web/evidence/.
import { readdirSync, readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';

const dir = new URL('../evidence/', import.meta.url);
const out = new URL('../web/evidence/', import.meta.url);
mkdirSync(out, { recursive: true });
const runs = readdirSync(dir).filter((f) => /^benchmark-.*\.json$/.test(f)).sort().map((f) => JSON.parse(readFileSync(new URL(f, dir), 'utf8')));
const escrow = JSON.parse(readFileSync(new URL('escrow.json', dir), 'utf8'));
const isRouted = (r) => !r.minerId || r.minerId === 'routed';

const summarize = (r) => {
  const done = r.rows.filter((x) => x.judgement);
  return {
    label: isRouted(r) ? 'Router default (the node picks)' : `Miner ${r.minerId} chosen directly`,
    minerId: isRouted(r) ? 'routed' : String(r.minerId),
    minerName: r.rows.find((x) => x.purchase?.minerName)?.purchase.minerName ?? null,
    at: r.at, purchases: r.rows.filter((x) => x.purchase?.ok).length, spentUsd: Number(r.spentUsd.toFixed(2)),
    agrees: done.filter((x) => x.judgement.verdict === 'agrees').length, scored: done.length,
    rows: r.rows.map((x) => ({ name: x.name, pool: x.pool, measuredUsd: x.measured?.liquidity_usd ?? null, venue: x.measured?.venue ?? null, answerUsd: x.purchase?.answerUsd ?? null, verdict: x.judgement?.verdict ?? null, ratio: x.judgement?.ratio ?? null, score: x.judgement?.score ?? null, signalHash: x.purchase?.signalHash ?? null, signalVerified: x.signal?.verified ?? null, costUsd: x.purchase?.costUsd ?? null })),
  };
};
const doc = { generatedAt: new Date().toISOString(), intent: 'LIQUIDITY_DEPTH_VERIFY_GENERAL', escrow, runs: runs.map(summarize), totals: { purchases: runs.reduce((t, r) => t + r.rows.filter((x) => x.purchase?.ok).length, 0), spentUsd: Number(runs.reduce((t, r) => t + r.spentUsd, 0).toFixed(2)) } };
if (existsSync(new URL('../evaluator/pairs.summary.json', import.meta.url))) doc.pairs = JSON.parse(readFileSync(new URL('../evaluator/pairs.summary.json', import.meta.url), 'utf8'));
writeFileSync(new URL('index.json', out), JSON.stringify(doc, null, 1));
// The evaluation rows are never copied into web/: half of an evaluation pool is a hidden test set.
console.log(`evidence: ${doc.runs.length} runs, ${doc.totals.purchases} purchases, $${doc.totals.spentUsd} test USDC`);
