import { h, $, clear, mountShell, boundary } from './ui.js';
import { CAPABILITIES } from './catalog.js';

mountShell('/miner');
const root = $('#root');

const DESCRIPTORS = [
  { file: 'liquidity-solana.yaml', label: 'Pool depth (registered as 6207)', note: 'The descriptor registration 6207 points at. Frozen: the node checks its hash.' },
  { file: 'treasury-solana.yaml', label: 'Seven Solana intents', note: 'Same slug and id, seven Solana intents. Published at a new address so the registered file never changes.' },
  { file: 'treasury-multichain.yaml', label: 'All ten intents, Solana and seven EVM chains (ready for updateMiner on 6207)', note: 'Same slug and id, ten intents. Published at a new address so the registered file never changes.' },
];

async function call(cap, params, out) {
  out.textContent = 'Reading Solana…';
  // Pool, market, liquidity and price miners answer for Solana, so the form leaves the chain out. The others take a chain from the form.
  const qs = new URLSearchParams({ ...(cap.chains === 'solana' && cap.params.some((p) => p.name === 'chain') ? { chain: 'solana' } : {}), ...params });
  try {
    const get = async () => { const r = await fetch(`/api/miner${cap.path}?${qs}`); return { res: r, j: await r.json() }; };
    // A refusal is sent as HTTP 200 with http_status_original; a busy data source (502 or 503) is worth one more try.
    const busy = ({ res, j }) => [502, 503].includes(res.status) || [502, 503].includes(j?.http_status_original);
    let got = await get();
    if (busy(got)) { await new Promise((r) => setTimeout(r, 1500)); got = await get(); } // public RPC and price APIs rate-limit now and then
    const { res, j } = got;
    const refused = j?.verified === false;
    out.textContent = `HTTP ${res.status}${refused ? ` (a refusal: the miner would have sent ${j.http_status_original})` : ''}\n${JSON.stringify(j, null, 2)}`;
  } catch { out.textContent = 'Could not reach the miner.'; }
}

function capCard(cap, open) {
  const out = h('pre', { class: 'codebox scroll', 'aria-live': 'polite', tabindex: '0' }, 'Pick an example or fill the form.');
  const inputs = cap.params.filter((p) => p.name !== 'chain' || cap.chains !== 'solana').map((p) => h('input', { class: 'field', type: 'text', name: p.name, placeholder: p.hint, maxlength: '120', autocomplete: 'off', spellcheck: 'false', 'aria-label': p.name }));
  const run = (params) => { inputs.forEach((i) => { i.value = params[i.name] ?? ''; }); call(cap, params, out); };
  const form = h('form', { class: 'inputs mt', onsubmit: (e) => { e.preventDefault(); const params = Object.fromEntries(inputs.filter((i) => i.value.trim()).map((i) => [i.name, i.value.trim()])); if (Object.keys(params).length) call(cap, params, out); } },
    ...inputs.map((i) => h('label', {}, i.name, i)), h('button', { class: 'btn primary', type: 'submit' }, 'Ask'));
  const card = h('div', { class: 'card mt' },
    h('div', { class: 'row between' }, h('h3', {}, cap.title), h('span', { class: 'tag' }, cap.intent)),
    h('p', { class: 'small' }, cap.blurb),
    h('p', { class: 'small muted' }, h('b', {}, 'In Paydate: '), cap.use),
    h('div', { class: 'row mt' }, cap.demos.map(([label, params]) => h('button', { class: 'btn small-btn', type: 'button', onclick: () => run(params) }, label))),
    form, h('p', { class: 'tiny muted mt' }, `GET /api/miner${cap.path} · scored field ${cap.field}${cap.unit ? ` (${cap.unit})` : ''}`), out);
  if (open) run(cap.demos[0][1]); // opens on a real answer, never an empty box
  return card;
}

