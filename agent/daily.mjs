// The daily agent: each morning, check what is due, buy the intelligence a sale needs, decide and draft. Never signs.
//   node agent/daily.mjs --backup paydate-backup.json                 plans and team from a Paydate backup file
//   node agent/daily.mjs --link 'https://paydate.vercel.app/today#share=…'
// Options: --date YYYY-MM-DD (default today, UTC), --drafts (build the unsigned swaps), --payout (draft the payday payout
// when payday is today or tomorrow), --net (buy depth from Telegraph, needs EVM_PRIVATE_KEY), --max N (cents, default 10),
// --evidence (also write a public receipt without drafts to evidence/).
// Run it from cron: 0 6 * * * cd /srv/paydate && node --env-file=.env.buyer agent/daily.mjs --backup b.json --drafts --net
// With PAYDATE_WEBHOOK_URL set it posts the summary to Discord (or Slack with PAYDATE_WEBHOOK_KIND=slack).
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import * as jup from '../lib/jupiter.js';
import * as sol from '../lib/solana.js';
import { routePools } from '../lib/routes.js';
import { depthFor } from '../lib/depth.js';
import { draftSwap } from '../lib/draft.js';
import { buildPayout } from '../lib/payout.js';
import { makeBuyer, buyerConfigured } from '../lib/telegraph.js';
import { MODULES } from '../lib/miners/index.js';
import { dueSales, decideSale, quoteCost, depthCap, runSummary } from '../lib/agent.js';
import { cleanPlan } from '../web/js/store.js';
import { cleanTeam, payoutRecipients } from '../web/js/payroll.js';
import { decodeShare, sharedPayload } from '../web/js/share.js';
import { DEMO_VAULT } from '../web/js/demo.js';

const args = process.argv.slice(2);
const opt = (k) => (args.includes(k) ? args[args.indexOf(k) + 1] : undefined);
const flag = (k) => args.includes(k);
const date = /^\d{4}-\d{2}-\d{2}$/.test(opt('--date') || '') ? opt('--date') : new Date().toISOString().slice(0, 10);
const tomorrow = new Date(Date.parse(`${date}T00:00:00Z`) + 86400000).toISOString().slice(0, 10);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const raw = (usd, price, decimals) => BigInt(Math.max(1, Math.floor((usd / price) * 10 ** decimals))).toString();

async function loadInput() {
  if (opt('--backup')) {
    const doc = JSON.parse(readFileSync(opt('--backup'), 'utf8'));
    if (doc.app !== 'paydate' || !doc.data) throw new Error('that file is not a Paydate backup');
    return { plans: (doc.data.plans || []).map(cleanPlan).filter(Boolean), team: cleanTeam(doc.data.team) };
  }
  if (opt('--link')) {
    const payload = sharedPayload(new URL(opt('--link')).hash);
    const doc = await decodeShare(payload);
    const plan = cleanPlan(doc.plan);
    if (!plan) throw new Error('the link does not hold a plan');
    return { plans: [plan], team: cleanTeam({}) };
  }
  throw new Error('give --backup <file> or --link <share link>');
}

/** Quote cost at the sale's size against a tiny sale, both now. */
async function costNow(mint, decimals, price, usd) {
  const refUsd = Math.max(10, Math.min(100, usd * 0.02));
  const [ref, big] = await Promise.all([jup.quoteToUsdc(mint, raw(refUsd, price, decimals)), jup.quoteToUsdc(mint, raw(usd, price, decimals))]);
  if (ref.noRoute || big.noRoute) return null;
  return quoteCost({ inUsd: refUsd, outUsd: ref.outUsd }, { inUsd: usd, outUsd: big.outUsd });
}

async function holdingUsd(vault, mint, price) {
  if (vault === DEMO_VAULT) return null; // the sample vault holds nothing; its balances are made up
  // A failed read throws: the sale is retried or held as "could not check", never reported as an empty vault.
  const b = await sol.tokenBalance(vault, mint);
  let units = b.ui ?? 0;
  if (mint === sol.WSOL) units += Math.max(0, (await sol.nativeBalance(vault)).sol - 0.05); // keep SOL for fees and rent
  return units * price;
}

async function main() {
  const { plans, team } = await loadInput();
  const buyer = flag('--net') ? (buyerConfigured() ? makeBuyer({ budgetUsd: (Number(opt('--max')) || 10) * 0.01 + 1e-6 }) : null) : null;
  if (flag('--net') && !buyer) console.log('note: --net needs EVM_PRIVATE_KEY in the environment; reading depth from chain only');
  const run = { date, at: new Date().toISOString(), buyer: buyer?.address ?? null, plans: [], purchases: 0, spentUsd: 0 };
  for (const plan of plans) {
    const due = dueSales(plan, date);
    const isPayday = plan.payday === date || plan.payday === tomorrow;
    if (!due.length && !isPayday) continue;
    const out = { payday: plan.payday, vault: plan.vault, sample: plan.vault === DEMO_VAULT, sales: [], payout: null };
    for (const s of due) {
      let row;
      // Jupiter's public API rate-limits bursts. The agent runs once a day, so it can afford to wait and try again.
      for (let attempt = 0; attempt < 3; attempt++) {
        row = await checkSale(plan, s, buyer);
        if (!row.retry) break;
        await sleep(10_000 * (attempt + 1));
      }
      delete row.retry;
      out.sales.push(row);
      console.log(`${s.date} ${s.symbol.padEnd(8)} planned $${Math.round(s.usd).toLocaleString()} -> ${row.decision.action} $${Math.round(row.decision.usd).toLocaleString()} | ${row.decision.reasons.join(' ')}`);
      await sleep(3000);
    }
    if (flag('--payout') && isPayday) {
      const members = out.sample ? null : team.members;
      if (!members?.length) out.payout = { ok: false, error: out.sample ? 'Sample plan: payouts are drafted on the Today page.' : 'No team in the backup, so there is no payout to draft.' };
      else {
        try {
          const p = await buildPayout({ vault: plan.vault, recipients: payoutRecipients(members), memo: `Paydate payroll ${plan.payday}` });
          out.payout = { ok: true, totalUsdc: p.totalUsdc, people: p.people, drafts: p.drafts.length, simulated: p.checks.allSimulated, messages: p.drafts.map((d) => d.messageBase58), warnings: p.warnings };
        } catch (e) { out.payout = { ok: false, error: e.message }; }
      }
    }
    run.plans.push(out);
  }
  return finish(run, buyer);
}

