import { h, $, clear, mountShell, boundary, money, moneyFull, shortAddr, copyButton, download } from './ui.js';
import { getDraft, getTx } from './api.js';
import { today, label, daysBetween } from './dates.js';
import { draftBox } from './draftui.js';
import * as store from './store.js';
import { DEMO_VAULT } from './demo.js';
import { saveSamplePlan } from './demoplan.js';
import { confirmSale } from './confirm.js';
import { decodeShare, sharedPayload, shareLink } from './share.js';
import { planIcs, governanceMemo, todayText } from './exporters.js';
import { planStats, remainingUsd } from './execution.js';
import { SAMPLE_TEAM, cleanTeam } from './payroll.js';
import { payoutCard } from './payoutui.js';

mountShell('/today');
const root = $('#root');
let seeding = false;
let shared = null;
let sharedError = null;
/** Plans worth showing here: payday no more than a week ago, or still something to sell. Older ones are on Report. */
const current = (p, t) => daysBetween(t, p.payday) >= -7 || p.sales.some((x) => !x.done);
boundary(root, async () => {
  const payload = sharedPayload(location.hash);
  if (payload) {
    try {
      const doc = await decodeShare(payload);
      shared = doc.kind === 'plan' ? store.cleanPlan(doc.plan) : null;
      if (!shared) sharedError = 'This link does not hold a plan.';
    } catch (e) { sharedError = e.message; }
  }
  paint();
});

function paint() {
  const st = store.load();
  const t = today();
  clear(root);
  root.append(h('div', { class: 'dash-head' }, h('div', {}, h('div', { class: 'eyebrow' }, 'Today'), h('h1', { class: 'h-app' }, 'This morning\'s sales and payouts'))));
  if (sharedError) root.append(h('div', { class: 'err', role: 'alert' }, sharedError));
  if (shared) root.append(sharedCard(shared, st));
  const real = st.plans.filter((p) => p.vault !== DEMO_VAULT);
  if (real.length) {
    // A real plan replaces the sample.
    if (real.length !== st.plans.length) store.update((x) => { x.plans = x.plans.filter((p) => p.vault !== DEMO_VAULT); });
    const shown = real.filter((p) => current(p, t));
    for (const plan of shown) root.append(planCard(plan, st));
    const older = real.length - shown.length;
    if (!shown.length) root.append(h('div', { class: 'card mt empty' }, h('h3', {}, 'Nothing planned right now'), h('p', { class: 'muted' }, 'Every saved plan is finished. Plan the next payroll.'), h('a', { class: 'btn primary mt', href: '/plan' }, 'Plan a payroll')));
    if (older) root.append(h('p', { class: 'small muted mt' }, `${older} finished plan${older === 1 ? '' : 's'} are on the `, h('a', { href: '/report' }, 'Report page'), '.'));
    return;
  }
  // Never empty: with no plan of your own, show a sample plan. It is rebuilt each day so its dates stay current.
  const sample = st.plans.find((p) => p.vault === DEMO_VAULT);
  const fresh = sample && new Date(sample.created).toISOString().slice(0, 10) === t;
  if (fresh) {
    root.append(h('div', { class: 'note', role: 'note' }, 'This is a sample plan so you can see how the page works. Plan your own payroll and it replaces this one. ', h('a', { href: '/plan' }, 'Plan a payroll')), planCard(sample, st));
    return;
  }
  if (seeding) return;
  seeding = true;
  root.append(h('div', { class: 'card mt' }, h('div', { class: 'skel' }), h('p', { class: 'muted small mt', role: 'status' }, 'Building a sample plan from live quotes…')));
  saveSamplePlan().then(() => { seeding = false; paint(); }, (e) => {
    seeding = false;
    clear(root).append(h('div', { class: 'card empty' }, h('h3', {}, 'No plan saved yet'), h('p', { class: 'muted' }, 'Plan a payroll and save it. The sales due each day show up here with a draft your multisig can import.'), h('div', { class: 'row mt' }, h('a', { class: 'btn primary', href: '/plan' }, 'Plan a payroll'), sampleBtn()), h('div', { class: 'err mt', role: 'alert' }, e.message)));
  });
}

function sampleBtn() {
  const b = h('button', { class: 'btn', type: 'button', onclick: async () => {
    b.setAttribute('disabled', ''); b.textContent = 'Building the sample plan…';
    try { await saveSamplePlan(); paint(); } catch (e) { b.removeAttribute('disabled'); b.textContent = 'Load a sample plan'; b.after(h('div', { class: 'err mt', role: 'alert' }, e.message)); }
  } }, 'Load a sample plan');
  return b;
}

