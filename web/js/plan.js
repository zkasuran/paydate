import { h, $, clear, mountShell, boundary, ADDRESS, money, moneyFull, usdc, icon, copyButton, download } from './ui.js';
import { getTreasury, getDraft } from './api.js';
import { plan as planFn, lumpSum, recommendWindow, URGENCY } from './planner.js';
import { windowChart } from './chart.js';
import { today, addDays, daysBetween, label, nextFirst, valid } from './dates.js';
import { draftBox } from './draftui.js';
import * as store from './store.js';
import { DEMO_VAULT, DEMO_NEED } from './demo.js';
import { teamTotal, paydays, describeSchedule, activeMembers } from './payroll.js';
import { shareLink } from './share.js';
import { planCsv, planIcs, governanceMemo } from './exporters.js';

mountShell('/plan');
const root = $('#root');
const q = new URLSearchParams(location.search);
const saved = store.load();
const st = saved.settings;
const team = saved.team;
const ownTeam = team.members.length > 0;
const teamNext = ownTeam ? paydays(team.schedule, addDays(today(), 1), 1)[0] : null;
// Never an empty page: with no address in the link and no saved vault, the page opens on the sample treasury.
const given = ADDRESS.test(q.get('vault') || '');
const startVault = given ? q.get('vault') : st.vault || DEMO_VAULT;
const real = startVault !== DEMO_VAULT;
let s = {
  vault: startVault,
  need: Number(q.get('need')) >= 1000 ? Number(q.get('need')) : real ? (ownTeam ? Math.max(1000, Math.ceil(teamTotal(team.members))) : 150_000) : DEMO_NEED,
  payday: valid(q.get('payday') || '') ? q.get('payday') : real ? teamNext || nextFirst() : addDays(today(), 7),
  costPct: st.costPct, stress: st.stress, urgency: st.urgency, volCap: st.volCap ?? 0, off: new Set(), cap: {},
};
const keepSettings = () => store.update((x) => { x.settings = { ...x.settings, costPct: s.costPct, stress: s.stress, urgency: s.urgency, volCap: s.volCap }; });
let treasury = null;
let windowOverride = null;

boundary(root, () => { paint(); if (s.vault) read(); });

function field(label_, input) { return h('label', {}, label_, input); }

function paint() {
  clear(root);
  const vault = h('input', { class: 'field', id: 'vault', type: 'text', value: s.vault, placeholder: 'Squads vault or wallet address', autocomplete: 'off', spellcheck: 'false', maxlength: '44' });
  // step 'any': a payroll such as $187,500 is not a multiple of 1000, and a step would make the browser refuse it.
  const need = h('input', { class: 'field', id: 'need', type: 'number', min: '1000', step: 'any', value: String(s.need) });
  const payday = h('input', { class: 'field', id: 'payday', type: 'date', value: s.payday });
  const cost = h('select', { class: 'field', id: 'cost' }, [0.25, 0.5, 1, 2].map((v) => h('option', { value: String(v), selected: v === s.costPct }, `${v}% per sale`)));
  const stress = h('select', { class: 'field', id: 'stress' }, [1, 3, 5].map((v) => h('option', { value: String(v), selected: v === s.stress }, v === 1 ? 'Normal depth' : `Depth ${v}× thinner`)));
  const urg = h('select', { class: 'field', id: 'urg' }, [['none', 'Sell evenly'], ['some', 'Sell volatile tokens earlier'], ['strong', 'Sell volatile tokens first']].map(([v, t]) => h('option', { value: v, selected: v === s.urgency }, t)));
  const vol = h('select', { class: 'field', id: 'vol' }, [[0, 'No volume cap'], [0.05, '5% of organic volume'], [0.1, '10% of organic volume'], [0.25, '25% of organic volume']].map(([v, t]) => h('option', { value: String(v), selected: v === s.volCap }, t)));
  const go = h('button', { class: 'btn primary big', type: 'submit' }, 'Read the treasury and plan');
  const sample = h('button', { class: 'btn big', type: 'button', onclick: () => { s = { ...s, vault: DEMO_VAULT, need: DEMO_NEED, payday: addDays(today(), 7) }; windowOverride = null; history.replaceState(null, '', `/plan?vault=${s.vault}&need=${s.need}&payday=${s.payday}`); paint(); read(); } }, 'Try a sample treasury');
  const form = h('form', { class: 'card' }, h('div', { class: 'inputs' },
    field('Treasury address', vault), field('Payroll in USDC', need), field('Payday', payday), field('Most you will pay per sale', cost), field('Bad-market test', stress), field('Selling order', urg), field('Each day, sell at most', vol)),
    h('div', { class: 'row mt' }, go, sample, h('span', { class: 'muted small' }, 'Read-only. Paydate drafts sales for your multisig to approve. It never signs.')));
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const v = vault.value.trim();
    if (!ADDRESS.test(v)) return msg('That does not look like a Solana address.');
    s = { ...s, vault: v, need: Math.max(1000, Number(need.value) || 0), payday: valid(payday.value) ? payday.value : s.payday, costPct: Number(cost.value), stress: Number(stress.value), urgency: urg.value, volCap: Number(vol.value) };
    keepSettings();
    history.replaceState(null, '', `/plan?vault=${s.vault}&need=${s.need}&payday=${s.payday}`);
    windowOverride = null;
    read();
  });
  for (const el of [cost, stress, urg, vol]) el.addEventListener('change', () => { s = { ...s, costPct: Number(cost.value), stress: Number(stress.value), urgency: urg.value, volCap: Number(vol.value) }; keepSettings(); if (treasury) result(); });
  root.append(
    h('div', { class: 'dash-head' }, h('div', {}, h('div', { class: 'eyebrow' }, 'Plan a payroll'), h('h1', { class: 'h-app' }, 'Pay your team without dumping the treasury'))),
    teamHint(need, payday), form, h('div', { id: 'msg', role: 'status' }), h('div', { id: 'out', class: 'mt' }));
}

