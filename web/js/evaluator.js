import { h, $, clear, mountShell, boundary, moneyFull } from './ui.js';
import { judge, relTolScore, toFixed } from './score.js';
import { getEvidence } from './api.js';

mountShell('/evaluator');
const root = $('#root');

boundary(root, async () => {
  let d = null;
  try { d = await getEvidence(); } catch { /* the page still works without it */ }
  const pool = h('input', { class: 'field', id: 'pool', type: 'text', placeholder: 'Pool address', maxlength: '44', value: 'Czfq3xZZDmsdGdUyrNLtRhGc47cXcZtLG4crryfu44zE', autocomplete: 'off', spellcheck: 'false' });
  const ans = h('input', { class: 'field', id: 'ans', type: 'number', min: '0', step: '1', value: '36000000', 'aria-label': 'The answer to score, in US dollars' });
  const res = h('div', { id: 'res', class: 'mt', role: 'status' });
  const score = async (e) => {
    e.preventDefault(); clear(res).append(h('div', { class: 'skel' }));
    try {
      const r = await fetch(`/api/miner/liquidity?pool=${encodeURIComponent(pool.value.trim())}&chain=solana`);
      const j = await r.json();
      if (!r.ok) throw new Error(j.message || 'Could not measure this pool.');
      const a = Number(ans.value);
      const v = judge({ answerUsd: a, measuredUsd: j.liquidity_usd });
      clear(res).append(h('div', { class: 'card' }, h('div', { class: 'row' }, h('span', { class: `badge ${v.verdict === 'agrees' ? 'ok' : v.verdict === 'loose' ? 'mid' : 'none'}` }, v.verdict), h('b', {}, `score ${v.score} of 10000`)),
        h('p', { class: 'small muted mt' }, `Measured ${moneyFull(j.liquidity_usd)} on ${j.venue}. The answer is ${v.ratio >= 10 ? Math.round(v.ratio) : v.ratio.toFixed(2)}× the measurement.`)));
    } catch (err) { clear(res).append(h('div', { class: 'err', role: 'alert' }, err.message)); }
  };
  clear(root).append(
    h('div', { class: 'dash-head' }, h('div', {}, h('div', { class: 'eyebrow' }, 'Track 2 · Evaluator'), h('h1', { class: 'h-app' }, 'Catching a wrong depth answer'))),
    h('p', { class: 'lede' }, 'Paydate scores every answer it buys. The same rule and the same data are offered to the network so other buyers get the benefit.'),
    h('div', { class: 'grid2 mt' },
      h('div', { class: 'card' }, h('h3', {}, 'Score an answer'), h('p', { class: 'muted small' }, 'Measure the pool from chain, then score an answer against it with the network\'s relative-tolerance rule. The default is the constant the router\'s miner returned.'),
        h('form', { class: 'mt', onsubmit: score }, h('div', { class: 'inputs' }, h('label', {}, 'Pool', pool), h('label', {}, 'Answer in USD', ans)), h('button', { class: 'btn primary mt', type: 'submit' }, 'Score it')), res),
      h('div', { class: 'card' }, h('h3', {}, 'The rule'), h('p', { class: 'small' }, 'error = |answer − truth| × 10000 ÷ truth, in basis points. score = 10000 at zero error, falling in a straight line to 0 at twice the tolerance (20% here). Integer arithmetic, so every runtime gives the same number.'),
        h('table', { class: 'tbl' }, h('thead', {}, h('tr', {}, h('th', {}, 'Score'), h('th', {}, 'Verdict'))), h('tbody', {}, h('tr', {}, h('td', {}, '7500 or more'), h('td', {}, 'agrees')), h('tr', {}, h('td', {}, '2500 to 7499'), h('td', {}, 'loose')), h('tr', {}, h('td', {}, 'below 2500'), h('td', {}, 'disagrees, never used by the planner')))))),
    h('div', { class: 'card mt' }, h('h3', {}, 'Evaluation data for the network'),
      d?.pairs ? h('p', { class: 'muted small' }, `${d.pairs.rows} preference pairs for ${d.pairs.intent}: ${d.pairs.measured} from real purchase receipts and ${d.pairs.synthetic} built from chain readings with a deliberately wrong rejected answer, labelled synthetic. Venues: ${d.pairs.venues.join(', ')}. Pool sizes from ${moneyFull(d.pairs.minPoolUsd)} to ${moneyFull(d.pairs.maxPoolUsd)}.`) : h('p', { class: 'muted small' }, 'Dataset summary not available.'),
      h('div', { class: 'row mt' }, h('a', { class: 'btn', href: '/evidence' }, 'See the purchases behind them')),
      h('p', { class: 'small muted mt' }, 'The rows are not published here. Half of every evaluation pool is a hidden test set, so rows that go into the pool stay out of public view. This intent is graded by a model, so the contribution is data and a checking rule. It is not a trained adapter: training needs a GPU and a bond that this build does not have. The pool already holds rows from 10 contributors, so these rows add Solana coverage. The rows were accepted into the pool (state admitted).'),
      h('ol', { class: 'steps mt' },
        h('li', {}, h('span', {}, 'Check the file with the adapter kit data check. Then read GET /api/evalpool/status?intent_id=LIQUIDITY_DEPTH_VERIFY_GENERAL.')),
        h('li', {}, h('span', {}, 'Sign the upload with the contributor key (EIP-191 over the body hash and a fresh nonce) and POST it to /api/evalpool/submissions. The key stays with its owner.')))));
  score({ preventDefault() {} }); // opens on a worked example, never an empty box
});
