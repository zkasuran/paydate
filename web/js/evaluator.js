import { h, $, clear, mountShell, boundary, moneyFull } from './ui.js';
import { PROFILES, judgeIntent } from './score.js';
import { CAPABILITIES, byName } from './catalog.js';
import { getEvidence } from './api.js';

mountShell('/evaluator');
const root = $('#root');

const WHY = {
  LIQUIDITY_DEPTH_VERIFY_GENERAL: 'Indexes differ on which positions they count. Overstated depth is the costly error, so the app acts on the lower figure.',
  WALLET_BALANCE_CHECK_GENERAL: 'A balance read seconds apart should match to the unit. 10 bps only absorbs an active wallet moving between reads.',
  ONCHAIN_TX_LOOKUP_GENERAL: 'Status must match exactly. A right status in the wrong slot earns half.',
  TOKEN_TOTAL_SUPPLY_VERIFY_GENERAL: 'The mint records supply exactly. Raw units and circulating figures fail.',
  FINANCIAL_DATA_GENERAL: 'Indexes disagree on circulating supply, so 5%. An FDV passed off as market cap fails.',
  TVL_LOOKUP_GENERAL: 'Same as depth: indexes count different pools. The app acts on the lower figure.',
  CRYPTO_PRICE_USD: 'The network\'s own CRYPTO_PRICE comparator tolerance. Scored by the node against truth sources.',
};
// The default example for each intent: an answer that is wrong in a way seen in the wild.
const BAD = { liquidity: '36000000', balance: '0', tx: 'not_found', supply: '1000000000', market: '1000000', 'token-liquidity': '36000000', price: '1' };

function scorer() {
  const res = h('div', { class: 'mt', role: 'status' });
  const capSel = h('select', { class: 'field', 'aria-label': 'Intent' }, CAPABILITIES.map((c) => h('option', { value: c.name }, `${c.title} · ${c.intent}`)));
  const fields = h('div', { class: 'inputs' });
  const answer = h('input', { class: 'field', type: 'text', maxlength: '60', autocomplete: 'off', 'aria-label': 'The answer to score' });
  let inputs = [];
  const paint = () => {
    const cap = byName[capSel.value];
    inputs = cap.params.filter((p) => p.name !== 'chain').map((p) => h('input', { class: 'field', type: 'text', name: p.name, placeholder: p.hint, value: cap.demos[0][1][p.name] ?? '', maxlength: '120', autocomplete: 'off', spellcheck: 'false' }));
    clear(fields).append(...inputs.map((i) => h('label', {}, i.name, i)), h('label', {}, cap.kind === 'tx' ? 'Answer: status (confirmed, reverted, pending, not_found)' : `Answer: ${cap.field}${cap.unit ? ` in ${cap.unit}` : ''}`, answer));
    answer.value = BAD[cap.name];
  };
  capSel.addEventListener('change', () => { paint(); clear(res); });
  paint();
  const score = async (e) => {
    e?.preventDefault();
    const cap = byName[capSel.value];
    clear(res).append(h('div', { class: 'skel' }));
    try {
      const qs = new URLSearchParams({ ...Object.fromEntries(inputs.filter((i) => i.value.trim()).map((i) => [i.name, i.value.trim()])), ...(cap.params.some((p) => p.name === 'chain') ? { chain: 'solana' } : {}) });
      const r = await fetch(`/api/miner${cap.path}?${qs}`);
      const j = await r.json();
      if (!r.ok || j.verified === false) throw new Error(j.message || 'Could not read this from chain.');
      const reference = cap.kind === 'tx' ? { status: j.status, block_number: j.block_number } : j[cap.field];
      const given = cap.kind === 'tx' ? { status: answer.value.trim(), block_number: null } : answer.value;
      const v = judgeIntent(cap.intent, given, reference);
      const refText = cap.kind === 'tx' ? `${j.status}${j.slot ? ` at slot ${j.slot}` : ''}` : cap.kind === 'usd' ? moneyFull(reference) : Number(reference).toLocaleString('en-US', { maximumFractionDigits: 6 });
      clear(res).append(h('div', { class: 'card' }, h('div', { class: 'row' }, h('span', { class: `badge ${v.verdict === 'agrees' ? 'ok' : v.verdict === 'loose' ? 'mid' : 'none'}` }, v.verdict), h('b', {}, `score ${v.score} of 10000`)),
        h('p', { class: 'small muted mt' }, `Read from chain: ${refText}. ${v.reason}.`), j.summary ? h('p', { class: 'tiny muted' }, j.summary) : null));
    } catch (err) { clear(res).append(h('div', { class: 'err', role: 'alert' }, err.message)); }
  };
  const card = h('div', { class: 'card' }, h('h3', {}, 'Score an answer'), h('p', { class: 'muted small' }, 'Pick an intent, read the fact from chain with the miner, then score any answer against it with that intent\'s rule. Each default answer is a mistake seen in the wild, such as the router\'s constant $36M.'),
    h('form', { class: 'mt', onsubmit: score }, h('label', { class: 'small muted' }, 'Intent', capSel), fields, h('button', { class: 'btn primary mt', type: 'submit' }, 'Score it')), res);
  return { card, score };
}

