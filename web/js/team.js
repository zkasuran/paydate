import { h, $, clear, fill, mountShell, boundary, usdc, shortAddr, download, kpi } from './ui.js';
import * as store from './store.js';
import { SAMPLE_TEAM, checkMember, cleanTeam, cleanSchedule, paydays, describeSchedule, teamTotal, activeMembers, parseRoster, rosterCsv, parseAmount } from './payroll.js';
import { today, addDays, label, valid } from './dates.js';
import { payoutCard, payoutId } from './payoutui.js';
import { DEMO_VAULT } from './demo.js';
import { isAddress } from './b58.js';

mountShell('/team');
const root = $('#root');
let flash = null;

const field = (text, input) => h('label', {}, text, input);
const msg = (kind, text) => h('div', { class: kind === 'err' ? 'err' : 'note', role: kind === 'err' ? 'alert' : 'status' }, text);
// Started at the end of the module, once every helper above and below is defined.
queueMicrotask(() => boundary(root, paint));

function paint() {
  const st = store.load();
  const own = st.team.members.length > 0;
  const team = own ? st.team : cleanTeam(SAMPLE_TEAM);
  const vault = st.settings.vault;
  const t = today();
  // Planning looks at paydays after today: selling for today is too late. Paying looks at today and the last few days.
  const next = paydays(team.schedule, addDays(t, 1), 4, { inclusive: true });
  const soon = paydays(team.schedule, t, 4, { inclusive: true });
  const total = teamTotal(team.members);
  fill(root,
    h('div', { class: 'dash-head' }, h('div', {}, h('div', { class: 'eyebrow' }, 'Team'), h('h1', { class: 'h-app' }, 'Your team and payday'))),
    own ? null : h('div', { class: 'note', role: 'note' }, 'Sample team: made-up names and wallets, paid from the sample treasury so nothing can move. Add your first contributor below, or import a CSV, and it replaces the sample.'),
    flash, h('div', { class: 'summary4 mt' },
      kpi('People paid', `${activeMembers(team.members).length}`, `${team.members.length} on the team`),
      kpi('Each payday', usdc(total), 'USDC'),
      kpi('Next payday', soon[0] === t ? 'Today' : label(soon[0]), describeSchedule(team.schedule)),
      kpi('Paid from', vault ? shortAddr(vault) : 'not set', vault ? 'your treasury vault' : 'save your vault below')),
    h('div', { class: 'grid2 mt' }, vaultCard(vault), scheduleCard(team, own, soon)),
    membersCard(team, own),
    h('div', { class: 'grid2 mt' }, importCard(team, own), nextCard(team, own, vault, next[0], total)),
    payoutSection(team, own, vault, payoutDay(team.schedule, own ? vault : DEMO_VAULT, next[0])),
    dataCard());
  flash = null;
}

function vaultCard(vault) {
  const input = h('input', { class: 'field', type: 'text', value: vault || '', placeholder: 'Squads vault address', maxlength: '44', autocomplete: 'off', spellcheck: 'false', 'aria-label': 'Treasury vault address' });
  const form = h('form', { class: 'mt' }, field('Treasury vault', input), h('div', { class: 'row mt' }, h('button', { class: 'btn primary', type: 'submit' }, 'Save vault'), vault ? h('button', { class: 'btn', type: 'button', onclick: () => { store.update((s) => { s.settings.vault = ''; }); paint(); } }, 'Forget it') : null));
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const v = input.value.trim();
    if (!isAddress(v)) { flash = msg('err', 'That does not look like a Solana address.'); return paint(); }
    if (v === DEMO_VAULT) { flash = msg('err', 'That is the sample treasury. Save your own vault.'); return paint(); }
    store.update((s) => { s.settings.vault = v; });
    flash = msg('note', 'Saved. The Treasury and Plan pages now open on this vault, and payouts come from it.');
    paint();
  });
  return h('div', { class: 'card' }, h('h3', {}, 'Treasury vault'), h('p', { class: 'small muted' }, 'The Squads vault that holds the treasury. Payouts are paid from its USDC, and the Treasury and Plan pages open on it. It is kept in this browser only.'), form);
}

