import { h, $, clear, mountShell, boundary, money, moneyFull, grade, kpi } from './ui.js';
import { getTreasury } from './api.js';
import * as store from './store.js';
import { DEMO_VAULT, DEMO_NEED } from './demo.js';
import { isAddress } from './b58.js';
import { teamTotal, cycleDays, activeMembers } from './payroll.js';
import { runway, describeRunway, runwaySpan, PRICE_PATHS } from './runway.js';
import { exitReadiness, readyShare, riskFlags } from './risk.js';
import { runwayChart } from './chart.js';
import { getIntel, chip, usdShort } from './intel-ui.js';

mountShell('/treasury');
const root = $('#root');
const q = new URLSearchParams(location.search);
const st = store.load();
const ownTeam = st.team.members.length > 0;
let vault = isAddress(q.get('vault') || '') ? q.get('vault') : st.settings.vault || DEMO_VAULT;
let treasury = null;
const costLimit = st.settings.costPct / 100;
const payrollFor = (v) => (v === DEMO_VAULT ? DEMO_NEED : ownTeam ? teamTotal(st.team.members) : 100_000);

boundary(root, () => { paint(); read(); });

function paint() {
  const input = h('input', { class: 'field', type: 'text', value: vault, maxlength: '44', autocomplete: 'off', spellcheck: 'false', placeholder: 'Squads vault or wallet address', 'aria-label': 'Treasury address' });
  const form = h('form', { class: 'card' }, h('div', { class: 'row' }, h('div', { class: 'grow' }, input), h('button', { class: 'btn primary', type: 'submit' }, 'Read the treasury'), h('button', { class: 'btn', type: 'button', onclick: () => { vault = DEMO_VAULT; paint(); read(); } }, 'Sample treasury')),
    h('p', { class: 'small muted mt' }, 'Read-only. Balances from Solana, prices and quotes from Jupiter, a second price from DexScreener, depth from the pools themselves.'));
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const v = input.value.trim();
    if (!isAddress(v)) { clear($('#out')).append(h('div', { class: 'err', role: 'alert' }, 'That does not look like a Solana address.')); return; }
    vault = v;
    history.replaceState(null, '', `/treasury?vault=${v}`);
    read();
  });
  clear(root).append(h('div', { class: 'dash-head' }, h('div', {}, h('div', { class: 'eyebrow' }, 'Treasury'), h('h1', { class: 'h-app' }, 'Can the treasury pay the team?'))), form, h('div', { id: 'out', class: 'mt' }));
}

async function read() {
  const out = $('#out');
  clear(out).append(h('div', { class: 'card' }, h('div', { class: 'skel' }), h('p', { class: 'muted small mt', role: 'status' }, 'Reading balances, measuring how each token sells and checking the pools. This takes up to half a minute.')));
  try { treasury = await getTreasury(vault, payrollFor(vault)); result(); }
  catch (e) { clear(out).append(h('div', { class: 'err', role: 'alert' }, e.message)); }
}

function result() {
  const out = clear($('#out'));
  const t = treasury;
  const payroll = payrollFor(vault);
  const ok = t.assets.filter((a) => a.status === 'ok');
  const stables = t.usdcUsd + t.assets.filter((a) => a.volClass === 'stable').reduce((s, a) => s + a.valueUsd, 0);
  const base = runway({ assets: ok, usdcUsd: t.usdcUsd, payrollUsd: payroll, cycleDays: ownTeam && vault !== DEMO_VAULT ? cycleDays(st.team.schedule) : 30.44, costLimit });
  const ready = readyShare(t.assets, { days: 7, costLimit });
  if (t.sample) out.append(h('div', { class: 'note', role: 'note' }, 'Sample treasury. The balances are made up. Prices, quotes and pool depth are live.'));
  out.append(h('div', { class: 'summary4' },
    kpi('Treasury value', money(t.totalUsd), `${t.assets.length} tokens and USDC`),
    kpi('Stablecoins on hand', money(stables), payroll ? `${(stables / payroll).toFixed(1)} paydays of ${money(payroll)}` : ''),
    kpi('Payroll runway', base.funded === Infinity ? 'n/a' : `${base.funded}${base.stop ? '' : '+'} payday${base.funded === 1 && base.stop ? '' : 's'}`, `at ${money(payroll)} a payday, prices flat`),
    kpi('Sells within a week', ready == null ? 'n/a' : `${Math.round(ready * 100)}%`, `of token value, at ${st.settings.costPct}% a sale`)));
  out.append(beforePayday(payroll));
  out.append(holdingsCard(t), risksCard(t, payroll), runwayCard(t, payroll));
  out.append(h('div', { class: 'note mt' }, `Days to sell assume one sale a day, each at or under ${st.settings.costPct}% against a tiny sale, under 10% of each pool and no sale larger than the biggest quote measured. The runway sells with the same planner as the Plan page, a week before each payday, with depth refilling between days. Real markets move: read it again before a big decision.`));
}