function rules() {
  return h('div', { class: 'card' }, h('h3', {}, 'The rules'), h('p', { class: 'small' }, 'error = |answer − truth| × 10000 ÷ truth, in basis points. score = 10000 at zero error, falling in a straight line to 0 at twice the tolerance. Integer arithmetic scaled to the size of the truth, so a $0.000002 token is scored as precisely as a $20M pool and every runtime gives the same number. 7500 or more agrees, 2500 to 7499 is loose, below that disagrees and is never used.'),
    h('table', { class: 'tbl' }, h('thead', {}, h('tr', {}, h('th', {}, 'Intent'), h('th', {}, 'Field'), h('th', {}, 'Tolerance'), h('th', {}, 'Acts on'))), h('tbody', {},
      Object.entries(PROFILES).map(([intent, p]) => h('tr', {}, h('td', {}, h('div', {}, intent), h('div', { class: 'tiny muted' }, WHY[intent])), h('td', {}, h('code', {}, p.field)), h('td', {}, p.kind === 'tx' ? 'exact status, slot for full marks' : `${p.tolBps / 100}%`), h('td', {}, p.trust === 'lower' ? 'the lower figure' : 'the chain reading'))))));
}

function material(d) {
  const sums = d?.material || [];
  const ups = d?.uploads || [];
  const rows = [];
  if (d?.pairs) rows.push(h('tr', {}, h('td', {}, d.pairs.intent), h('td', { class: 'num' }, String(d.pairs.rows)), h('td', {}, `${d.pairs.measured} from purchase receipts, ${d.pairs.synthetic} built from chain readings`), h('td', {}, uploadState(ups, d.pairs.intent))));
  for (const s of sums) rows.push(h('tr', {}, h('td', {}, s.intent), h('td', { class: 'num' }, String(s.rows)), h('td', { class: 'small' }, Object.entries(s.rejected_kinds || {}).map(([k, v]) => `${k.replaceAll('_', ' ')} ${v}`).join(', ')), h('td', {}, uploadState(ups, s.intent))));
  return h('div', { class: 'card mt' }, h('h3', {}, 'Evaluation material for the network'),
    h('p', { class: 'muted small' }, 'Preference pairs for each judgment intent: a question a treasury or an agent would ask, the answer read from chain (with its slot or time and an explorer link as provenance) and a realistic wrong answer. The wrong answers are the mistakes miners make: raw units instead of whole tokens, an FDV passed off as a market cap, a failed transaction reported as confirmed, a constant figure, an EVM-only refusal of a valid Solana input.'),
    rows.length ? h('table', { class: 'tbl' }, h('thead', {}, h('tr', {}, h('th', {}, 'Intent'), h('th', { class: 'num' }, 'Rows'), h('th', {}, 'Wrong answers by kind'), h('th', {}, 'Pool'))), h('tbody', {}, rows)) : h('p', { class: 'small muted' }, 'No material summaries yet.'),
    h('p', { class: 'small muted mt' }, 'The rows are not published here. Half of every evaluation pool is a hidden test set, so rows stay private. CRYPTO_PRICE_USD is a deterministic intent: the node scores it against truth sources, so it gets no rows from here.'),
    h('ol', { class: 'steps mt' },
      h('li', {}, h('span', {}, 'Build: node evaluator/build.mjs --all --max 40. It reads every case live and applies the pool\'s row checks locally, near-duplicates included.')),
      h('li', {}, h('span', {}, 'Dry run, then upload with the contributor key in an env file: node --env-file=.env.evaluator evaluator/upload.mjs --intent <INTENT> --send. The signature is EIP-191 over the body hash and a fresh nonce.')),
      h('li', {}, h('span', {}, 'Check the row states with --status. Rows join the pool at the next epoch rollover.'))));
}

function uploadState(ups, intent) {
  const u = ups.filter((x) => x.intent === intent).at(-1);
  if (!u) return h('span', { class: 'badge mid' }, 'built, not uploaded');
  return h('span', { class: `badge ${u.http === 200 && u.accepted > 0 ? 'ok' : 'none'}` }, u.http === 200 ? `${u.accepted} accepted, ${u.rejected} rejected` : `HTTP ${u.http}`);
}

boundary(root, async () => {
  let d = null;
  try { d = await getEvidence(); } catch { /* the page still works without it */ }
  const s = scorer();
  clear(root).append(
    h('div', { class: 'dash-head' }, h('div', {}, h('div', { class: 'eyebrow' }, 'Track 3 · Evaluators'), h('h1', { class: 'h-app' }, 'Catching wrong Solana answers'))),
    h('p', { class: 'lede' }, 'Paydate scores every answer it buys, with one rule per intent. The same rules and the evaluation data behind them are offered to the network so other buyers get the benefit.'),
    h('div', { class: 'grid2 mt' }, s.card, rules()),
    material(d));
  s.score(); // opens on a worked example, never an empty box
});