/** The team's payroll, offered when it is not what the form holds. */
function teamHint(needInput, paydayInput) {
  if (!ownTeam) return h('p', { class: 'small muted' }, 'Tip: add your contributors on the ', h('a', { href: '/team' }, 'Team page'), ' and the payroll and payday fill in here.');
  const exact = teamTotal(team.members);
  const total = Math.ceil(exact);
  const same = Math.ceil(s.need) === total && s.payday === teamNext;
  return h('div', { class: 'note' }, `Your team: ${activeMembers(team.members).length} people, ${usdc(exact)} each payday, paid ${describeSchedule(team.schedule)}. Next payday ${label(teamNext)}.`,
    same ? null : h('button', { class: 'btn small-btn hint-btn', type: 'button', onclick: () => { needInput.value = String(total); paydayInput.value = teamNext; } }, 'Use the team payroll'));
}

function msg(t) { const m = $('#msg'); if (m) clear(m).append(h('div', { class: 'err', role: 'alert' }, t)); }

async function read() {
  const out = $('#out');
  clear($('#msg'));
  clear(out).append(h('div', { class: 'card' }, h('div', { class: 'skel' }), h('p', { class: 'muted small mt', role: 'status' }, 'Reading balances, measuring how each token sells at several sizes and checking how deep the pools are. This takes up to half a minute.')));
  try {
    treasury = await getTreasury(s.vault, s.need);
    // The first real vault read becomes the saved treasury, so the other pages open on it.
    if (s.vault !== DEMO_VAULT && !store.load().settings.vault) store.update((x) => { x.settings.vault = s.vault; });
    result();
  } catch (e) { clear(out).append(h('div', { class: 'err', role: 'alert' }, e.message)); }
}

/** The volume a day's sale is sized against: Jupiter's organic volume when known, which leaves out bot round trips. */
const dailyVolume = (a) => a.market?.organicVolume24hUsd ?? a.market?.volume24hUsd ?? null;

function inputsFor() {
  return treasury.assets.filter((a) => a.status === 'ok' && !s.off.has(a.mint)).map((a) => {
    const v = dailyVolume(a);
    const volCap = s.volCap > 0 && v > 0 ? v * s.volCap : Infinity;
    const cap = Math.min(a.participationCapUsd ?? Infinity, volCap);
    return {
      mint: a.mint, symbol: a.symbol, valueUsd: a.valueUsd, curve: a.curve, volClass: a.volClass,
      maxSellFraction: s.cap[a.mint] ?? a.maxSellFraction ?? 0.5, participationCapUsd: Number.isFinite(cap) ? cap : undefined,
    };
  });
}