function holdingsCard(t) {
  const rows = t.assets.map((a) => {
    const e = exitReadiness(a, { costLimit, stress: 3 });
    const pc = a.priceCheck;
    return h('tr', {},
      h('td', {}, h('b', {}, a.symbol), h('div', { class: 'tiny muted' }, a.volClass === 'lst' ? 'liquid staking' : a.volClass)),
      h('td', { class: 'num' }, money(a.valueUsd), h('div', { class: 'tiny muted' }, `${((a.valueUsd / t.totalUsd) * 100).toFixed(1)}%`)),
      h('td', { class: 'num' }, a.price ? `$${a.price < 1 ? a.price.toPrecision(3) : a.price.toLocaleString('en-US', { maximumFractionDigits: 2 })}` : 'n/a', pc ? h('div', {}, h('span', { class: `badge ${pc.verdict === 'agrees' ? 'ok' : pc.verdict === 'loose' ? 'mid' : 'none'}`, title: `DexScreener $${pc.dexscreenerUsd}` }, `${(pc.spreadBps / 100).toFixed(2)}% off DexScreener`)) : null),
      h('td', { class: 'num' }, a.market?.mcapUsd ? money(a.market.mcapUsd) : 'n/a'),
      h('td', { class: 'num' }, a.market?.organicVolume24hUsd != null ? money(a.market.organicVolume24hUsd) : a.market?.volume24hUsd ? money(a.market.volume24hUsd) : 'n/a', a.market?.volume24hUsd ? h('div', { class: 'tiny muted' }, `of ${money(a.market.volume24hUsd)}`) : null),
      h('td', { class: 'num' }, a.supply?.heldPct != null ? `${a.supply.heldPct < 0.01 ? '<0.01' : a.supply.heldPct.toFixed(2)}%` : 'n/a', a.supply?.supplyFixed === false && a.volClass === 'volatile' ? h('div', { class: 'tiny muted' }, 'supply can grow') : null),
      h('td', { class: 'num' }, e.daysNow == null ? 'cannot' : `${e.daysNow} / ${e.daysStress ?? 'never'}`),
      h('td', {}, grade(e.grade, 'sm')));
  });
  rows.push(h('tr', {}, h('td', {}, h('b', {}, 'USDC'), h('div', { class: 'tiny muted' }, 'cash')), h('td', { class: 'num' }, money(t.usdcUsd), h('div', { class: 'tiny muted' }, `${((t.usdcUsd / t.totalUsd) * 100).toFixed(1)}%`)), h('td', { class: 'num' }, '$1'), h('td', {}), h('td', {}), h('td', {}), h('td', { class: 'num' }, 'now'), h('td', {}, grade('A', 'sm'))));
  return h('div', { class: 'card mt' }, h('h3', {}, 'Holdings'),
    h('p', { class: 'muted small' }, `Organic volume is Jupiter's estimate of trading not done by bots. Days to sell all: at normal depth, then with depth 3x thinner. Grade A sells within a day even when thin, B within a week, C a month, D three months, E longer or never.`),
    h('div', { class: 'tablewrap' }, h('table', { class: 'rtable mt' }, h('thead', {}, h('tr', {}, h('th', {}, 'Token'), h('th', { class: 'num' }, 'Value'), h('th', { class: 'num' }, 'Price'), h('th', { class: 'num' }, 'Market cap'), h('th', { class: 'num' }, 'Organic 24h volume'), h('th', { class: 'num' }, 'You hold'), h('th', { class: 'num' }, 'Days to sell all'), h('th', {}, 'Grade'))), h('tbody', {}, rows))),
    t.skipped ? h('p', { class: 'tiny muted mt' }, `${t.skipped} smaller holdings are left out.`) : null);
}