/** Read everything one sale needs, then decide. {retry:true} when a rate limit got in the way. */
async function checkSale(plan, s, buyer) {
  const row = { date: s.date, symbol: s.symbol, mint: s.mint, plannedUsd: s.usd };
  try {
    const px = (await jup.prices([s.mint])).get(s.mint)?.usd;
    if (!px) throw new Error('no price');
    row.priceUsd = px;
    row.costNow = await costNow(s.mint, s.decimals, px, s.usd);
    row.holdingUsd = await holdingUsd(plan.vault, s.mint, px);
    await sleep(1000);
    const routes = await routePools(s.mint, raw(s.usd, px, s.decimals)).catch(() => []);
    row.routes = [];
    for (const r of routes.filter((x) => x.share >= 0.15).slice(0, 3)) {
      const d = await depthFor(r.pool, { buyer });
      row.routes.push({ pool: r.pool, venue: r.venue, share: r.share, trustedUsd: d.trustedUsd, coverage: d.coverage, purchases: (d.purchases || []).map((p) => ({ minerId: p.minerId, ok: p.ok, answerUsd: p.answerUsd ?? null, verdict: p.judgement?.verdict ?? null, signalHash: p.signalHash ?? null, error: p.error ?? null })) });
      await sleep(500);
    }
    row.depthCapUsd = depthCap(row.routes);
    // Two independent price indexes. A gap over 5% makes the price miner refuse, and the agent holds the sale.
    row.priceVerdict = await MODULES.price.answer({ symbol: s.mint }).then(() => 'agrees', (e) => (e.code === 'sources_disagree' ? 'disagrees' : null));
    row.decision = decideSale({ sale: s, costLimit: plan.costPct / 100, costNow: row.costNow, depthCapUsd: row.depthCapUsd, holdingUsd: row.holdingUsd, priceVerdict: row.priceVerdict });
    if (flag('--drafts') && row.decision.action !== 'hold') {
      await sleep(1500);
      const d = await draftSwap({ vault: plan.vault, mint: s.mint, rawAmount: raw(row.decision.usd, px, s.decimals) });
      row.draft = { messageBase58: d.messageBase58, expectedUsdc: d.expectedUsdc, minUsdc: d.minUsdc, route: d.route, priceImpactPct: d.priceImpactPct };
    }
  } catch (e) {
    if (/\b429\b|rate/i.test(String(e.message))) return { ...row, retry: true };
    row.decision = { action: 'hold', usd: 0, reasons: [`Could not check ${s.symbol} right now (${String(e.message).slice(0, 80)}). Nothing drafted.`] };
  }
  if (!row.decision) row.decision = { action: 'hold', usd: 0, reasons: [`Could not check ${s.symbol} right now. Nothing drafted.`] };
  return row;
}

async function finish(run, buyer) {
  run.spentUsd = buyer?.spentUsd ?? 0;
  run.purchases = run.plans.flatMap((p) => p.sales.flatMap((s) => (s.routes || []).flatMap((r) => r.purchases))).filter((x) => x.ok).length;
  const text = runSummary(run);
  console.log(`\n${text}`);
  const stamp = run.at.replace(/[:.]/g, '-');
  mkdirSync(new URL('../private/agent/', import.meta.url), { recursive: true });
  writeFileSync(new URL(`../private/agent/run-${stamp}.json`, import.meta.url), JSON.stringify(run, null, 1));
  console.log(`saved private/agent/run-${stamp}.json (drafts included, git-ignored)`);
  if (flag('--evidence')) {
    const pub = { ...run, plans: run.plans.map((p) => ({ ...p, sales: p.sales.map(({ draft, ...s }) => ({ ...s, drafted: Boolean(draft) })), payout: p.payout ? { ...p.payout, messages: undefined } : null })) };
    mkdirSync(new URL('../evidence/', import.meta.url), { recursive: true });
    writeFileSync(new URL(`../evidence/agent-run-${stamp}.json`, import.meta.url), JSON.stringify(pub, null, 1));
    console.log(`saved evidence/agent-run-${stamp}.json`);
  }
  const hook = process.env.PAYDATE_WEBHOOK_URL;
  if (hook && /^https:\/\//.test(hook)) {
    const body = process.env.PAYDATE_WEBHOOK_KIND === 'slack' ? { text: text } : { content: text.slice(0, 1900) };
    const r = await fetch(hook, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).catch((e) => ({ ok: false, status: e.message }));
    console.log(`webhook: ${r.ok ? 'sent' : `failed (${r.status})`}`);
  }
}

main().catch((e) => { console.error(`daily agent: ${e.message}`); process.exit(1); });
