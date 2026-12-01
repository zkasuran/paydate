// The payday payout: pick who is paid, draft the USDC transfers for Squads, then confirm each draft from its signature.
// Drafts are kept with the payout record, so a treasurer can import them, come back after execution and confirm.
import { h, clear, fill, usdc, shortAddr, copyButton } from './ui.js';
import { label } from './dates.js';
import { activeMembers } from './payroll.js';
import { postPayout, getTx } from './api.js';
import { confirmPayout } from './confirm.js';
import * as store from './store.js';

export const payoutId = (vault, payday) => `${vault.slice(0, 8)}-${payday}`;
const record = (vault, payday) => store.load().payouts.find((p) => p.id === payoutId(vault, payday)) || null;

/** Card for one payday. members: the team's members. */
export function payoutCard({ vault, payday, members, sample = false }) {
  const card = h('div', { class: 'card mt payout' });
  const people = activeMembers(members);
  const chosen = new Set();
  let notes = [];

  const render = () => {
    const rec = record(vault, payday);
    const paid = new Set((rec?.recipients || []).filter((r) => r.paid).map((r) => r.wallet));
    const drafted = new Set((rec?.recipients || []).map((r) => r.wallet));
    if (!chosen.size) for (const m of people) if (!paid.has(m.wallet) && !drafted.has(m.wallet)) chosen.add(m.wallet);
    for (const w of paid) chosen.delete(w);
    const total = h('b');
    const status = h('div', { role: 'status' }, notes);
    const waiting = people.filter((m) => !paid.has(m.wallet) && !drafted.has(m.wallet)).length;
    const paintTotal = () => {
      const n = people.filter((m) => chosen.has(m.wallet));
      total.textContent = n.length ? `${usdc(n.reduce((t, m) => t + m.usd, 0))} to ${n.length} ${n.length === 1 ? 'person' : 'people'}`
        : waiting ? 'Tick the people to pay.' : 'Everyone is drafted or paid. Tick a person to draft them again.';
    };
    const rows = people.map((m) => h('tr', {},
      h('td', {}, h('label', { class: 'row' }, h('input', { type: 'checkbox', checked: chosen.has(m.wallet), disabled: paid.has(m.wallet), 'aria-label': `Pay ${m.name}`, onchange: (e) => { if (e.target.checked) chosen.add(m.wallet); else chosen.delete(m.wallet); paintTotal(); } }), h('span', {}, m.name))),
      h('td', { class: 'mono small' }, shortAddr(m.wallet)),
      h('td', { class: 'num' }, usdc(m.usd)),
      h('td', {}, paid.has(m.wallet) ? h('span', { class: 'badge ok' }, 'paid') : drafted.has(m.wallet) ? h('span', { class: 'badge mid' }, 'drafted') : '')));
    const go = h('button', { class: 'btn primary', type: 'button' }, rec?.drafts.length ? 'Draft again for the people ticked' : 'Draft the payout');
    go.addEventListener('click', () => draft(go, status));
    paintTotal();
    const open = (rec?.drafts || []).filter((d) => !d.confirmed && d.message);
    fill(card,
      h('div', { class: 'row between' }, h('h3', {}, `Pay the team on ${label(payday)}`), paid.size ? h('span', { class: 'badge ok' }, `${paid.size} of ${people.length} paid`) : null),
      h('p', { class: 'small muted' }, `USDC from vault ${shortAddr(vault)} to each wallet, drafted for Squads like the sales. Before drafting, Paydate checks the vault's USDC and SOL, refuses any address that is a token account or a mint, creates token accounts only for wallets that lack one, and simulates every draft.`),
      people.length ? h('div', { class: 'tablewrap' }, h('table', { class: 'rtable mt' }, h('thead', {}, h('tr', {}, h('th', {}, 'Who'), h('th', {}, 'Wallet'), h('th', { class: 'num' }, 'USDC'), h('th', {}, ''))), h('tbody', {}, rows)))
        : h('p', { class: 'small' }, 'Nobody is on the team yet. ', h('a', { href: '/team' }, 'Add your contributors')),
      people.length ? h('div', { class: 'row mt' }, go, total) : null,
      status,
      ...open.map((d) => draftBox(d, rec, render)),
      (rec?.drafts || []).some((d) => d.confirmed) ? h('p', { class: 'small muted mt' }, `Confirmed: ${(rec.drafts.filter((d) => d.confirmed)).map((d) => `draft ${d.index} at slot ${d.slot}`).join(', ')}.`) : null);
  };

  async function draft(go, status) {
    const list = people.filter((m) => chosen.has(m.wallet)).map((m) => ({ name: m.name, wallet: m.wallet, amount: m.usd }));
    if (!list.length) { clear(status).append(h('div', { class: 'err' }, 'Tick at least one person to pay.')); return; }
    go.setAttribute('disabled', '');
    clear(status).append(h('p', { class: 'small muted' }, 'Checking the vault and every wallet, then simulating the transfers…'));
    try {
      const r = await postPayout(vault, list, `Paydate payroll ${payday}`);
      const prev = record(vault, payday);
      const kept = (prev?.drafts || []).filter((d) => d.confirmed);
      const offset = kept.reduce((m, d) => Math.max(m, d.index), 0);
      const keepPeople = (prev?.recipients || []).filter((x) => x.paid);
      const fresh = r.drafts.flatMap((d) => d.recipients.map((x) => ({ name: x.name || '', wallet: x.wallet, usdc: x.usdc, draft: offset + d.index, paid: false })));
      const drafts = [...kept, ...r.drafts.map((d) => ({
        index: offset + d.index, sig: '', slot: 0, confirmed: false, message: d.messageBase58, totalUsdc: d.totalUsdc, bytes: d.bytes, createsAccounts: d.createsAccounts,
        sim: d.simulation?.ok === true ? 'ok' : d.simulation?.ok === false ? 'failed' : 'skipped', simNote: d.simulation?.ok === false ? (d.simulation.hint || d.simulation.error || '') : (d.simulation?.skipped || ''),
      }))];
      store.update((s) => {
        s.payouts = s.payouts.filter((p) => p.id !== payoutId(vault, payday));
        s.payouts.unshift({ id: payoutId(vault, payday), vault, payday, at: Date.now(), sample: r.sample, recipients: [...keepPeople, ...fresh], drafts, totalUsdc: [...keepPeople, ...fresh].reduce((t, x) => t + x.usdc, 0) });
        s.payouts = s.payouts.slice(0, 48);
      });
      notes = [
        r.sample ? h('div', { class: 'note' }, 'Sample treasury: these drafts pay made-up wallets from a vault that does not exist, so they cannot move money. With your own vault Paydate also checks the balances and simulates each draft.') : null,
        ...r.warnings.map((w) => h('p', { class: 'small muted' }, w)),
      ].filter(Boolean);
      chosen.clear();
      render();
    } catch (e) {
      go.removeAttribute('disabled');
      clear(status).append(h('div', { class: 'err', role: 'alert' }, e.message));
    }
  }

  render();
  return card;
}

