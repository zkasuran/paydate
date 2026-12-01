import { h, $, clear, mountShell, boundary, kpi } from './ui.js';
import { getIntel, usdShort, signed, num, chip, bar, loading, problem, demoRow, worthKnowing, fill, chainName, askTelegraph } from './intel-ui.js';

mountShell('/stablecoins');
const root = $('#root');
const PEG = { on_peg: ['On peg', 'ok'], watch: ['Watch', 'warn'], off_peg: ['Off peg', 'bad'], not_usd: ['Not a dollar token', ''], unpriced: ['No price', ''] };
const pegChip = (s) => chip(...(PEG[s] || [s, '']));

function detailView(d) {
  const [pegText] = PEG[d.peg_status] || [d.peg_status];
  const oc = d.onchain;
  return h('div', { class: 'stack' },
    h('div', { class: 'bigline' }, h('h2', {}, `${d.symbol}`), h('span', { class: 'muted' }, d.name), pegChip(d.peg_status), d.mechanism ? chip(d.mechanism) : null),
    h('div', { class: 'summary4' },
      kpi('Price', d.price_usd == null ? 'n/a' : `$${d.price_usd.toFixed(4)}`, d.deviation_bps == null ? pegText : `${signed(d.deviation_bps / 100, 2)} from one dollar`),
      kpi('Supply', usdShort(d.circulating_usd), `${signed(d.change_7d_pct)} in 7 days`),
      kpi('30 days', signed(d.change_30d_pct), d.change_30d_pct != null && d.change_30d_pct < 0 ? 'Supply shrank' : 'Supply grew or held'),
      kpi('Chains', num(d.chains), `Largest: ${d.top_chains[0]?.chain ?? 'n/a'}`)),
    h('div', { class: 'cols2' },
      h('div', { class: 'card' }, h('h3', {}, 'Where the supply sits'),
        h('div', { class: 'mt' }, d.top_chains.map((c) => h('div', { class: 'sharerow' }, h('span', {}, c.chain), bar(c.share_pct), h('span', { class: 'num' }, `${usdShort(c.circulating_usd)} · ${c.share_pct}%`))))),
      h('div', { class: 'card' }, h('h3', {}, 'What the contract says'),
        oc && !oc.error ? h('div', { class: 'stack mt' },
          h('div', {}, h('div', { class: 'muted small' }, `Total supply on ${chainName(oc.chain)}`), h('div', { class: 'kpi' }, usdShort(oc.total_supply))),
          h('div', { class: 'row' }, oc.issuer_paused === true ? chip('Transfers paused', 'bad') : oc.issuer_paused === false ? chip('Transfers open', 'ok') : chip('No pause switch')),
          h('p', { class: 'small muted' }, oc.note), h('a', { class: 'small', href: oc.explorer, rel: 'noopener' }, `Token on the ${chainName(oc.chain)} explorer`))
          : h('p', { class: 'small muted mt' }, oc?.error || 'This token is not on the Paydate contract list yet, so only the index figures are shown.'))),
    worthKnowing(d.flags),
    askTelegraph('stable', { asset: d.symbol }, `Ask Telegraph about the ${d.symbol} price`),
    h('p', { class: 'tiny muted' }, `Read ${new Date(d.as_of).toLocaleTimeString()}. ${d.source}.`));
}

function boardView(b, open) {
  return h('div', { class: 'card' }, h('div', { class: 'row between' }, h('h3', {}, 'Largest stablecoins'), h('span', { class: 'tiny muted' }, `${b.assets_indexed} indexed, ${usdShort(b.total_circulating_usd)} in total`)),
    h('div', { class: 'tablewrap' }, h('table', { class: 'tbl' },
      h('thead', {}, h('tr', {}, ['Token', 'Price', 'Peg', 'Supply', '7 days', '30 days'].map((t, i) => h('th', { class: i > 0 && i !== 2 ? 'num' : '' }, t)))),
      h('tbody', {}, b.stablecoins.map((s) => h('tr', {},
        h('td', {}, h('button', { class: 'chip', type: 'button', onclick: () => open(s.symbol) }, s.symbol), ' ', h('span', { class: 'muted small' }, s.name)),
        h('td', { class: 'num' }, s.price_usd == null ? 'n/a' : `$${s.price_usd.toFixed(4)}`), h('td', {}, pegChip(s.peg_status)),
        h('td', { class: 'num' }, usdShort(s.circulating_usd)), h('td', { class: 'num' }, signed(s.change_7d_pct)), h('td', { class: 'num' }, signed(s.change_30d_pct))))))));
}

boundary(root, async () => {
  const out = h('div', { 'aria-live': 'polite' });
  const board = h('div', {});
  const input = h('input', { class: 'field', type: 'text', maxlength: '24', placeholder: 'USDC, USDT, DAI, PYUSD, USDe', autocomplete: 'off', spellcheck: 'false', 'aria-label': 'Stablecoin symbol' });
  const open = async (asset) => {
    input.value = asset;
    loading(out);
    const r = await getIntel('stable', { asset });
    if (!r.ok) return problem(out, r.error);
    fill(out, detailView(r.data));
  };
  clear(root).append(
    h('div', { class: 'dash-head' }, h('div', {}, h('div', { class: 'eyebrow' }, 'Check before you pay'), h('h1', { class: 'h-app' }, 'Check the stablecoin you pay in'))),
    h('p', { class: 'lede' }, 'Price against the peg, where the supply sits and what the token contract says. Read live from a stablecoin index and from the chain itself, so you pay your team in a dollar that is still a dollar.'),
    h('form', { class: 'askrow mt', onsubmit: (e) => { e.preventDefault(); if (input.value.trim()) open(input.value.trim()); } }, input, h('button', { class: 'btn primary', type: 'submit' }, 'Check')),
    demoRow([['USDC', { asset: 'USDC' }], ['USDT', { asset: 'USDT' }], ['PYUSD', { asset: 'PYUSD' }], ['DAI', { asset: 'DAI' }], ['USDe', { asset: 'USDe' }]], (p) => open(p.asset)),
    h('div', { class: 'mt' }, out), h('div', { class: 'mt' }, board));
  open('USDC');
  const b = await getIntel('stable', { limit: 15 });
  if (b.ok) fill(board, boardView(b.data, (s) => { open(s); window.scrollTo({ top: 0, behavior: 'smooth' }); })); else problem(board, b.error);
});