function risksCard(t, payroll) {
  const flags = riskFlags(t, { costLimit, stress: 3, payrollUsd: payroll });
  const cls = { high: 'none', medium: 'mid', info: 'ok' };
  return h('div', { class: 'card mt' }, h('h3', {}, 'Before the next payday'),
    flags.length ? h('ul', { class: 'flags' }, flags.map((f) => h('li', {}, h('span', { class: `badge ${cls[f.level]}` }, f.level === 'info' ? 'note' : f.level), h('span', {}, f.text))))
      : h('p', { class: 'small' }, 'Nothing stands out: prices agree, no holding dominates and every token sells within a few days.'));
}

function runwayCard(t, payroll) {
  const ok = t.assets.filter((a) => a.status === 'ok');
  const f = {
    payroll: h('input', { class: 'field', type: 'number', min: '0', step: '1000', value: String(Math.round(payroll)), 'aria-label': 'Payroll per payday' }),
    cycle: h('select', { class: 'field', 'aria-label': 'Paid' }, [['30.44', 'Monthly'], ['14', 'Every 2 weeks'], ['7', 'Weekly']].map(([v, l]) => h('option', { value: v, selected: Number(v) === (ownTeam && vault !== DEMO_VAULT ? cycleDays(st.team.schedule) : 30.44) }, l))),
    path: h('select', { class: 'field', 'aria-label': 'Prices' }, Object.entries(PRICE_PATHS).map(([k, p]) => h('option', { value: k }, p.label))),
    reserve: h('select', { class: 'field', 'aria-label': 'Keep in reserve' }, [[0, 'Sell everything if needed'], [0.25, 'Keep 25% of each token'], [0.5, 'Keep 50% of each token']].map(([v, l]) => h('option', { value: String(v) }, l))),
    stress: h('select', { class: 'field', 'aria-label': 'Depth' }, [[1, 'Normal depth'], [3, 'Depth 3x thinner']].map(([v, l]) => h('option', { value: String(v) }, l))),
  };
  const res = h('div', { class: 'mt' });
  const calc = () => {
    const cd = Number(f.cycle.value);
    const r = runway({ assets: ok, usdcUsd: t.usdcUsd, payrollUsd: Number(f.payroll.value) || 0, cycleDays: cd, drop: PRICE_PATHS[f.path.value].drop, reservePct: Number(f.reserve.value), stress: Number(f.stress.value), costLimit, maxCycles: cd < 20 ? 104 : 60 });
    clear(res).append(
      h('p', { class: 'headline' }, describeRunway(r, { cycleDays: cd })),
      h('div', { class: 'summary4 mt' },
        kpi('Paydays funded', r.funded === Infinity ? 'n/a' : r.stop ? String(r.funded) : `${r.funded}+`, r.funded === Infinity ? '' : runwaySpan(r, cd)),
        kpi('Selling cost', moneyFull(r.totalCostUsd), 'over those paydays'),
        kpi('Runs out first', r.firstOut ? r.firstOut.symbol : r.stop ? 'no single token' : 'nothing', r.firstOut ? `at payday ${r.firstOut.cycle}` : r.stop ? `none sells out before payday ${r.stop.cycle}` : 'within the paydays modelled'),
        kpi('Stops because', r.stop ? (r.stop.reason === 'empty' ? 'holdings run out' : 'depth') : 'it does not', r.stop ? `short ${money(r.stop.shortfallUsd)} at payday ${r.stop.cycle}` : '')),
      h('div', { class: 'mt' }, runwayChart(r)));
  };
  for (const el of Object.values(f)) el.addEventListener('change', calc);
  calc();
  return h('div', { class: 'card mt' }, h('h3', {}, 'Payroll runway'),
    h('p', { class: 'muted small' }, `How many paydays the treasury funds if it sells with Paydate each time${activeMembers(st.team.members).length && vault !== DEMO_VAULT ? ', at your team\'s payroll' : ''}. USDC on hand pays first.`),
    h('div', { class: 'inputs mt' }, h('label', {}, 'Payroll per payday', f.payroll), h('label', {}, 'Paid', f.cycle), h('label', {}, 'Prices', f.path), h('label', {}, 'Reserve', f.reserve), h('label', {}, 'Depth', f.stress)),
    res);
}

