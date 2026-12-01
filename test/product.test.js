import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { encode, decode, isAddress, isSignature } from '../web/js/b58.js';
import { toBase58 } from '../lib/pools.js';
import { cell, toCsv, parseCsv } from '../web/js/csv.js';
import { checkMember, cleanTeam, paydays, cycleDays, describeSchedule, teamTotal, parseRoster, rosterCsv, payoutRecipients, SAMPLE_TEAM, parseAmount } from '../web/js/payroll.js';
import { runway, describeRunway } from '../web/js/runway.js';
import { exitDays, gradeDays, riskFlags, readyShare } from '../web/js/risk.js';
import { planCsv, salesCsv, payoutsCsv, planIcs, governanceMemo, todayText } from '../web/js/exporters.js';
import { encodeShare, decodeShare, shareLink, sharedPayload } from '../web/js/share.js';
import { confirmPayout, USDC } from '../web/js/confirm.js';
import { saleSlippage, planStats, remainingUsd } from '../web/js/execution.js';
import { weightedMedian, summarizePairs } from '../lib/dexscreener.js';
import { dueSales, decideSale, quoteCost, depthCap, runSummary } from '../lib/agent.js';

const key = () => encode(randomBytes(32));

test('browser base58 agrees with the server and is strict about length', () => {
  for (let i = 0; i < 50; i++) { const b = randomBytes(32); assert.equal(encode(b), toBase58(b)); assert.deepEqual(Buffer.from(decode(encode(b))), b); }
  assert.equal(isAddress('11111111111111111111111111111111'), true);
  assert.equal(isAddress(encode(randomBytes(33))), false);
  assert.equal(isAddress('0OIl'), false);
  assert.equal(isSignature(encode(randomBytes(64))), true);
  assert.equal(isSignature(encode(randomBytes(32))), false);
});

test('CSV quotes what needs quoting, guards formulas and reads its own output back', () => {
  assert.equal(cell('a,b'), '"a,b"');
  assert.equal(cell('say "hi"'), '"say ""hi"""');
  assert.equal(cell('=SUM(A1)'), "'=SUM(A1)");
  const text = toCsv(['name', 'note'], [['Ada, Lovelace', 'line\nbreak'], ['Bo', '=1+1']]);
  assert.deepEqual(parseCsv(text), [['name', 'note'], ['Ada, Lovelace', 'line\nbreak'], ['Bo', "'=1+1"]]);
  assert.deepEqual(parseCsv('a;b\n1;2\n\n'), [['a', 'b'], ['1', '2']]);
});

test('members are validated and de-duplicated by wallet', () => {
  const w = key();
  assert.equal(checkMember({ name: 'Ada', wallet: w, usd: '$7,000.50' }).member.usd, 7000.5);
  assert.match(checkMember({ name: 'Ada', wallet: 'nope', usd: 1 }).error, /not a Solana address/);
  assert.match(checkMember({ name: 'Ada', wallet: w, usd: 0 }).error, /at least/);
  assert.equal(checkMember({ name: 'Ada', wallet: w, usd: 1, active: 'paused' }).member.active, false);
  const t = cleanTeam({ members: [{ name: 'A', wallet: w, usd: 1 }, { name: 'B', wallet: w, usd: 2 }, { name: 'C', wallet: 'x', usd: 3 }] });
  assert.equal(t.members.length, 1);
  assert.equal(parseAmount('5000 USDC'), 5000);
  assert.equal(teamTotal(cleanTeam(SAMPLE_TEAM).members), 300000);
  assert.ok(cleanTeam(SAMPLE_TEAM).members.every((m) => isAddress(m.wallet)));
});