function result() {
  const out = $('#out');
  const assets = inputsFor();
  const until = daysBetween(today(), s.payday);
  clear(out);
  if (until < 1) return out.append(h('div', { class: 'err' }, 'Payday is today or in the past. Pick a date at least one day ahead.'));
  const free = [{ usd: treasury.usdcUsd }];
  const base = { needUsd: s.need, assets, stress: s.stress, costLimit: s.costPct / 100, urgency: URGENCY[s.urgency], freeLanes: free };
  const maxDays = Math.min(14, until);
  const rec = recommendWindow(base, { maxDays });
  const days = windowOverride ?? rec.days ?? maxDays;
  const p = planFn({ ...base, days });
  const lump = lumpSum({ needUsd: s.need, assets, stress: s.stress, freeLanes: free });
  const startDate = addDays(s.payday, -days);
  const saving = lump.feasible ? lump.costUsd - p.costUsd : null;

  if (treasury.sample) out.append(h('div', { class: 'note', role: 'note' }, 'Sample treasury. The balances are made up. Prices, sale quotes and pool depth are live, so this is a real plan for these balances.'));
  out.append(summary(p, lump, saving, startDate, days, rec, until));
  if (p.raiseUsd > 0) {
    out.append(h('div', { class: 'grid2 mt' }, h('div', { class: 'card' }, h('h3', {}, 'What more days buy'), h('p', { class: 'muted small' }, 'Cost of the best plan for each number of selling days.'), windowChart(rec.rows, days)), assetsCard()));
    out.append(h('h3', { class: 'mt' }, 'Day by day'), schedule(p, startDate));
    out.append(h('div', { class: 'row mt' },
      h('button', { class: 'btn primary', type: 'button', onclick: () => savePlan(p, startDate, lump) }, icon('bell'), 'Save this plan and use it on Today'),
      h('label', { class: 'small muted' }, 'Window ', h('select', { class: 'field winsel', onchange: (e) => { windowOverride = Number(e.target.value); result(); } }, Array.from({ length: maxDays }, (_, i) => h('option', { value: String(i + 1), selected: i + 1 === days }, `${i + 1} day${i ? 's' : ''}`))))));
    out.append(shareCard(toSaved(p, startDate, lump)));
  } else out.append(assetsCard());
  out.append(marketCard());
  const notes = [];
  if (treasury.skipped) notes.push(`${treasury.skipped} smaller holdings are left out.`);
  if (treasury.assets.some((a) => a.status !== 'ok')) notes.push('Some tokens could not be quoted and are left out of the plan.');
  notes.push('Selling uses Jupiter routes. Vault shares and lending positions are not planned yet.');
  out.append(h('div', { class: 'note mt' }, notes.join(' ')));
}

function summary(p, lump, saving, startDate, days, rec, until) {
  const cards = [];
  const k = (title, big, sub) => h('div', { class: 'card sumcard' }, h('div', { class: 'muted small' }, title), h('div', { class: 'kpi' }, big), sub ? h('div', { class: 'muted small' }, sub) : null);
  let head;
  if (p.raiseUsd <= 0) head = `You already hold ${moneyFull(treasury.usdcUsd)} in USDC. Nothing to sell for this payroll.`;
  else if (!p.feasible) head = `This payroll cannot be raised inside your cost limit. ${moneyFull(p.shortfallUsd)} is short even over ${days} days.`;
  else if (saving != null && saving < 25) head = `Selling it all the day before costs about ${moneyFull(lump.costUsd)}. Scheduling saves almost nothing here, so you can skip it.`;
  else head = `Start selling on ${label(startDate)}. Raise ${money(p.raiseUsd)} over ${days} day${days > 1 ? 's' : ''} for about ${moneyFull(p.costUsd)}${saving != null ? `, ${moneyFull(saving)} less than selling it all at once` : ''}.`;
  cards.push(k('To raise', money(p.raiseUsd), p.freeUsd > 0 ? `after ${money(p.freeUsd)} USDC already held` : 'no USDC on hand'));
  cards.push(k('Start selling', p.raiseUsd > 0 ? label(startDate) : 'n/a', rec.days == null && p.raiseUsd > 0 ? 'no window fits your limit' : `${days} day${days > 1 ? 's' : ''}, payday ${label(s.payday)}`));
  cards.push(k('Expected cost', p.raiseUsd > 0 && p.feasible ? moneyFull(p.costUsd) : 'n/a', p.raiseUsd > 0 && p.feasible ? `${p.avgCostBps.toFixed(1)} bps of what you sell` : ''));
  cards.push(k('If sold in one day', lump.feasible ? moneyFull(lump.costUsd) : 'cannot', lump.feasible ? `${lump.avgCostBps.toFixed(1)} bps` : `short ${money(lump.shortfallUsd)}`));
  return h('div', {}, h('p', { class: 'headline' }, head), h('div', { class: 'summary4 mt' }, cards));
}