/** Three live checks next to the payroll: the token it is paid in, the nodes the payout depends on and what the payout costs. */
function beforePayday(payroll) {
  const people = ownTeam && vault !== DEMO_VAULT ? Math.max(1, activeMembers(st.team.members).length) : 20;
  const each = Math.max(1, Math.round(payroll / people));
  const cell = (title, href, link) => {
    const body = h('div', { class: 'small muted mt' }, 'Reading…');
    return { body, box: h('div', {}, h('div', { class: 'muted small' }, title), body, h('a', { class: 'small', href }, link)) };
  };
  const usdc = cell('USDC, the token you pay in', '/stablecoins', 'Stablecoin watch');
  const nodes = cell('Solana RPC nodes', '/infra', 'Endpoint health');
  const fees = cell(`Fees to pay ${people} ${people === 1 ? 'person' : 'people'}`, '/rails', 'Compare rails');
  const show = (cellObj, ...kids) => clear(cellObj.body).append(...kids);
  const fail = (cellObj) => clear(cellObj.body).append('Not available just now.');
  getIntel('stable', { asset: 'USDC' }).then((r) => {
    if (!r.ok) return fail(usdc);
    const d = r.data;
    show(usdc, h('div', { class: 'kpi' }, d.price_usd == null ? 'n/a' : `$${d.price_usd.toFixed(4)}`), chip(d.peg_status === 'on_peg' ? 'On peg' : d.peg_status === 'watch' ? 'Watch' : d.peg_status === 'off_peg' ? 'Off peg' : 'No price', d.peg_status === 'on_peg' ? 'ok' : d.peg_status === 'watch' ? 'warn' : 'bad'), ' ', h('span', { class: 'small muted' }, `${usdShort(d.circulating_usd)} supply`));
  });
  getIntel('infra', { rpc: 'solana' }).then((r) => {
    if (!r.ok) return fail(nodes);
    const d = r.data;
    show(nodes, h('div', { class: 'kpi' }, `${d.healthy} of ${d.total}`), chip(d.healthy === d.total ? 'All healthy' : d.healthy ? 'Some behind' : 'Down', d.healthy === d.total ? 'ok' : d.healthy ? 'warn' : 'bad'), ' ', h('span', { class: 'small muted' }, `slot ${d.head_block?.toLocaleString('en-US') ?? 'n/a'}`));
  });
  getIntel('rails', { amount: each, recipients: people, chains: 'solana,ethereum,base' }).then((r) => {
    if (!r.ok) return fail(fees);
    const d = r.data;
    const sol = d.rails.find((x) => x.chain === 'solana');
    const eth = d.rails.find((x) => x.chain === 'ethereum');
    const dollars = (x) => (x >= 0.01 ? `$${x.toFixed(2)}` : x >= 0.0001 ? `$${x.toFixed(4)}` : 'under $0.0001');
    show(fees, h('div', { class: 'kpi' }, sol ? dollars(sol.batch_total_usd) : dollars(d.rails[0].batch_total_usd)), h('span', { class: 'small muted' }, `${sol ? 'on Solana' : `on ${d.rails[0].name}`}${eth ? `, ${dollars(eth.batch_total_usd)} on Ethereum` : ''}`));
  });
  return h('div', { class: 'card mt' }, h('h3', {}, 'Before payday'), h('p', { class: 'small muted' }, 'Live checks on what the payout depends on.'), h('div', { class: 'trio mt' }, usdc.box, nodes.box, fees.box));
}
