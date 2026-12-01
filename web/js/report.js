import { h, $, fill, mountShell, boundary, money, moneyFull, usdc, shortAddr, download, copyButton, kpi } from './ui.js';
import * as store from './store.js';
import { label, today } from './dates.js';
import { planStats, saleSlippage } from './execution.js';
import { planCsv, salesCsv, payoutsCsv, governanceMemo } from './exporters.js';
import { DEMO_VAULT } from './demo.js';

mountShell('/report');
const root = $('#root');
const pctText = (x, d = 2) => (x == null ? 'n/a' : `${(x * 100).toFixed(d)}%`);
const txLink = (sig) => h('a', { href: `https://solscan.io/tx/${sig}`, rel: 'noopener noreferrer', target: '_blank' }, shortAddr(sig));
boundary(root, paint);

function paint() {
  const st = store.load();
  const plans = st.plans.slice().sort((a, b) => b.payday.localeCompare(a.payday));
  const stats = plans.map(planStats);
  const raised = stats.reduce((t, s) => t + s.raised, 0);
  const confirmedSales = stats.reduce((t, s) => t + s.salesConfirmed, 0);
  const saved = stats.reduce((t, s) => t + (s.savingUsd || 0), 0);
  const paidPeople = st.payouts.reduce((t, p) => t + p.recipients.filter((r) => r.paid).length, 0);
  const paidUsd = st.payouts.reduce((t, p) => t + p.recipients.filter((r) => r.paid).reduce((u, r) => u + r.usdc, 0), 0);
  const allSlips = plans.flatMap((p) => p.sales).map(saleSlippage).filter((x) => x != null);
  fill(root,
    h('div', { class: 'dash-head' }, h('div', {}, h('div', { class: 'eyebrow' }, 'Report'), h('h1', { class: 'h-app' }, 'What each payroll cost')),
      h('div', { class: 'row noprint' },
        h('button', { class: 'btn', type: 'button', onclick: () => download(`paydate-sales-${today()}.csv`, salesCsv(plans, today()), 'text/csv') }, 'Download sales CSV'),
        h('button', { class: 'btn', type: 'button', onclick: () => download(`paydate-payouts-${today()}.csv`, payoutsCsv(st.payouts.map((p) => ({ ...p, confirmed: store.payoutConfirmed(p), sigs: p.drafts.map((d) => d.sig).filter(Boolean) }))), 'text/csv') }, 'Download payouts CSV'),
        h('button', { class: 'btn', type: 'button', onclick: () => window.print() }, 'Print'))),
    h('p', { class: 'lede' }, 'Every figure here comes from this browser: the plans you saved, the sales you confirmed from their transaction signatures, and the payouts you drafted and confirmed. Slippage compares what a confirmed sale received with the quote of its draft.'),
    h('div', { class: 'summary4 mt' },
      kpi('USDC raised', money(raised), `${confirmedSales} sale${confirmedSales === 1 ? '' : 's'} confirmed on chain`),
      kpi('Saved against one-day sales', money(saved), 'expected, across the plans below'),
      kpi('Slippage against quotes', allSlips.length ? pctText(allSlips.reduce((t, x) => t + x, 0) / allSlips.length) : 'n/a', allSlips.length ? `average of ${allSlips.length} confirmed sale${allSlips.length === 1 ? '' : 's'}` : 'confirm a sale on Today to measure it'),
      kpi('Paid to the team', money(paidUsd), `${paidPeople} payment${paidPeople === 1 ? '' : 's'} confirmed`)),
    plans.length ? null : h('div', { class: 'card mt empty' }, h('h3', {}, 'No plans yet'), h('p', { class: 'muted' }, 'Plan a payroll and save it. Its sales, costs and payouts are reported here.'), h('a', { class: 'btn primary mt', href: '/plan' }, 'Plan a payroll')),
    ...plans.map((p, i) => planCard(p, stats[i], st)),
    payoutsCard(st));
}