function assetsCard() {
  const rows = treasury.assets.map((a) => {
    const cov = (a.routes || []).map((r) => r.coverage).filter(Boolean);
    const best = cov.includes('cross-checked') ? 'cross-checked' : cov.includes('chain only') ? 'chain only' : cov.includes('network only') ? 'network only' : 'none';
    const cls = best === 'cross-checked' ? 'ok' : best === 'none' ? 'none' : 'mid';
    const on = !s.off.has(a.mint);
    return h('tr', {},
      h('td', {}, h('label', { class: 'row' }, h('input', { type: 'checkbox', checked: on && a.status === 'ok', disabled: a.status !== 'ok', 'aria-label': `Include ${a.symbol}`, onchange: (e) => { if (e.target.checked) s.off.delete(a.mint); else s.off.add(a.mint); result(); } }), h('b', {}, a.symbol))),
      h('td', { class: 'num' }, money(a.valueUsd)),
      h('td', {}, a.status === 'ok' ? h('select', { class: 'field mini', 'aria-label': `Most of ${a.symbol} to sell`, onchange: (e) => { s.cap[a.mint] = Number(e.target.value); result(); } }, [0.25, 0.5, 1].map((v) => h('option', { value: String(v), selected: (s.cap[a.mint] ?? a.maxSellFraction ?? 0.5) === v }, `${v * 100}%`))) : h('span', { class: 'muted small' }, a.status === 'no_route' ? 'no route' : 'unavailable')),
      h('td', {}, a.status === 'ok' ? h('span', { class: `badge ${cls}` }, best) : ''),
      h('td', { class: 'num' }, a.participationCapUsd ? money(a.participationCapUsd) : 'none'));
  });
  return h('div', { class: 'card' }, h('h3', {}, 'What it can sell'), h('p', { class: 'muted small' }, 'Depth is the pool liquidity behind each sale, read from chain and bought from Telegraph miners. A sale stays under 10% of the pools it goes through.'),
    h('table', { class: 'rtable' }, h('thead', {}, h('tr', {}, h('th', {}, 'Token'), h('th', { class: 'num' }, 'Held'), h('th', {}, 'Sell up to'), h('th', {}, 'Depth check'), h('th', { class: 'num' }, 'Cap per day'))), h('tbody', {}, rows)),
    h('p', { class: 'tiny muted mt' }, treasury.network?.enabled ? `Paid depth answers from Telegraph this read: ${(treasury.assets.flatMap((a) => (a.routes || []).flatMap((r) => r.purchases || []))).filter((x) => x.ok).length}. See What we bought.` : 'This server read depth from chain only. Paid Telegraph answers are off here.'));
}

function marketCard() {
  const rows = treasury.assets.filter((a) => a.market || a.supply || a.priceCheck).map((a) => {
    const v = dailyVolume(a);
    const pc = a.priceCheck;
    return h('tr', {},
      h('td', {}, h('b', {}, a.symbol)),
      h('td', { class: 'num' }, a.market?.mcapUsd ? money(a.market.mcapUsd) : 'n/a'),
      h('td', { class: 'num' }, a.market?.volume24hUsd ? money(a.market.volume24hUsd) : 'n/a', a.market?.organicVolume24hUsd != null ? h('div', { class: 'tiny muted' }, `${money(a.market.organicVolume24hUsd)} organic`) : null),
      h('td', { class: 'num' }, a.supply?.heldPct != null ? `${a.supply.heldPct < 0.01 ? '<0.01' : a.supply.heldPct.toFixed(2)}%` : 'n/a', a.supply?.supplyFixed === false ? h('div', { class: 'tiny muted' }, 'supply can grow') : null),
      h('td', {}, pc ? h('span', { class: `badge ${pc.verdict === 'agrees' ? 'ok' : pc.verdict === 'loose' ? 'mid' : 'none'}`, title: `Jupiter $${pc.jupiterUsd} against DexScreener $${pc.dexscreenerUsd}` }, `${(pc.spreadBps / 100).toFixed(2)}% apart`) : h('span', { class: 'muted small' }, 'no second price')),
      h('td', { class: 'num' }, v && s.volCap > 0 ? money(v * s.volCap) : v ? 'off' : 'n/a'));
  });
  if (!rows.length) return h('div');
  return h('div', { class: 'card mt' }, h('h3', {}, 'Market check'), h('p', { class: 'muted small' }, 'Read alongside the plan, from the same answers Paydate serves as Telegraph miners: market cap and 24-hour volume from Jupiter\'s index, the treasury\'s share of each token\'s supply from its mint account, and the price checked against DexScreener\'s pools. Turn on a volume cap above to keep each day under a share of organic volume.'),
    h('table', { class: 'rtable' }, h('thead', {}, h('tr', {}, h('th', {}, 'Token'), h('th', { class: 'num' }, 'Market cap'), h('th', { class: 'num' }, '24h volume'), h('th', { class: 'num' }, 'You hold'), h('th', {}, 'Price check'), h('th', { class: 'num' }, 'Volume cap per day'))), h('tbody', {}, rows)));
}

