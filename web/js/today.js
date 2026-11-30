import { h, $, clear, mountShell, boundary, money, moneyFull, shortAddr } from './ui.js';
import { getDraft } from './api.js';
import { today, label, daysBetween } from './dates.js';
import { draftBox } from './draftui.js';
import * as store from './store.js';
import { DEMO_VAULT } from './demo.js';
import { saveSamplePlan } from './demoplan.js';
import { confirmSale } from './confirm.js';

mountShell('/today');
const root = $('#root');
let seeding = false;
boundary(root, paint);

function paint() {
  const st = store.load();
  clear(root);
  root.append(h('div', { class: 'dash-head' }, h('div', {}, h('div', { class: 'eyebrow' }, 'Today'), h('h1', { class: 'h-app' }, 'This morning\'s sales'))));
  const real = st.plans.filter((p) => p.vault !== DEMO_VAULT);
  if (real.length) {
    // A real plan replaces the sample.
    if (real.length !== st.plans.length) store.update((x) => { x.plans = x.plans.filter((p) => p.vault !== DEMO_VAULT); });
    for (const plan of real) root.append(planCard(plan));
    return;
  }
  // Never empty: with no plan of your own, show a sample plan. It is rebuilt each day so its dates stay current.
  const sample = st.plans.find((p) => p.vault === DEMO_VAULT);
  const fresh = sample && new Date(sample.created).toISOString().slice(0, 10) === today();
  if (fresh) {
    root.append(h('div', { class: 'note', role: 'note' }, 'This is a sample plan so you can see how the page works. Plan your own payroll and it replaces this one. ', h('a', { href: '/plan' }, 'Plan a payroll')), planCard(sample));
    return;
  }
  if (seeding) return;
  seeding = true;
  root.append(h('div', { class: 'card mt' }, h('div', { class: 'skel' }), h('p', { class: 'muted small mt', role: 'status' }, 'Building a sample plan from live quotes…')));
  saveSamplePlan().then(() => { seeding = false; paint(); }, (e) => {
    seeding = false; clear(root);
    root.append(h('div', { class: 'card empty' }, h('h3', {}, 'No plan saved yet'), h('p', { class: 'muted' }, 'Plan a payroll and save it. The sales due each day show up here with a draft your multisig can import.'), h('div', { class: 'row mt' }, h('a', { class: 'btn primary', href: '/plan' }, 'Plan a payroll'), sampleBtn()), h('div', { class: 'err mt', role: 'alert' }, e.message)));
  });
}

function sampleBtn() {
  const b = h('button', { class: 'btn', type: 'button', onclick: async () => {
    b.setAttribute('disabled', ''); b.textContent = 'Building the sample plan…';
    try { await saveSamplePlan(); paint(); } catch (e) { b.removeAttribute('disabled'); b.textContent = 'Load a sample plan'; b.after(h('div', { class: 'err mt', role: 'alert' }, e.message)); }
  } }, 'Load a sample plan');
  return b;
}

function planCard(plan) {
  const t = today();
  const sold = plan.sales.filter((x) => x.done).reduce((a, x) => a + (x.doneUsd || x.usd), 0);
  const total = plan.sales.reduce((a, x) => a + x.usd, 0);
  const due = plan.sales.filter((x) => !x.done && x.date <= t);
  const upcoming = plan.sales.filter((x) => !x.done && x.date > t);
  const left = daysBetween(t, plan.payday);
  const pctDone = total ? Math.min(100, (sold / total) * 100) : 0;
  const bar = h('div', { class: 'progress', role: 'img', 'aria-label': `${Math.round(pctDone)} percent of the planned sales are done` }, h('i', { 'data-w': Math.round(pctDone) }));
  bar.querySelector('i').style.setProperty('width', `${Math.round(pctDone)}%`);
  const card = h('div', { class: 'card mt' },
    h('div', { class: 'row between' }, h('div', {}, h('h3', {}, `Payday ${label(plan.payday)}`), h('div', { class: 'muted small' }, `${plan.vault === DEMO_VAULT ? 'Sample treasury' : shortAddr(plan.vault)} · ${money(plan.needUsd)} payroll · ${left >= 0 ? `${left} day${left === 1 ? '' : 's'} to go` : 'payday has passed'}`)),
      h('button', { class: 'btn small-btn', type: 'button', onclick: () => { store.update((x) => { x.plans = x.plans.filter((p) => p.id !== plan.id); }); paint(); } }, plan.vault === DEMO_VAULT ? 'Reset sample' : 'Delete plan')),
    h('div', { class: 'mt' }, bar, h('div', { class: 'small muted' }, `${money(sold)} of ${money(total)} planned sales done · expected cost ${moneyFull(plan.expectedCostUsd)}${plan.lumpCostUsd ? ` (one-day sale: ${moneyFull(plan.lumpCostUsd)})` : ''}`)));
  const block = (title, items) => items.length ? h('div', { class: 'mt' }, h('h4', {}, title), items.map((x) => saleRow(plan, x))) : null;
  const dueBlock = block(due.some((x) => x.date < t) ? 'Due now, some overdue' : 'Due today', due);
  if (dueBlock) card.append(dueBlock);
  if (!due.length) card.append(h('p', { class: 'muted small mt' }, upcoming.length ? `Nothing due today. Next: ${label(upcoming[0].date)}.` : 'Every planned sale is done.'));
  const comingBlock = block('Coming up', upcoming.slice(0, 6));
  if (comingBlock) card.append(comingBlock);
  const doneList = plan.sales.filter((x) => x.done).slice(-6);
  if (doneList.length) card.append(h('div', { class: 'mt' }, h('h4', {}, 'Done'), doneList.map((x) => h('div', { class: 'sale' },
    h('div', {}, h('b', {}, x.symbol), ` ${moneyFull(x.doneUsd || x.usd)}`, h('span', { class: 'muted small' }, ` · ${label(x.date)}${x.sig ? ` · confirmed on chain at slot ${x.slot}` : ' · marked by hand'}`)),
    x.sig ? h('a', { class: 'small', href: `https://solscan.io/tx/${x.sig}`, rel: 'noopener noreferrer', target: '_blank' }, 'Transaction') : h('span')))));
  return card;
}

/** Ask the transaction miner about a signature and check it is this sale. Marks the sale done with the USDC received. */
async function confirmOnChain(plan, x, sig, slot) {
  clear(slot).append(h('p', { class: 'small muted' }, 'Reading the transaction from Solana…'));
  try {
    const res = await fetch(`/api/miner/tx?tx_hash=${encodeURIComponent(sig)}&chain=solana`);
    const tx = await res.json();
    if (!res.ok) throw new Error(tx.message || 'Could not read that transaction.');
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
      slot.append(draftBox(await getDraft(plan.vault, x.mint, raw), x, x.date));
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