/** A plan someone shared. Shown read-only until saved. */
function sharedCard(plan, st) {
  const mine = st.plans.find((p) => p.id === plan.id);
  const stats = planStats(plan);
  return h('div', { class: 'card mt shared' },
    h('div', { class: 'row between' }, h('h3', {}, `Shared plan: payday ${label(plan.payday)}`), h('span', { class: 'tag' }, 'read-only until you save it')),
    h('p', { class: 'small' }, `${money(plan.needUsd)} payroll from vault ${shortAddr(plan.vault)}. ${plan.sales.length} sales from ${label(plan.start)}, ${money(stats.planned)} in total, expected cost ${moneyFull(plan.expectedCostUsd)}.`),
    h('ul', { class: 'small' }, [...new Set(plan.sales.map((s) => s.date))].sort().map((d) => h('li', {}, `${label(d)}: ${plan.sales.filter((s) => s.date === d).map((s) => `${s.symbol} ${moneyFull(s.usd)}`).join(', ')}`))),
    h('div', { class: 'row mt' },
      h('button', { class: 'btn primary', type: 'button', onclick: () => {
        store.update((x) => { x.plans = x.plans.filter((p) => p.id !== plan.id); x.plans.unshift({ ...plan, created: Date.now() }); x.plans = x.plans.slice(0, 24); });
        shared = null; history.replaceState(null, '', '/today'); paint();
      } }, mine ? 'Replace my copy with this one' : 'Save to my plans'),
      h('button', { class: 'btn', type: 'button', onclick: () => { shared = null; history.replaceState(null, '', '/today'); paint(); } }, 'Dismiss')),
    h('p', { class: 'tiny muted mt' }, 'Check the vault address and the amounts against what was agreed before you import any draft.'));
}

function teamFor(plan, st) {
  if (plan.vault === DEMO_VAULT) return cleanTeam(SAMPLE_TEAM).members;
  return st.team.members;
}

function planCard(plan, st) {
  const t = today();
  const stats = planStats(plan);
  const due = plan.sales.filter((x) => !x.done && x.date <= t);
  const upcoming = plan.sales.filter((x) => !x.done && x.date > t);
  const left = daysBetween(t, plan.payday);
  const bar = h('div', { class: 'progress', role: 'img', 'aria-label': `${Math.round(stats.progress * 100)} percent of the planned sales are done` }, h('i'));
  bar.querySelector('i').style.setProperty('width', `${Math.round(stats.progress * 100)}%`);
  const sample = plan.vault === DEMO_VAULT;
  const overdue = due.some((x) => x.date < t);
  const card = h('div', { class: 'card mt' },
    h('div', { class: 'row between' }, h('div', {}, h('h3', {}, `Payday ${label(plan.payday)}`), h('div', { class: 'muted small' }, `${sample ? 'Sample treasury' : shortAddr(plan.vault)} · ${money(plan.needUsd)} payroll · ${left > 0 ? `${left} day${left === 1 ? '' : 's'} to go` : left === 0 ? 'payday is today' : 'payday has passed'}`)),
      h('button', { class: 'btn small-btn', type: 'button', onclick: () => { if (sample || confirm('Delete this plan from this browser?')) { store.update((x) => { x.plans = x.plans.filter((p) => p.id !== plan.id); }); paint(); } } }, sample ? 'Reset sample' : 'Delete plan')),
    h('div', { class: 'mt' }, bar, h('div', { class: 'small muted' }, `${money(stats.raised)} of ${money(stats.planned)} planned sales done · expected cost ${moneyFull(plan.expectedCostUsd)}${plan.lumpCostUsd ? ` (one-day sale: ${moneyFull(plan.lumpCostUsd)})` : ''}${stats.slippage != null ? ` · slippage so far ${(stats.slippage * 100).toFixed(2)}%` : ''}`)));
  const block = (title, items) => (items.length ? h('div', { class: 'mt' }, h('h4', {}, title), items.map((x) => saleRow(plan, x))) : null);
  const dueBlock = block(overdue ? 'Due now, some overdue' : 'Due today', due);
  if (dueBlock) card.append(dueBlock);
  if (!due.length) card.append(h('p', { class: 'muted small mt' }, upcoming.length ? `Nothing due today. Next: ${label(upcoming[0].date)}.` : 'Every planned sale is done.'));
  const comingBlock = block('Coming up', upcoming.slice(0, 6));
  if (comingBlock) card.append(comingBlock);
  const doneList = plan.sales.filter((x) => x.done).slice(-6);
  if (doneList.length) card.append(h('div', { class: 'mt' }, h('h4', {}, 'Done'), doneList.map((x) => h('div', { class: 'sale' },
    h('div', {}, h('b', {}, x.symbol), ` ${moneyFull(x.doneUsd || x.usd)}`, h('span', { class: 'muted small' }, ` · ${label(x.date)}${x.sig ? ` · confirmed on chain at slot ${x.slot}` : ' · marked by hand'}`)),
    x.sig ? h('a', { class: 'small', href: `https://solscan.io/tx/${x.sig}`, rel: 'noopener noreferrer', target: '_blank' }, 'Transaction') : h('span')))));
  const remaining = remainingUsd(plan);
  card.append(h('div', { class: 'row mt' },
    remaining > 0 && left > 0 ? h('a', { class: 'btn small-btn', href: `/plan?vault=${plan.vault}&need=${Math.round(plan.needUsd)}&payday=${plan.payday}`, title: 'Reads the vault again: USDC already raised counts first' }, overdue ? 'Re-plan the rest (sales are overdue)' : 'Re-plan the rest') : null,
    copyButton('Share with co-signers', () => shareLink(plan, location.origin), 'btn small-btn'),
    copyButton('Copy today\'s summary', todayText(plan, t), 'btn small-btn'),
    copyButton('Copy governance memo', governanceMemo(plan, { sample }), 'btn small-btn'),
    h('button', { class: 'btn small-btn', type: 'button', onclick: () => download(`paydate-${plan.payday}.ics`, planIcs(plan, { url: `${location.origin}/today` }), 'text/calendar') }, 'Calendar')));
  const frag = h('div', {}, card);
  // The payout appears three days before payday, so the team can be paid the moment the USDC is in.
  if (left <= 3 && left >= -7) frag.append(payoutCard({ vault: plan.vault, payday: plan.payday, members: teamFor(plan, st), sample }));
  return frag;
}