function schedule(p, startDate) {
  const t = today();
  const list = h('div', { class: 'list' });
  p.days.forEach((d) => {
    const date = addDays(startDate, d.day);
    const total = d.sales.reduce((x, y) => x + y.usd, 0);
    const cost = d.sales.reduce((x, y) => x + y.costUsd, 0);
    const row = h('div', { class: `dayrow${date === t ? ' today' : ''}` },
      h('div', {}, h('b', {}, label(date)), h('div', { class: 'small muted' }, date === t ? 'today' : `day ${d.day + 1}`)),
      h('div', {}, d.sales.length ? d.sales.map((x) => saleLine(x, date)) : h('span', { class: 'muted small' }, 'Nothing to sell')),
      h('div', { class: 'num' }, h('b', {}, money(total)), h('div', { class: 'small muted' }, `cost ${moneyFull(cost)}`)));
    list.append(row);
  });
  return list;
}

function saleLine(x, date) {
  const a = treasury.assets.find((y) => y.mint === x.mint);
  const slot = h('div');
  const btn = h('button', { class: 'btn small-btn', type: 'button', onclick: async () => {
    btn.setAttribute('disabled', ''); clear(slot);
    try {
      const raw = BigInt(Math.max(1, Math.floor((x.usd / a.price) * 10 ** a.decimals))).toString();
      const d = await getDraft(s.vault, x.mint, raw);
      slot.append(draftBox(d, x, date));
    } catch (e) { slot.append(h('div', { class: 'err' }, e.message)); }
    btn.removeAttribute('disabled');
  } }, 'Draft for Squads');
  const v = dailyVolume(a);
  const kind = a.market?.organicVolume24hUsd != null ? '24h organic volume' : '24h volume';
  return h('div', { class: 'sale' }, h('div', {}, h('b', {}, x.symbol), ` ${moneyFull(x.usd)}`, h('span', { class: 'muted small' }, ` · cost ${x.costPct.toFixed(2)}%${v > 0 ? ` · ${((x.usd / v) * 100).toFixed(1)}% of ${kind}` : ''}`)), btn, slot);
}

/** The plan in its saved form: what Today, Report, share links and the daily agent read. */
function toSaved(p, startDate, lump) {
  const sales = p.days.flatMap((d) => d.sales.map((x) => {
    const a = treasury.assets.find((y) => y.mint === x.mint);
    return { date: addDays(startDate, d.day), mint: x.mint, symbol: x.symbol, usd: Math.round(x.usd), decimals: a.decimals, price: a.price, expectedCostUsd: Math.round(x.costUsd * 100) / 100, done: false, doneUsd: 0 };
  }));
  return { id: `${s.vault.slice(0, 6)}-${s.payday}`, vault: s.vault, payday: s.payday, start: startDate, needUsd: s.need, costPct: s.costPct, created: Date.now(), expectedCostUsd: Math.round(p.costUsd), lumpCostUsd: Number.isFinite(lump.costUsd) ? Math.round(lump.costUsd) : 0, sample: s.vault === DEMO_VAULT, sales };
}

/** Send the plan to the people who approve it: a link, a memo for the governance channel, a calendar, a CSV. */
function shareCard(plan) {
  const people = ownTeam && plan.vault !== DEMO_VAULT ? activeMembers(team.members).length : null;
  return h('div', { class: 'card mt' }, h('h3', {}, 'Share it with your co-signers'),
    h('p', { class: 'small muted' }, 'The link carries the whole plan inside it, after the # so no server sees it. A co-signer opens it on the Today page and sees the same schedule and drafts.'),
    h('div', { class: 'row mt' },
      copyButton('Copy share link', () => shareLink(plan, location.origin)),
      copyButton('Copy governance memo', governanceMemo(plan, { team: people ? { people } : null, sample: plan.sample })),
      h('button', { class: 'btn', type: 'button', onclick: () => download(`paydate-${plan.payday}.ics`, planIcs(plan, { url: `${location.origin}/today` }), 'text/calendar') }, 'Add sale days to a calendar'),
      h('button', { class: 'btn', type: 'button', onclick: () => download(`paydate-${plan.payday}.csv`, planCsv(plan), 'text/csv') }, 'Download CSV')));
}

function savePlan(p, startDate, lump) {
  const plan = toSaved(p, startDate, lump);
  store.update((x) => {
    x.plans = x.plans.filter((y) => !(y.vault === plan.vault && y.payday === plan.payday));
    x.plans.unshift(plan);
    x.plans = x.plans.slice(0, 24);
  });
  location.href = '/today';
}