function planCard(p, s, st) {
  const rows = p.sales.map((x) => {
    const slip = saleSlippage(x);
    const status = x.done ? (x.sig ? h('span', { class: 'badge ok' }, 'confirmed') : h('span', { class: 'badge mid' }, 'marked done')) : x.date < today() ? h('span', { class: 'badge none' }, 'overdue') : h('span', { class: 'tag' }, 'planned');
    return h('tr', {},
      h('td', {}, label(x.date)), h('td', {}, h('b', {}, x.symbol)),
      h('td', { class: 'num' }, moneyFull(x.usd)), h('td', { class: 'num' }, moneyFull(x.expectedCostUsd)),
      h('td', { class: 'num' }, x.done ? moneyFull(x.doneUsd || x.usd) : ''),
      h('td', { class: 'num' }, slip == null ? '' : pctText(slip)),
      h('td', {}, status), h('td', {}, x.sig ? txLink(x.sig) : ''));
  });
  const payout = st.payouts.find((q) => q.vault === p.vault && q.payday === p.payday);
  const team = { people: payout?.recipients.length || null };
  return h('div', { class: 'card mt plan-report' },
    h('div', { class: 'row between' }, h('h3', {}, `Payday ${label(p.payday)}${p.vault === DEMO_VAULT ? ' (sample)' : ''}`), h('span', { class: 'muted small' }, `${shortAddr(p.vault)} · ${money(p.needUsd)} payroll`)),
    h('div', { class: 'summary4 mt' },
      kpi('Raised', money(s.raised), `of ${money(s.planned)} planned, ${s.salesDone} of ${s.salesTotal} sales`),
      kpi('Expected cost', moneyFull(s.expectedCostUsd), s.planned ? `${((s.expectedCostUsd / s.planned) * 10000).toFixed(1)} bps` : ''),
      kpi('One-day sale', s.lumpCostUsd ? moneyFull(s.lumpCostUsd) : 'n/a', s.savingUsd != null ? `${moneyFull(s.savingUsd)} more than the plan` : ''),
      kpi('Slippage', pctText(s.slippage), s.slippageSales ? `against the quotes of ${s.slippageSales} confirmed sale${s.slippageSales === 1 ? '' : 's'}` : 'no confirmed sale with a quote yet')),
    h('div', { class: 'tablewrap' }, h('table', { class: 'rtable mt' }, h('thead', {}, h('tr', {}, h('th', {}, 'Day'), h('th', {}, 'Token'), h('th', { class: 'num' }, 'Planned'), h('th', { class: 'num' }, 'Expected cost'), h('th', { class: 'num' }, 'USDC received'), h('th', { class: 'num' }, 'Slippage'), h('th', {}, 'Status'), h('th', {}, 'Transaction'))), h('tbody', {}, rows))),
    h('div', { class: 'row mt noprint' }, copyButton('Copy governance memo', () => governanceMemo(p, { team, sample: p.vault === DEMO_VAULT })), h('button', { class: 'btn', type: 'button', onclick: () => download(`paydate-${p.payday}.csv`, planCsv(p, today()), 'text/csv') }, 'This plan as CSV')));
}

function payoutsCard(st) {
  if (!st.payouts.length) return h('div', { class: 'card mt' }, h('h3', {}, 'Payouts'), h('p', { class: 'small muted' }, 'No payouts drafted yet. On payday, the Today and Team pages draft the USDC transfers to your team.'));
  return h('div', { class: 'card mt' }, h('h3', {}, 'Payouts'),
    ...st.payouts.map((p) => {
      const paid = p.recipients.filter((r) => r.paid);
      return h('div', { class: 'payout-row' },
        h('div', { class: 'row between' }, h('b', {}, `${label(p.payday)}: ${usdc(p.totalUsdc)} to ${p.recipients.length} ${p.recipients.length === 1 ? 'person' : 'people'}${p.sample ? ' (sample)' : ''}`),
          h('span', { class: `badge ${store.payoutConfirmed(p) ? 'ok' : paid.length ? 'mid' : 'none'}` }, store.payoutConfirmed(p) ? 'all confirmed' : `${paid.length} of ${p.recipients.length} confirmed`)),
        h('div', { class: 'tablewrap' }, h('table', { class: 'rtable mt' }, h('thead', {}, h('tr', {}, h('th', {}, 'Who'), h('th', {}, 'Wallet'), h('th', { class: 'num' }, 'USDC'), h('th', {}, 'Draft'), h('th', {}, 'Status'))),
          h('tbody', {}, p.recipients.map((r) => { const d = p.drafts.find((x) => x.index === r.draft); return h('tr', {}, h('td', {}, r.name || ''), h('td', { class: 'mono small' }, shortAddr(r.wallet)), h('td', { class: 'num' }, usdc(r.usdc)), h('td', {}, String(r.draft)), h('td', {}, r.paid ? (d?.sig ? txLink(d.sig) : h('span', { class: 'badge ok' }, 'paid')) : h('span', { class: 'tag' }, 'drafted'))); })))));
    }));
}