boundary(root, async () => {
  const texts = await Promise.all(DESCRIPTORS.map((d) => fetch(`/miner/${d.file}`).then((r) => (r.ok ? r.text() : '')).catch(() => '')));
  const yamlBox = h('pre', { class: 'codebox scroll tall', tabindex: '0' });
  const noteLine = h('p', { class: 'muted small' });
  const showYaml = (i) => { yamlBox.textContent = texts[i].replaceAll('__BASE_URL__', location.origin) || 'Descriptor not available.'; noteLine.textContent = `${DESCRIPTORS[i].note} Shown with this site's address (${location.origin}) as base_url.`; };
  const pickYaml = h('select', { class: 'field', 'aria-label': 'Descriptor', onchange: (e) => showYaml(Number(e.target.value)) }, DESCRIPTORS.map((d, i) => h('option', { value: String(i), selected: i === DESCRIPTORS.length - 1 }, d.label)));
  showYaml(DESCRIPTORS.length - 1);
  clear(root).append(
    h('div', { class: 'dash-head' }, h('div', {}, h('div', { class: 'eyebrow' }, 'Track 2 · Providers'), h('h1', { class: 'h-app' }, 'Ten treasury miners, Solana and seven EVM chains'))),
    h('p', { class: 'lede' }, 'Every question Paydate asks before it plans or pays a payroll, served to the Telegraph network as its own intent. Each answer is read from chain or from two independent market indexes, with the block or time it was read. For anything it cannot read, a miner says so in the answer (verified false, confidence 0 and the reason) instead of giving a number.'),
    h('div', { class: 'card mt' }, h('h3', {}, 'What is covered'),
      h('table', { class: 'tbl' }, h('thead', {}, h('tr', {}, h('th', {}, 'Endpoint'), h('th', {}, 'Intent'), h('th', {}, 'Chains'), h('th', {}, 'Read from'))), h('tbody', {},
        CAPABILITIES.map((c) => h('tr', {}, h('td', {}, h('code', {}, `/api/miner${c.path}`)), h('td', {}, c.intent), h('td', { class: 'small' }, { solana: 'Solana', multi: 'Solana and 7 EVM', evm: '7 EVM' }[c.chains] || c.chains), h('td', { class: 'small' }, c.blurb))))),
      h('p', { class: 'small muted mt' }, 'Pool venues read at fixed layouts, each checked against a live pool: Orca Whirlpool and legacy pools, Raydium AMM v4, CPMM and CLMM, Meteora DLMM and DAMM v2, PumpSwap and Manifest. Programs without a known layout are read when the pool owns its vaults (BisonFi). Venues that keep funds elsewhere, such as Scorch, are refused.')),
    ...CAPABILITIES.map((c, i) => capCard(c, i === 0)),
    h('div', { class: 'card mt' }, h('h3', {}, 'Descriptor'), pickYaml, noteLine, yamlBox,
      h('div', { class: 'row mt' }, h('button', { class: 'btn', type: 'button', onclick: async (e) => { try { await navigator.clipboard.writeText(yamlBox.textContent); e.target.textContent = 'Copied'; } catch { /* clipboard blocked */ } } }, 'Copy descriptor'), ...DESCRIPTORS.map((d) => h('a', { class: 'btn', href: `/miner/${d.file}` }, `Raw ${d.file}`)))),
    h('div', { class: 'card mt' }, h('h3', {}, 'Status'),
      h('p', { class: 'small' }, 'Registered on the Telegraph devnode as registration 6207, slug paydate-solana-pool-depth, for LIQUIDITY_DEPTH_VERIFY_GENERAL. On 2026-12-01 one updateMiner call from the same wallet moved the miner to the ten-intent descriptor as registration 6301, keeping the slug. An update of a live miner goes live at once and the node validates each intent afterwards.'),
      h('ol', { class: 'steps mt' },
        h('li', {}, h('span', {}, 'Deploy, then check the descriptor: node miner/check-yaml.mjs https://your.host --live')),
        h('li', {}, h('span', {}, 'Dry run: node scripts/chain-register.mjs --yaml paydate-treasury-multichain.yaml --update 6207')),
        h('li', {}, h('span', {}, 'Send it from the miner wallet with --send, then read GET /api/miners/<new id>/validation.'))),
      h('div', { class: 'row mt' }, h('a', { class: 'btn', href: 'https://devnode.telegraphprotocol.com/api/miners/6301/validation' }, 'Node validation record'))));
});