/** One stored draft: who it pays, the message for Squads, and confirmation from the executed signature. */
function draftBox(d, rec, rerender) {
  const recipients = rec.recipients.filter((r) => r.draft === d.index);
  const of = rec.drafts.length;
  const slot = h('div');
  const simLine = d.sim === 'ok' ? h('span', { class: 'badge ok', title: 'Run against the chain without signatures when it was drafted' }, 'simulates ok')
    : d.sim === 'failed' ? h('span', { class: 'badge none' }, 'simulation failed') : h('span', { class: 'badge mid', title: d.simNote }, 'not simulated');
  const sig = h('input', { class: 'field mini sig', type: 'text', placeholder: 'Signature', maxlength: '90', autocomplete: 'off', spellcheck: 'false', 'aria-label': `Signature of payout draft ${d.index}` });
  const check = h('button', { class: 'btn small-btn', type: 'button' }, 'Confirm on chain');
  check.addEventListener('click', async () => {
    clear(slot).append(h('p', { class: 'small muted' }, 'Reading the transaction from Solana…'));
    try {
      const tx = await getTx(sig.value.trim());
      const c = confirmPayout(tx, { vault: rec.vault, recipients: recipients.map((r) => ({ wallet: r.wallet, usdc: r.usdc })) });
      if (!c.ok) throw new Error(c.reason);
      store.update((s) => {
        const p = s.payouts.find((x) => x.id === rec.id);
        if (!p) return;
        const dr = p.drafts.find((x) => x.index === d.index);
        if (dr) { dr.sig = sig.value.trim(); dr.slot = c.slot || 0; dr.confirmed = true; }
        for (const r of p.recipients) if (c.paid.some((x) => x.wallet === r.wallet)) r.paid = true;
      });
      rerender();
    } catch (e) { clear(slot).append(h('div', { class: 'err', role: 'alert' }, e.message)); }
  });
  return h('div', { class: 'draft' },
    h('div', { class: 'row between' }, h('b', {}, `Draft ${d.index} of ${of}: ${usdc(d.totalUsdc)}`), simLine),
    h('div', { class: 'small' }, recipients.map((r) => `${r.name || shortAddr(r.wallet)} ${usdc(r.usdc)}`).join(', ')),
    d.createsAccounts ? h('div', { class: 'tiny muted' }, `Creates ${d.createsAccounts} token account${d.createsAccounts === 1 ? '' : 's'}, about ${(d.createsAccounts * 0.00203928).toFixed(5)} SOL of rent from the vault.`) : null,
    d.sim === 'failed' ? h('div', { class: 'err small' }, d.simNote || 'The chain refused it in simulation.') : null,
    h('ol', { class: 'steps small' },
      h('li', {}, h('span', {}, 'In Squads: Transactions, then Import Transaction. Paste the message below.')),
      h('li', {}, h('span', {}, 'Members check the recipients and amounts, approve and execute it.')),
      h('li', {}, h('span', {}, 'Paste the executed transaction\'s signature here to confirm who was paid.'))),
    h('textarea', { readonly: '', 'aria-label': `Payout draft ${d.index} message for Squads` }, d.message),
    h('div', { class: 'row' }, copyButton('Copy message', d.message), sig, check, h('span', { class: 'tiny muted' }, `${d.bytes} bytes · fee payer and source: your vault`)),
    slot);
}