/** Ask the transaction miner about a signature and check it is this sale. Marks the sale done with the USDC received. */
async function confirmOnChain(plan, x, sig, slot) {
  clear(slot).append(h('p', { class: 'small muted' }, 'Reading the transaction from Solana…'));
  try {
    const tx = await getTx(sig);
    const c = confirmSale(tx, { vault: plan.vault, mint: x.mint });
    if (!c.ok) throw new Error(c.reason);
    store.update((st) => { const p = st.plans.find((y) => y.id === plan.id); const m = p?.sales.find((y) => y.date === x.date && y.mint === x.mint); if (m) { m.done = true; m.doneUsd = Math.round(c.receivedUsdc * 100) / 100; m.sig = sig; m.slot = c.slot || 0; m.soldTokens = c.soldTokens; } });
    paint();
  } catch (e) { clear(slot).append(h('div', { class: 'err', role: 'alert' }, e.message)); }
}

function saleRow(plan, x) {
  const slot = h('div');
  const late = x.date < today();
  const draft = h('button', { class: 'btn small-btn', type: 'button', onclick: async () => {
    draft.setAttribute('disabled', ''); clear(slot);
    try {
      const raw = BigInt(Math.max(1, Math.floor((x.usd / x.price) * 10 ** x.decimals))).toString();
      const d = await getDraft(plan.vault, x.mint, raw);
      // Keep the quote: once the sale is confirmed, the Report measures its slippage against it.
      store.update((st) => { const p = st.plans.find((y) => y.id === plan.id); const m = p?.sales.find((y) => y.date === x.date && y.mint === x.mint); if (m) { m.quoteUsdc = d.expectedUsdc; m.quoteTokens = Number(d.inAmount) / 10 ** x.decimals; m.quotedAt = Date.now(); } });
      slot.append(draftBox(d, x, x.date));
    } catch (e) { slot.append(h('div', { class: 'err' }, e.message)); }
    draft.removeAttribute('disabled');
  } }, 'Draft for Squads');
  const actual = h('input', { class: 'field mini', type: 'number', min: '0', step: '1', placeholder: 'Sold $', 'aria-label': `Dollars of ${x.symbol} sold` });
  const done = h('button', { class: 'btn small-btn', type: 'button', onclick: () => {
    store.update((s) => { const p = s.plans.find((y) => y.id === plan.id); const m = p?.sales.find((y) => y.date === x.date && y.mint === x.mint); if (m) { m.done = true; m.doneUsd = Number(actual.value) > 0 ? Number(actual.value) : m.usd; } });
    paint();
  } }, 'Mark done');
  const sig = h('input', { class: 'field mini sig', type: 'text', placeholder: 'Signature', maxlength: '90', autocomplete: 'off', spellcheck: 'false', 'aria-label': `Transaction signature of the ${x.symbol} sale` });
  const check = h('button', { class: 'btn small-btn', type: 'button', onclick: () => { const v = sig.value.trim(); if (/^[1-9A-HJ-NP-Za-km-z]{64,90}$/.test(v)) confirmOnChain(plan, x, v, slot); else clear(slot).append(h('div', { class: 'err' }, 'Paste the full transaction signature from Squads or Solscan.')); } }, 'Confirm on chain');
  return h('div', { class: 'sale' }, h('div', {}, h('b', {}, x.symbol), ` ${moneyFull(x.usd)}`, h('span', { class: 'muted small' }, ` · ${label(x.date)}${late ? ' · overdue' : ''} · expected cost ${moneyFull(x.expectedCostUsd)}`)), h('div', { class: 'row' }, draft, sig, check, actual, done), slot);
}
