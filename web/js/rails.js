import { h, $, clear, mountShell, boundary, kpi, moneyFull } from './ui.js';
import { getIntel, loading, problem, demoRow, bar, fill, askTelegraph } from './intel-ui.js';

mountShell('/rails');
const root = $('#root');

// Fees are tiny on most chains, so show enough digits to tell them apart and say so when the figure is below a hundredth of a cent.
const dollars = (x) => (x == null ? 'n/a' : x >= 1 ? `$${x.toFixed(2)}` : x >= 0.01 ? `$${x.toFixed(3)}` : x >= 0.0001 ? `$${x.toFixed(4)}` : 'under $0.0001');
const share = (p) => (p == null ? 'n/a' : p >= 0.01 ? `${p.toFixed(2)}%` : p >= 0.0001 ? `${p.toFixed(4)}%` : 'under 0.0001%');

function view(d) {
  const top = d.rails[d.rails.length - 1].fee_usd;
  const best = d.rails[0];
  const eth = d.rails.find((r) => r.chain === 'ethereum');
  return h('div', { class: 'stack' },
    h('div', { class: 'summary4' },
      kpi('Cheapest rail', best.name, `${dollars(best.fee_usd)} per transfer`),
      kpi(`${d.recipients} ${d.recipients === 1 ? 'person' : 'people'}`, dollars(best.batch_total_usd), `Fees on ${best.name}`),
      kpi('On Ethereum', eth ? dollars(eth.batch_total_usd) : 'n/a', eth ? `${dollars(eth.fee_usd)} per transfer` : 'Not selected'),
      kpi('Fee as share of pay', share(best.fee_pct_of_payment), `Of a ${moneyFull(d.amount_usd)} payment`)),
    h('div', { class: 'card' }, h('h3', {}, 'USDC transfer cost by chain'),
      h('div', { class: 'mt' }, d.rails.map((r, i) => h('div', { class: `railrow ${i === 0 ? 'best' : ''}` },
        h('span', { class: 'name' }, r.name), bar((r.fee_usd / top) * 100, r.fee_usd / top > 0.66 ? 'warn' : ''), h('span', { class: 'fee' }, dollars(r.fee_usd)),
        h('span', { class: 'sub' }, [r.gas_price_gwei != null ? `${r.gas_price_gwei} gwei` : 'flat fee', r.data_fee_usd != null ? `data fee ${dollars(r.data_fee_usd)} included` : null, `new recipient adds ${dollars(r.new_recipient_extra_usd)}`, `${r.block_time_s}s blocks`].filter(Boolean).join(' · ')))))),
    askTelegraph('rails', { amount: d.amount_usd, recipients: d.recipients, chains: d.rails.map((r) => r.chain).join(',') }, 'Ask Telegraph about the gas price'),
    h('p', { class: 'tiny muted' }, d.note),
    d.unavailable.length ? h('p', { class: 'tiny muted' }, `Not priced just now: ${d.unavailable.join(', ')}.`) : null,
    h('p', { class: 'tiny muted' }, `Read ${new Date(d.as_of).toLocaleTimeString()}. ${d.source}.`));
}

boundary(root, async () => {
  const out = h('div', { 'aria-live': 'polite' });
  const amount = h('input', { class: 'field', name: 'amount', type: 'text', inputmode: 'decimal', value: '5000', maxlength: '12', 'aria-label': 'Payment size in dollars' });
  const people = h('input', { class: 'field', name: 'recipients', type: 'text', inputmode: 'numeric', value: '20', maxlength: '5', 'aria-label': 'People paid' });
  const run = async (p = {}) => {
    if (p.amount) amount.value = p.amount;
    if (p.recipients) people.value = p.recipients;
    loading(out);
    const r = await getIntel('rails', { amount: amount.value.trim(), recipients: people.value.trim(), chains: p.chains || '' });
    if (!r.ok) return problem(out, r.error);
    fill(out, view(r.data));
  };
  clear(root).append(
    h('div', { class: 'dash-head' }, h('div', {}, h('div', { class: 'eyebrow' }, 'Check before you pay'), h('h1', { class: 'h-app' }, 'Pay your team where it costs least'))),
    h('p', { class: 'lede' }, 'What it costs right now to send USDC on Ethereum, Base, Arbitrum, OP Mainnet, Polygon, Avalanche, BNB Chain and Solana. Read from live gas prices, cheapest first.'),
    h('form', { class: 'card', onsubmit: (e) => { e.preventDefault(); run(); } },
      h('div', { class: 'inputs' }, h('label', {}, 'Each payment, in dollars', amount), h('label', {}, 'People paid', people), h('button', { class: 'btn primary', type: 'submit' }, 'Compare rails')),
      demoRow([['20 people, $5,000 each', { amount: '5000', recipients: '20' }], ['One $250 payout', { amount: '250', recipients: '1' }], ['40 people, $1,000 each', { amount: '1000', recipients: '40' }]], run)),
    h('div', { class: 'mt' }, out),
    h('div', { class: 'card mt' }, h('h3', {}, 'Ready to pay?'), h('p', { class: 'small muted' }, 'Paydate drafts the USDC transfers for your Squads multisig on Solana, checks every wallet and simulates each draft before you import it.'), h('div', { class: 'row mt' }, h('a', { class: 'btn primary', href: '/plan' }, 'Plan a payroll'), h('a', { class: 'btn', href: '/today' }, 'Open today'))));
  run();
});