function scheduleCard(team, own, next) {
  const s = cleanSchedule(team.schedule);
  const kind = h('select', { class: 'field', 'aria-label': 'How often' }, [['monthly', 'Once a month'], ['weeks', 'Every few weeks']].map(([v, t]) => h('option', { value: v, selected: s.kind === v }, t)));
  const day = h('input', { class: 'field', type: 'number', min: '1', max: '28', value: String(s.day ?? 1), 'aria-label': 'Day of the month' });
  const every = h('select', { class: 'field', 'aria-label': 'Every' }, [1, 2, 4].map((n) => h('option', { value: String(n), selected: (s.every ?? 2) === n }, n === 1 ? 'Every week' : `Every ${n} weeks`)));
  const anchor = h('input', { class: 'field', type: 'date', value: s.anchor ?? addDays(today(), 7), 'aria-label': 'A payday' });
  const monthly = h('div', { class: 'inputs' }, field('Day of the month (1 to 28)', day));
  const weekly = h('div', { class: 'inputs' }, field('How often', every), field('One payday', anchor));
  const show = () => { monthly.hidden = kind.value !== 'monthly'; weekly.hidden = kind.value === 'monthly'; };
  kind.addEventListener('change', show);
  show();
  const form = h('form', { class: 'mt' }, field('Paid', kind), monthly, weekly, h('button', { class: 'btn primary mt', type: 'submit', disabled: !own, title: own ? null : 'Add a contributor first' }, 'Save schedule'));
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const sched = kind.value === 'monthly' ? { kind: 'monthly', day: Number(day.value) } : { kind: 'weeks', every: Number(every.value), anchor: valid(anchor.value) ? anchor.value : today() };
    store.update((x) => { x.team.schedule = cleanSchedule(sched); });
    flash = msg('note', `Paid ${describeSchedule(sched)}.`);
    paint();
  });
  return h('div', { class: 'card' }, h('h3', {}, 'Pay schedule'), h('p', { class: 'small muted' }, `Next paydays: ${next.map(label).join(', ')}.`), form);
}

