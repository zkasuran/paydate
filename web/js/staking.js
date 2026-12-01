import { h, $, clear, mountShell, boundary, kpi } from './ui.js';
import { getIntel, num, chip, loading, problem, demoRow, worthKnowing, fill, askTelegraph } from './intel-ui.js';

mountShell('/staking');
const root = $('#root');

const field = (name, label, value, hint) => h('label', {}, label, h('input', { class: 'field', name, type: 'text', inputmode: 'decimal', value, placeholder: hint, maxlength: '8', autocomplete: 'off', 'aria-label': label }));

function validatorsView(d) {
  const n = d.network;
  return h('div', { class: 'stack' },
    h('div', { class: 'summary4' },
      kpi('Pass your filters', num(d.matches), `of ${num(n.validators)} voting validators`),
      kpi('Stake on Solana', `${(n.total_stake_sol / 1e6).toFixed(0)}M SOL`, 'All voting validators'),
      kpi('A third of stake', `${n.nakamoto_coefficient} validators`, 'Fewer means more concentrated'),
      kpi('Top ten hold', `${n.top10_share_pct}%`, 'Of all stake')),
    h('div', { class: 'card' }, h('div', { class: 'tablewrap' }, h('table', { class: 'tbl' },
      h('thead', {}, h('tr', {}, ['#', 'Validator', 'Commission', 'Skip rate', 'Stake', 'APY', 'Score'].map((t, i) => h('th', { class: i > 1 ? 'num' : '' }, t)))),
      h('tbody', {}, d.validators.map((v) => h('tr', {},
        h('td', {}, v.rank),
        h('td', {}, h('a', { href: v.explorer, rel: 'noopener' }, v.name), ' ', v.jito ? chip('Jito', 'ok') : null, v.in_superminority ? chip('Top third') : null, h('div', { class: 'tiny muted' }, [v.country, v.data_center].filter(Boolean).join(' · '))),
        h('td', { class: 'num' }, `${v.commission_pct}%`), h('td', { class: 'num' }, `${v.skip_rate_pct}%`), h('td', { class: 'num' }, `${num(v.stake_sol)} SOL`), h('td', { class: 'num' }, v.apy_pct == null ? 'n/a' : `${v.apy_pct}%`), h('td', { class: 'num' }, v.wiz_score ?? 'n/a')))))),
      h('p', { class: 'tiny muted mt' }, d.note)));
}

function poolsView(d) {
  const j = d.pools.jitosol;
  const l = d.pools.lido_steth;
  return h('div', { class: 'card' }, h('h3', {}, 'Liquid staking rates'),
    h('div', { class: 'stack mt' },
      j ? h('div', {}, h('div', { class: 'muted small' }, 'JitoSOL on Solana'), h('div', { class: 'kpi' }, `${j.apy_pct}%`), h('div', { class: 'small muted' }, `APY · ${num(j.tvl_sol)} SOL staked · ${j.validators} validators`)) : h('p', { class: 'small muted' }, 'JitoSOL rate unavailable just now.'),
      l ? h('div', {}, h('div', { class: 'muted small' }, 'stETH on Ethereum'), h('div', { class: 'kpi' }, `${l.apr_pct_7d}%`), h('div', { class: 'small muted' }, 'APR · seven day average')) : h('p', { class: 'small muted' }, 'stETH rate unavailable just now.')));
}

