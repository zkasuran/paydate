import { h, $, clear, mountShell, boundary, moneyFull } from './ui.js';

mountShell('/miner');
const root = $('#root');
const DEMOS = [['Orca SOL/USDC', 'Czfq3xZZDmsdGdUyrNLtRhGc47cXcZtLG4crryfu44zE'], ['Manifest JitoSOL/SOL', '7ecvmhGKVcK4SgxeGQJG6yVwVAhbQxLrBuaMoUmpRZ6i'], ['A pair: JUP/SOL', 'JUP/SOL'], ['Unsupported pool', '8FnX3xo2yYw3EUE6w3nQA4GfXGS9wpK6oj3veJpbFzLo']];

boundary(root, async () => {
  const out = h('pre', { class: 'codebox', id: 'out', 'aria-live': 'polite' }, 'Pick an example or paste a pool.');
  const input = h('input', { class: 'field', id: 'pool', type: 'text', placeholder: 'Pool address or a pair like SOL/USDC', maxlength: '64', autocomplete: 'off', spellcheck: 'false' });
  const run = async (pool) => {
    input.value = pool; out.textContent = 'Reading the pool…';
    try {
      const get = () => fetch(`/api/miner/liquidity?pool=${encodeURIComponent(pool)}&chain=solana`);
      let res = await get();
      if (res.status === 502) { await new Promise((r) => setTimeout(r, 1500)); res = await get(); } // the public RPC rate-limits now and then
      const j = await res.json();
      out.textContent = `HTTP ${res.status}\n${JSON.stringify(j, null, 2)}`;
    } catch { out.textContent = 'Could not reach the miner.'; }
  };
  const yamlText = await fetch('/miner/liquidity-solana.yaml').then((r) => (r.ok ? r.text() : '')).catch(() => '');
  const yaml = yamlText.replaceAll('__BASE_URL__', location.origin);
  const yamlBox = h('pre', { class: 'codebox' }, yaml || 'Descriptor not available.');
  clear(root).append(
    h('div', { class: 'dash-head' }, h('div', {}, h('div', { class: 'eyebrow' }, 'Track 1 · Provider'), h('h1', { class: 'h-app' }, 'A Solana depth miner'))),
    h('p', { class: 'lede' }, 'Answers LIQUIDITY_DEPTH_VERIFY_GENERAL for Solana pools by reading the pool vaults from chain. It is the same code Paydate uses to check what it buys.'),
    h('div', { class: 'grid2 mt' },
      h('div', { class: 'card' }, h('h3', {}, 'Call it'), h('div', { class: 'row mt' }, DEMOS.map(([n, p]) => h('button', { class: 'btn small-btn', type: 'button', onclick: () => run(p) }, n))),
        h('form', { class: 'row mt', onsubmit: (e) => { e.preventDefault(); if (input.value.trim()) run(input.value.trim()); } }, h('div', { class: 'grow' }, input), h('button', { class: 'btn primary', type: 'submit' }, 'Ask')), out),
      h('div', { class: 'card' }, h('h3', {}, 'What it covers'),
        h('table', { class: 'tbl' }, h('thead', {}, h('tr', {}, h('th', {}, 'Venue'), h('th', {}, 'Other Solana miners'))), h('tbody', {},
          h('tr', {}, h('td', {}, 'Orca Whirlpool'), h('td', {}, 'yes')), h('tr', {}, h('td', {}, 'Raydium CLMM'), h('td', {}, 'yes')), h('tr', {}, h('td', {}, 'Meteora DLMM'), h('td', {}, 'yes')), h('tr', {}, h('td', {}, h('b', {}, 'Manifest')), h('td', {}, 'no, they refuse it')), h('tr', {}, h('td', {}, 'BisonFi, Scorch, Sanctum'), h('td', {}, 'not this miner either')))),
        h('p', { class: 'small muted mt' }, 'For a pool it cannot read, it says so with HTTP 422. It never guesses a number. For a pair such as SOL/USDC it walks the Jupiter route and answers for the deepest pool it can read.'))),
    h('div', { class: 'card mt' }, h('h3', {}, 'Descriptor'), h('p', { class: 'muted small' }, `Shown with this site's address (${location.origin}) as base_url. The node accepted it.`), yamlBox,
      h('div', { class: 'row mt' }, h('button', { class: 'btn', type: 'button', onclick: async (e) => { try { await navigator.clipboard.writeText(yaml); e.target.textContent = 'Copied'; } catch { /* clipboard blocked */ } } }, 'Copy descriptor'), h('a', { class: 'btn', href: '/miner/liquidity-solana.yaml' }, 'Raw file'))),
    h('div', { class: 'card mt' }, h('h3', {}, 'Status'), h('p', { class: 'small' }, 'Registered on the Telegraph devnode as registration 6207, slug paydate-solana-pool-depth, intent LIQUIDITY_DEPTH_VERIFY_GENERAL. The node reports it active and serves the descriptor from this site.'),
      h('p', { class: 'muted small mt' }, 'Read the verdict any time with GET /api/miners/6207. To run your own copy: check the descriptor with node miner/check-yaml.mjs <base_url>, confirm your id and slug are free in GET /api/miners, dry-run the registration, then send it from the wallet that receives the payouts.'),
      h('div', { class: 'row mt' }, h('a', { class: 'btn', href: 'https://devnode.telegraphprotocol.com/api/miners/6207' }, 'Node record'))));
  run(DEMOS[0][1]); // opens on a real answer, never an empty box
});
