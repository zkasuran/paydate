// Collect saved purchases into one public file for the Evidence page. Reads evidence/*.json, writes web/evidence/.
// Depth runs keep their original shape (runs). Runs for the other intents go to intentRuns.
import { readdirSync, readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';

const DEPTH = 'LIQUIDITY_DEPTH_VERIFY_GENERAL';
const dir = new URL('../evidence/', import.meta.url);
const out = new URL('../web/evidence/', import.meta.url);
mkdirSync(out, { recursive: true });
const all = readdirSync(dir).filter((f) => /^benchmark-.*\.json$/.test(f)).sort().map((f) => JSON.parse(readFileSync(new URL(f, dir), 'utf8')));
const runs = all.filter((r) => !r.intent || r.intent === DEPTH);
const others = all.filter((r) => r.intent && r.intent !== DEPTH);
const escrow = JSON.parse(readFileSync(new URL('escrow.json', dir), 'utf8'));
const isRouted = (r) => !r.minerId || r.minerId === 'routed';
const paid = (r) => r.rows.filter((x) => x.purchase?.ok).length;

const summarize = (r) => {
  const done = r.rows.filter((x) => x.judgement);
  return {
    label: isRouted(r) ? 'Router default (the node picks)' : `Miner ${r.minerId} chosen directly`,
    minerId: isRouted(r) ? 'routed' : String(r.minerId),
    minerName: r.rows.find((x) => x.purchase?.minerName)?.purchase.minerName ?? null,
    at: r.at, purchases: paid(r), spentUsd: Number(r.spentUsd.toFixed(2)),
    agrees: done.filter((x) => x.judgement.verdict === 'agrees').length, scored: done.length,
    rows: r.rows.map((x) => ({ name: x.name, pool: x.pool, measuredUsd: x.measured?.liquidity_usd ?? null, venue: x.measured?.venue ?? null, answerUsd: x.purchase?.answerUsd ?? null, verdict: x.judgement?.verdict ?? null, ratio: x.judgement?.ratio ?? null, score: x.judgement?.score ?? null, signalHash: x.purchase?.signalHash ?? null, signalVerified: x.signal?.verified ?? null, costUsd: x.purchase?.costUsd ?? null })),
  };
};

const summarizeIntent = (r) => {
  const done = r.rows.filter((x) => x.judgement);
  return {
    intent: r.intent, capability: r.capability ?? null,
    label: isRouted(r) ? 'Router default (the node picks)' : `Miner ${r.minerId} chosen directly`,
    minerId: isRouted(r) ? 'routed' : String(r.minerId),
    minerNames: [...new Set(r.rows.map((x) => x.purchase?.minerName).filter(Boolean))],
    at: r.at, purchases: paid(r), spentUsd: Number(r.spentUsd.toFixed(2)),
    agrees: done.filter((x) => x.judgement.verdict === 'agrees').length, scored: done.length,
    rows: r.rows.map((x) => ({ name: x.name, reference: x.reference ?? null, answer: x.purchase?.answer ?? null, error: x.purchase?.error ?? x.purchaseError ?? null, verdict: x.judgement?.verdict ?? null, score: x.judgement?.score ?? null, reason: x.judgement?.reason ?? null, minerName: x.purchase?.minerName ?? null, signalHash: x.purchase?.signalHash ?? null, signalVerified: x.signal?.verified ?? null, costUsd: x.purchase?.costUsd ?? null })),
  };
};

const doc = {
  generatedAt: new Date().toISOString(), intent: DEPTH, escrow, runs: runs.map(summarize), intentRuns: others.map(summarizeIntent),
  totals: { purchases: all.reduce((t, r) => t + paid(r), 0), spentUsd: Number(all.reduce((t, r) => t + r.spentUsd, 0).toFixed(2)), intents: [...new Set(all.map((r) => r.intent || DEPTH))] },
};
if (existsSync(new URL('../evaluator/pairs.summary.json', import.meta.url))) doc.pairs = JSON.parse(readFileSync(new URL('../evaluator/pairs.summary.json', import.meta.url), 'utf8'));
// Per-intent summaries of the evaluation material built by evaluator/build.mjs. Counts only.
const sumDir = new URL('../evaluator/summaries/', import.meta.url);
if (existsSync(sumDir)) doc.material = readdirSync(sumDir).filter((f) => f.endsWith('.json')).sort().map((f) => JSON.parse(readFileSync(new URL(f, sumDir), 'utf8')));
// Upload receipts for those summaries (counts and states, no rows).
doc.uploads = readdirSync(dir).filter((f) => /^evalpool-upload.*\.json$/.test(f)).sort().map((f) => { const u = JSON.parse(readFileSync(new URL(f, dir), 'utf8')); return { intent: u.intent, at: u.at, http: u.http, received: u.response?.received ?? null, accepted: u.response?.accepted ?? null, rejected: u.response?.rejected ?? null, duplicate: u.response?.duplicate ?? null }; });
writeFileSync(new URL('index.json', out), JSON.stringify(doc, null, 1));
// The evaluation rows are never copied into web/: half of an evaluation pool is a hidden test set.
console.log(`evidence: ${doc.runs.length} depth runs, ${doc.intentRuns.length} other runs, ${doc.totals.purchases} purchases, $${doc.totals.spentUsd} test USDC, ${doc.material?.length ?? 0} material summaries, ${doc.uploads.length} uploads`);