function ethView(v) {
  return h('div', { class: 'stack mt' },
    h('div', { class: 'row' }, chip(v.status.replaceAll('_', ' '), v.status.startsWith('active') ? 'ok' : ''), v.slashed ? chip('Slashed', 'bad') : chip('Not slashed', 'ok'), chip(`${v.withdrawal_credentials_type} credentials`)),
    h('div', { class: 'summary4' },
      kpi('Effective balance', `${v.effective_balance / 1e9} ETH`, 'What earns rewards'),
      kpi('Balance', `${(v.balance_gwei / 1e9).toFixed(4)} ETH`, 'Including rewards'),
      kpi('Last epoch', v.attestation_efficiency_pct == null ? 'n/a' : `${v.attestation_efficiency_pct}%`, v.attestation_efficiency_pct == null ? 'Not active' : 'Of the ideal reward'),
      kpi('Activated', v.activation_epoch == null ? 'n/a' : `Epoch ${num(v.activation_epoch)}`, v.exit_epoch == null ? 'No exit set' : `Exit epoch ${num(v.exit_epoch)}`)),
    h('p', { class: 'small muted' }, v.summary),
    askTelegraph('staking', { kind: 'ethereum', validator: String(v.validator_index) }, 'Ask Telegraph about this validator'));
}

boundary(root, async () => {
  const table = h('div', { 'aria-live': 'polite' });
  const side = h('div', {});
  const ethOut = h('div', { 'aria-live': 'polite' });
  const f = { max_commission: field('max_commission', 'Highest commission, %', '10', '10'), max_skip_rate: field('max_skip_rate', 'Highest skip rate, %', '5', '5'), max_stake_share: field('max_stake_share', 'Largest share of all stake, %', '1.5', '1.5') };
  const jito = h('input', { type: 'checkbox', id: 'jito' });
  const ethIn = h('input', { class: 'field', type: 'text', inputmode: 'numeric', maxlength: '9', placeholder: 'Validator index, for example 400000', autocomplete: 'off', 'aria-label': 'Ethereum validator index' });

  const run = async () => {
    loading(table);
    const params = { kind: 'solana', limit: 15, jito: jito.checked ? 'true' : '' };
    for (const [k, label] of Object.entries(f)) params[k] = label.querySelector('input').value.trim();
    const r = await getIntel('staking', params);
    if (!r.ok) return problem(table, r.error);
    fill(table, validatorsView(r.data));
  };
  const lookEth = async (idx) => {
    ethIn.value = idx;
    loading(ethOut);
    const r = await getIntel('staking', { kind: 'ethereum', validator: idx });
    if (!r.ok) return problem(ethOut, r.error);
    fill(ethOut, ethView(r.data.validator));
  };

  clear(root).append(
    h('div', { class: 'dash-head' }, h('div', {}, h('div', { class: 'eyebrow' }, 'Put idle treasury to work'), h('h1', { class: 'h-app' }, 'Pick a validator for your SOL'))),
    h('p', { class: 'lede' }, 'Solana validators ranked for a delegation: low commission, few skipped slots and not already holding a big share of the network. Plus liquid staking rates and a check for any Ethereum validator.'),
    h('div', { class: 'cols2' },
      h('form', { class: 'card', onsubmit: (e) => { e.preventDefault(); run(); } },
        h('h3', {}, 'Find a Solana validator'),
        h('div', { class: 'inputs mt' }, ...Object.values(f), h('label', { class: 'check' }, jito, 'Only validators that share Jito MEV tips'), h('button', { class: 'btn primary', type: 'submit' }, 'Find validators'))),
      side),
    h('div', { class: 'mt' }, table),
    h('div', { class: 'card mt' }, h('h3', {}, 'Check an Ethereum validator'), h('p', { class: 'small muted' }, 'Effective balance, status, slashing and how much of the ideal attestation reward it earned in the last finalized epoch.'),
      h('form', { class: 'askrow mt', onsubmit: (e) => { e.preventDefault(); if (/^\d{1,9}$/.test(ethIn.value.trim())) lookEth(ethIn.value.trim()); } }, ethIn, h('button', { class: 'btn', type: 'submit' }, 'Check')),
      demoRow([['An active validator', { i: '400000' }], ['Another', { i: '1200000' }], ['An exited one', { i: '1000000' }]], (p) => lookEth(p.i)), ethOut));
  run();
  loading(side);
  const p = await getIntel('staking', { kind: 'pools' });
  if (p.ok) fill(side, poolsView(p.data)); else problem(side, p.error);
});