function membersCard(team, own) {
  const err = h('div', { role: 'status' });
  const name = h('input', { class: 'field', type: 'text', maxlength: '60', placeholder: 'Name', 'aria-label': 'Name' });
  const wallet = h('input', { class: 'field', type: 'text', maxlength: '44', placeholder: 'Solana wallet', autocomplete: 'off', spellcheck: 'false', 'aria-label': 'Wallet' });
  const usd = h('input', { class: 'field', type: 'text', inputmode: 'decimal', placeholder: 'USDC per payday', 'aria-label': 'USDC per payday' });
  const note = h('input', { class: 'field', type: 'text', maxlength: '80', placeholder: 'Role or note (optional)', 'aria-label': 'Note' });
  const add = h('form', { class: 'inputs mt' }, field('Name', name), field('Wallet', wallet), field('USDC per payday', usd), field('Note', note), h('button', { class: 'btn primary', type: 'submit' }, 'Add to the team'));
  add.addEventListener('submit', (e) => {
    e.preventDefault();
    const r = checkMember({ name: name.value, wallet: wallet.value, usd: usd.value, note: note.value });
    if (r.error) { clear(err).append(msg('err', r.error)); return; }
    const st = store.load();
    if (st.team.members.some((m) => m.wallet === r.member.wallet)) { clear(err).append(msg('err', `${r.member.wallet} is already on the team.`)); return; }
    store.update((s) => { s.team.members.push(r.member); s.team = cleanTeam(s.team); });
    flash = msg('note', `${r.member.name} added: ${usdc(r.member.usd)} each payday.`);
    paint();
  });
  const edit = (wallet, fn) => { store.update((s) => { const m = s.team.members.find((x) => x.wallet === wallet); if (m) fn(m, s); s.team = cleanTeam(s.team); }); paint(); };
  const rows = team.members.map((m) => h('tr', {},
    h('td', {}, h('b', {}, m.name), m.note ? h('div', { class: 'tiny muted' }, m.note) : null),
    h('td', { class: 'mono small' }, h('a', { href: `https://solscan.io/account/${m.wallet}`, rel: 'noopener noreferrer', target: '_blank', title: m.wallet }, shortAddr(m.wallet))),
    h('td', { class: 'num' }, own ? h('input', { class: 'field mini', type: 'text', inputmode: 'decimal', value: String(m.usd), 'aria-label': `USDC per payday for ${m.name}`, onchange: (e) => { const v = parseAmount(e.target.value); if (v != null && v >= 0.01) edit(m.wallet, (x) => { x.usd = Math.round(v * 100) / 100; }); else { e.target.value = String(m.usd); } } }) : usdc(m.usd)),
    h('td', {}, h('label', { class: 'row small' }, h('input', { type: 'checkbox', checked: m.active, disabled: !own, 'aria-label': `${m.name} is paid`, onchange: (e) => edit(m.wallet, (x) => { x.active = e.target.checked; }) }), m.active ? 'paid' : 'paused')),
    h('td', {}, own ? h('button', { class: 'btn small-btn', type: 'button', onclick: () => { if (confirm(`Remove ${m.name} from the team?`)) { store.update((s) => { s.team.members = s.team.members.filter((x) => x.wallet !== m.wallet); }); paint(); } } }, 'Remove') : '')));
  return h('div', { class: 'card mt' },
    h('div', { class: 'row between' }, h('h3', {}, own ? (team.name || 'Contributors') : 'Contributors (sample)'), h('span', { class: 'muted small' }, `${usdc(teamTotal(team.members))} each payday`)),
    h('div', { class: 'tablewrap' }, h('table', { class: 'rtable mt' }, h('thead', {}, h('tr', {}, h('th', {}, 'Who'), h('th', {}, 'Wallet'), h('th', { class: 'num' }, 'USDC per payday'), h('th', {}, 'Status'), h('th', {}, ''))), h('tbody', {}, rows))),
    add, err,
    h('p', { class: 'tiny muted mt' }, 'Use each person\'s wallet address, not a token account. The payout checks every address on chain and refuses a token account or a mint.'));
}

function importCard(team, own) {
  const ta = h('textarea', { class: 'field csv', rows: '6', placeholder: 'name, wallet, usdc\nAda, 6mxG…, 7000', 'aria-label': 'Roster as CSV' });
  const out = h('div', { role: 'status' });
  const run = (replace) => {
    const st = store.load();
    const r = parseRoster(ta.value, replace ? [] : st.team.members);
    if (!r.members.length) { clear(out).append(msg('err', r.errors[0] || 'Nothing to add.'), ...r.errors.slice(1, 6).map((x) => h('p', { class: 'tiny muted' }, x))); return; }
    if (replace && own && !confirm(`Replace all ${st.team.members.length} people with ${r.members.length}?`)) return;
    store.update((s) => { s.team.members = replace ? r.members : [...s.team.members, ...r.members]; s.team = cleanTeam(s.team); });
    flash = msg('note', `${r.members.length} ${r.members.length === 1 ? 'person' : 'people'} ${replace ? 'now on the team' : 'added'}.${r.errors.length ? ` ${r.errors.length} line(s) skipped: ${r.errors.slice(0, 3).join(' ')}` : ''}`);
    paint();
  };
  const file = h('input', { type: 'file', accept: '.csv,text/csv,text/plain', 'aria-label': 'CSV file' });
  file.addEventListener('change', async () => { const f = file.files?.[0]; if (f && f.size < 200_000) ta.value = await f.text(); });
  return h('div', { class: 'card' }, h('h3', {}, 'Import or export'),
    h('p', { class: 'small muted' }, 'Paste rows of name, wallet and USDC per payday, or load a CSV. A header row is optional; extra columns active and note are read when present.'),
    ta, h('div', { class: 'row mt' }, file),
    h('div', { class: 'row mt' }, h('button', { class: 'btn primary', type: 'button', onclick: () => run(false) }, 'Add these people'), h('button', { class: 'btn', type: 'button', onclick: () => run(true) }, 'Replace the team'),
      h('button', { class: 'btn', type: 'button', onclick: () => download(own ? 'paydate-team.csv' : 'paydate-sample-team.csv', rosterCsv(team.members), 'text/csv') }, 'Download CSV')),
    out);
}