test('paydays: monthly on a day, or every few weeks from an anchor', () => {
  assert.deepEqual(paydays({ kind: 'monthly', day: 1 }, '2026-11-30', 3), ['2026-12-01', '2027-01-01', '2027-02-01']);
  assert.deepEqual(paydays({ kind: 'monthly', day: 30 }, '2026-12-15', 2), ['2026-12-28', '2027-01-28']); // day capped at 28
  assert.deepEqual(paydays({ kind: 'monthly', day: 1 }, '2026-12-01', 1), ['2026-12-01']);
  assert.deepEqual(paydays({ kind: 'monthly', day: 1 }, '2026-12-01', 1, { inclusive: false }), ['2027-01-01']);
  assert.deepEqual(paydays({ kind: 'weeks', every: 2, anchor: '2026-11-06' }, '2026-11-30', 3), ['2026-12-04', '2026-12-18', '2027-01-01']);
  assert.deepEqual(paydays({ kind: 'weeks', every: 2, anchor: '2027-03-05' }, '2026-11-30', 1), ['2026-12-11']); // works backwards from a future anchor: Mar 5 less 12 weeks
  assert.equal(cycleDays({ kind: 'weeks', every: 2 }), 14);
  assert.match(describeSchedule({ kind: 'monthly', day: 2 }), /2nd of each month/);
});

test('a pasted roster is read with or without a header, and bad lines are reported', () => {
  const a = key();
  const b = key();
  const withHeader = parseRoster(`Wallet,Name,USDC\n${a},Ada,7000\n${b},Bo,"1,500"\nnope,Cy,10`);
  assert.equal(withHeader.members.length, 2);
  assert.equal(withHeader.members[1].usd, 1500);
  assert.match(withHeader.errors[0], /Line 4/);
  const bare = parseRoster(`Ada, ${a}, 7000\nBo, ${b}, 1500`);
  assert.deepEqual(bare.members.map((m) => m.name), ['Ada', 'Bo']);
  const dup = parseRoster(`Ada, ${a}, 7000`, [{ wallet: a }]);
  assert.match(dup.errors[0], /already on the team/);
  assert.equal(parseRoster(rosterCsv(bare.members)).members.length, 2);
  assert.deepEqual(payoutRecipients(bare.members)[0], { name: 'Ada', wallet: a, amount: 7000 });
});

// A deep and a thin token, as the ladder measures them.
const deep = [[100, 0], [10_000, 0.0002], [100_000, 0.0008], [500_000, 0.003], [2_000_000, 0.012]].map(([usd, cost]) => ({ usd, cost }));
const thin = [[100, 0], [5_000, 0.001], [25_000, 0.006], [100_000, 0.03]].map(([usd, cost]) => ({ usd, cost }));
const assets = [
  { mint: 'AAA', symbol: 'AAA', valueUsd: 2_000_000, curve: deep, volClass: 'volatile', status: 'ok' },
  { mint: 'BBB', symbol: 'BBB', valueUsd: 400_000, curve: thin, volClass: 'volatile', status: 'ok' },
];

test('runway: counts the paydays funded and stops for the right reason', () => {
  const r = runway({ assets, usdcUsd: 50_000, payrollUsd: 200_000, costLimit: 0.01 });
  assert.ok(r.funded >= 10 && r.funded <= 12, `funded ${r.funded}`);
  assert.equal(r.stop.reason, 'empty');
  assert.ok(r.cycles[0].fromUsdc === 50_000);
  assert.ok(r.totalCostUsd > 0);
  const falling = runway({ assets, usdcUsd: 0, payrollUsd: 200_000, costLimit: 0.01, drop: 0.6 });
  assert.ok(falling.funded < r.funded);
  const reserved = runway({ assets, usdcUsd: 0, payrollUsd: 200_000, costLimit: 0.01, reservePct: 0.5 });
  assert.ok(reserved.funded <= Math.ceil(r.funded / 2));
  const tooBig = runway({ assets, usdcUsd: 0, payrollUsd: 1_900_000, costLimit: 0.001 });
  assert.equal(tooBig.stop.reason, 'depth');
  assert.equal(tooBig.funded, 0);
  assert.equal(runway({ assets, payrollUsd: 0 }).funded, Infinity);
  assert.match(describeRunway(r), /Funds \d+ paydays/);
  assert.match(describeRunway(tooBig), /^Cannot fund the next payday: the market cannot absorb/);
  assert.equal(describeRunway({ funded: 1, months: 7 / 30.44, stop: { cycle: 2, reason: 'empty' } }, { cycleDays: 7 }), 'Funds 1 payday (about 1 week). At payday 2 the sellable holdings run out.');
});

test('exit days and grades follow the cost limit and depth', () => {
  assert.equal(exitDays({ valueUsd: 100_000, curve: deep, costLimit: 0.005 }), 1);
  const slow = exitDays({ valueUsd: 400_000, curve: thin, costLimit: 0.005 });
  assert.ok(slow > 10);
  assert.ok(exitDays({ valueUsd: 400_000, curve: thin, costLimit: 0.005, stress: 3 }) > slow);
  assert.equal(exitDays({ valueUsd: 1, curve: [{ usd: 100, cost: 0.02 }, { usd: 200, cost: 0.03 }], costLimit: 0.005 }), null);
  assert.equal(exitDays({ valueUsd: 100_000, curve: deep, costLimit: 0.005, participationCapUsd: 10_000 }), 10);
  assert.deepEqual([1, 7, 30, 90, 91, null].map(gradeDays), ['A', 'B', 'C', 'D', 'E', 'E']);
  assert.ok(readyShare(assets) > 0.8);
});

test('risk flags name concentration, supply share, price disagreement and thin organic volume', () => {
  const t = { totalUsd: 2_450_000, usdcUsd: 50_000, assets: [
    { ...assets[0], supply: { heldPct: 6, supplyFixed: false }, priceCheck: { verdict: 'disagrees', spreadBps: 700 }, market: { volume24hUsd: 5e6, organicVolume24hUsd: 2e5 }, routes: [] },
    { ...assets[1], routes: [{ coverage: 'none', share: 0.9, venue: 'Scorch' }] },
  ] };
  const flags = riskFlags(t, { payrollUsd: 100_000 });
  const text = flags.map((f) => f.text).join('\n');
  assert.match(text, /AAA is 82% of the treasury/);
  assert.match(text, /holds 6\.0% of all AAA/);
  assert.match(text, /disagree on AAA's price by 7\.0%/);
  assert.match(text, /Only 4\.0% of AAA's 24-hour volume is organic/);
  assert.match(text, /mint authority/);
  assert.match(text, /nobody can read the depth of \(Scorch\)/);
  assert.match(text, /cover 50% of one payday/);
  assert.equal(flags[0].level, 'high');
});

const plan = {
  id: 'GPzj72-2026-12-07', vault: 'GPzj722JiYwgiM5hEs8Wpr7dJLQT9YjY5udNsZvHEp6H', payday: '2026-12-07', start: '2026-12-03', needUsd: 300000, costPct: 0.5, created: 1, expectedCostUsd: 619, lumpCostUsd: 2014,
  sales: [
    { date: '2026-12-03', mint: 'So11111111111111111111111111111111111111112', symbol: 'SOL', usd: 75000, decimals: 9, price: 70, expectedCostUsd: 7.5, done: true, doneUsd: 74890, sig: encode(randomBytes(64)), slot: 9, soldTokens: 1071.4, quoteUsdc: 74950, quoteTokens: 1071.4, quotedAt: 1 },
    { date: '2026-12-03', mint: 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN', symbol: 'JUP', usd: 49268, decimals: 6, price: 0.24, expectedCostUsd: 246.34, done: false, doneUsd: 0 },
    { date: '2026-12-04', mint: 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN', symbol: 'JUP', usd: 36777, decimals: 6, price: 0.24, expectedCostUsd: 161.8, done: false, doneUsd: 0 },
  ],
};

test('exports: CSV per sale, a valid calendar, a governance memo and a chat line', () => {
  const csv = planCsv(plan, '2026-12-04');
  assert.match(csv.split('\r\n')[0], /^payday,vault,date,token/);
  assert.match(csv, /confirmed on chain/);
  assert.match(csv, /overdue/);
  assert.equal(salesCsv([plan, plan]).split('\r\n').filter(Boolean).length, 7);
  const ics = planIcs(plan, { url: 'https://paydate.vercel.app/today', now: Date.UTC(2026, 11, 1) });
  assert.match(ics, /^BEGIN:VCALENDAR\r\n/);
  assert.equal((ics.match(/BEGIN:VEVENT/g) || []).length, 3); // two sale days and payday
  assert.match(ics, /DTSTART;VALUE=DATE:20261203/);
  assert.match(ics, /DTSTAMP:20261201T000000Z/);
  assert.ok(ics.split('\r\n').every((l) => new TextEncoder().encode(l).length <= 75), 'every line folded to 75 octets');
  assert.ok(ics.endsWith('END:VCALENDAR\r\n'));
  const memo = governanceMemo(plan, { team: { people: 7 } });
  assert.match(memo, /\$300,000 to 7 contributors/);
  assert.match(memo, /against \$2,014 for selling it all in one day/);
  assert.match(memo, /never signs/);
  assert.match(todayText(plan, '2026-12-04'), /2 sales due.*JUP \$49,268 \(overdue\)/);
  const pcsv = payoutsCsv([{ payday: '2026-12-07', vault: plan.vault, confirmed: false, sigs: [], recipients: [{ name: 'Ada', wallet: key(), usdc: 7000 }] }]);
  assert.match(pcsv, /Ada/);
});

test('a share link round-trips a plan through the URL fragment', async () => {
  const link = await shareLink(plan, 'https://paydate.vercel.app');
  assert.match(link, /^https:\/\/paydate\.vercel\.app\/today#share=z/);
  const doc = await decodeShare(sharedPayload(new URL(link).hash));
  assert.deepEqual(doc.plan, plan);
  assert.equal(doc.kind, 'plan');
  await assert.rejects(decodeShare('zzzz'), /damaged/);
  await assert.rejects(decodeShare(`j${Buffer.from('{"v":9}').toString('base64url')}`), /newer version/);
  assert.equal(sharedPayload('#other'), null);
  const plain = await encodeShare({ kind: 'x' });
  assert.ok(plain.length > 2);
});

test('a payout is confirmed only when every person on the draft got their USDC from the vault', () => {
  const vault = key();
  const a = key();
  const b = key();
  const tx = { status: 'confirmed', slot: 77, token_changes: [{ owner: vault, mint: USDC, change: -1500 }, { owner: a, mint: USDC, change: 1000 }, { owner: b, mint: USDC, change: 500 }] };
  const c = confirmPayout(tx, { vault, recipients: [{ wallet: a, usdc: 1000 }, { wallet: b, usdc: 500 }] });
  assert.equal(c.ok, true);
  assert.equal(c.totalUsdc, 1500);
  assert.match(confirmPayout(tx, { vault, recipients: [{ wallet: a, usdc: 1000 }, { wallet: key(), usdc: 500 }] }).reason, /1 of 2 people/);
  assert.match(confirmPayout({ ...tx, status: 'reverted' }, { vault, recipients: [] }).reason, /failed/);
  assert.match(confirmPayout(tx, { vault: key(), recipients: [{ wallet: a, usdc: 1000 }, { wallet: b, usdc: 500 }] }).reason, /did not come from this vault/);
});

test('execution: slippage against the draft quote, and what is left to sell', () => {
  assert.ok(Math.abs(saleSlippage(plan.sales[0]) - (1 - 74890 / 74950)) < 1e-12);
  assert.equal(saleSlippage(plan.sales[1]), null);
  const s = planStats(plan);
  assert.equal(s.salesConfirmed, 1);
  assert.equal(s.savingUsd, 2014 - 619);
  assert.ok(s.slippage > 0 && s.slippage < 0.001);
  assert.equal(remainingUsd(plan), 49268 + 36777);
});

test('a liquidity-weighted median ignores one deep pool with a stale price', () => {
  // Sorted by price, the half-way point of 38.8M of liquidity falls in the 72.49 pool.
  assert.equal(weightedMedian([[72.5, 18e6], [37.0, 9.4e6], [72.49, 5.8e6], [72.47, 5.6e6]]), 72.49);
  assert.equal(weightedMedian([]), null);
  const s = summarizePairs('M', [{ base: 'M', quote: 'U', priceUsd: 2, liquidityUsd: 10 }, { base: 'M', quote: 'U', priceUsd: 1, liquidityUsd: 1 }]);
  assert.equal(s.priceUsd, 2);
});

test('agent: due sales, quote cost and depth caps', () => {
  assert.deepEqual(dueSales(plan, '2026-12-03').map((s) => s.symbol), ['JUP']);
  assert.ok(Math.abs(quoteCost({ inUsd: 100, outUsd: 99.9 }, { inUsd: 10_000, outUsd: 9_940 }) - (1 - 0.994 / 0.999)) < 1e-12);
  assert.equal(quoteCost({ inUsd: 100, outUsd: 0 }, { inUsd: 1, outUsd: 1 }), null);
  assert.equal(depthCap([{ trustedUsd: 1_000_000, share: 0.5 }, { trustedUsd: 300_000, share: 0.5 }]), 60_000);
  assert.equal(depthCap([{ trustedUsd: null, share: 1 }]), null);
});

test('agent decisions: go inside the limits, shrink to them, hold when it should not sell', () => {
  const sale = { usd: 50_000, symbol: 'JUP' };
  assert.equal(decideSale({ sale, costLimit: 0.005, costNow: 0.003 }).action, 'go');
  const cut = decideSale({ sale, costLimit: 0.005, costNow: 0.006 });
  assert.equal(cut.action, 'shrink');
  assert.equal(cut.usd, Math.floor(50_000 * (0.005 / 0.006)));
  assert.equal(decideSale({ sale, costLimit: 0.005, costNow: 0.009 }).action, 'hold');
  assert.equal(decideSale({ sale, costLimit: 0.005, costNow: 0.001, depthCapUsd: 20_000 }).usd, 20_000);
  const short = decideSale({ sale, costLimit: 0.005, costNow: 0.001, holdingUsd: 12_000 });
  assert.equal(short.usd, 12_000);
  assert.match(short.reasons[0], /holds only \$12,000/);
  assert.equal(decideSale({ sale, costLimit: 0.005, costNow: 0.001, holdingUsd: 0 }).action, 'hold');
  assert.equal(decideSale({ sale, costLimit: 0.005, costNow: 0.001, priceVerdict: 'disagrees' }).action, 'hold');
  assert.equal(decideSale({ sale, costLimit: 0.005, costNow: null }).action, 'hold');
  const text = runSummary({ date: '2026-12-03', plans: [{ payday: '2026-12-07', vault: plan.vault, sales: [{ symbol: 'JUP', plannedUsd: 50_000, decision: cut }], payout: { ok: true, drafts: 2, totalUsdc: 300_000, simulated: true } }], spentUsd: 0.02, purchases: 2 });
  assert.match(text, /SHRINK JUP \$41,666 \(planned \$50,000\)/);
  assert.match(text, /Payout: 2 draft\(s\) for \$300,000, all simulate ok/);
  assert.match(text, /Nothing was signed/);
});

test('the store validates what it reads, and a backup restores plans, the team, payouts and the vault', async () => {
  const mem = new Map();
  globalThis.localStorage = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, String(v)) };
  const store = await import('../web/js/store.js');
  const ada = key();
  store.update((s) => {
    s.settings.vault = plan.vault;
    s.plans.push(plan);
    s.team.members.push({ name: 'Ada', wallet: ada, usd: 7000, active: true });
    s.payouts.push({ id: 'p1', vault: plan.vault, payday: plan.payday, at: 1, recipients: [{ name: 'Ada', wallet: ada, usdc: 7000, draft: 1, paid: false }], drafts: [{ index: 1, message: encode(randomBytes(300)), sim: 'ok', totalUsdc: 7000 }], totalUsdc: 7000 });
  });
  const loaded = store.load();
  assert.equal(loaded.settings.vault, plan.vault);
  assert.equal(loaded.plans[0].sales[0].sig, plan.sales[0].sig);
  assert.equal(loaded.payouts[0].drafts[0].sim, 'ok');
  assert.equal(store.payoutConfirmed(loaded.payouts[0]), false);
  const text = store.backup(Date.UTC(2026, 11, 1));
  store.save({});
  assert.equal(store.load().plans.length, 0);
  assert.deepEqual(store.restore(text), { plans: 1, people: 1, payouts: 1 });
  assert.equal(store.load().team.members[0].wallet, ada);
  assert.throws(() => store.restore('{"app":"other"}'), /not a Paydate backup/);
  assert.throws(() => store.restore('not json'), /not a Paydate backup/);
  // Hand-edited storage is cleaned on read: a bad plan and a bad wallet are dropped, numbers are capped.
  mem.set('paydate:v1', JSON.stringify({ plans: [{ vault: 'nope' }], team: { members: [{ name: 'X', wallet: 'bad', usd: 1 }] }, settings: { costPct: 99, volCap: 0.3 } }));
  const dirty = store.load();
  assert.equal(dirty.plans.length, 0);
  assert.equal(dirty.team.members.length, 0);
  assert.equal(dirty.settings.costPct, 5);
  assert.equal(dirty.settings.volCap, 0);
  delete globalThis.localStorage;
});