function nextCard(team, own, vault, payday, total) {
  const v = vault || (own ? null : DEMO_VAULT);
  const href = v ? `/plan?vault=${v}&need=${Math.ceil(total)}&payday=${payday}` : '/plan';
  return h('div', { class: 'card' }, h('h3', {}, `Plan for ${label(payday)}`),
    h('p', { class: 'small' }, `${usdc(total)} to ${activeMembers(team.members).length} people. Plan the sales now so the USDC is in the vault on the day.`),
    h('div', { class: 'row mt' }, h('a', { class: 'btn primary', href }, 'Plan this payroll'), h('a', { class: 'btn', href: '/today' }, 'Open today\'s sales')),
    !vault && own ? h('p', { class: 'small muted mt' }, 'Save your treasury vault first, so the plan reads its balances.') : null);
}

/** The payday to pay: today when it is payday, a payday of the last three days whose payout is drafted but not confirmed, else the next. */
function payoutDay(schedule, vault, next) {
  const t = today();
  const recent = paydays(schedule, addDays(t, -3), 1, { inclusive: true })[0];
  if (recent === t) return t;
  if (recent > t) return next;
  const rec = store.load().payouts.find((p) => p.id === payoutId(vault || '', recent));
  return rec && !store.payoutConfirmed(rec) ? recent : next;
}

function payoutSection(team, own, vault, payday) {
  if (own && !vault) return h('div', { class: 'card mt' }, h('h3', {}, 'Payout'), h('p', { class: 'small muted' }, 'Save your treasury vault above to draft the payday payout.'));
  return payoutCard({ vault: own ? vault : DEMO_VAULT, payday, members: team.members, sample: !own });
}

function dataCard() {
  const out = h('div', { role: 'status' });
  const file = h('input', { type: 'file', accept: '.json,application/json', 'aria-label': 'Backup file' });
  file.addEventListener('change', async () => {
    const f = file.files?.[0];
    if (!f) return;
    try {
      if (f.size > 2_000_000) throw new Error('That file is too large to be a Paydate backup.');
      const r = store.restore(await f.text());
      flash = msg('note', `Restored ${r.plans} plan(s), ${r.people} people and ${r.payouts} payout(s).`);
      paint();
    } catch (e) { clear(out).append(msg('err', e.message)); }
  });
  return h('div', { class: 'card mt' }, h('h3', {}, 'Your data in this browser'),
    h('p', { class: 'small muted' }, 'Plans, the team and payouts are stored in this browser only. Paydate has no account and keeps nothing on a server. Download a backup to keep it or move it to another browser; the daily agent reads the same file.'),
    h('div', { class: 'row mt' }, h('button', { class: 'btn', type: 'button', onclick: () => download(`paydate-backup-${today()}.json`, store.backup(), 'application/json') }, 'Download backup'), h('label', { class: 'btn filepick' }, 'Restore a backup', file),
      h('button', { class: 'btn', type: 'button', onclick: () => { if (confirm('Delete every plan, the team, payouts and settings in this browser?')) { store.save({}); flash = msg('note', 'Deleted. Paydate is back to the samples.'); paint(); } } }, 'Delete everything')),
    out);
}
