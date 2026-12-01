import { h, $, clear, mountShell, boundary, ADDRESS, moneyFull } from './ui.js';

import { DEMO_VAULT, DEMO_NEED } from './demo.js';

mountShell('/');
const mcpUrl = $('#mcp-url');
if (mcpUrl) mcpUrl.textContent = `${location.origin}/api/mcp`;
const sampleLink = $('#hero-sample');
// The address box opens on the sample treasury so the first click shows a real plan.
$('#hero-addr').value = DEMO_VAULT;
if (sampleLink) sampleLink.setAttribute('href', `/plan?vault=${DEMO_VAULT}&need=${DEMO_NEED}`);
$('#hero-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const v = $('#hero-addr').value.trim();
  if (!ADDRESS.test(v)) { $('#hero-msg').textContent = 'That does not look like a Solana address. It is 32 to 44 letters and digits.'; return; }
  location.href = `/plan?vault=${v}`;
});

// A live example: the same dollars sold at once and over five days, for a deep token and two thin ones.
boundary($('#live'), async () => {
  const box = $('#live');
  clear(box).append(h('div', { class: 'xcard' }, h('div', { class: 'skel' }), h('p', { class: 'muted small mt' }, 'Measuring live quotes…')));
  try {
    const t = await fetch('/api/example').then((r) => (r.ok ? r.json() : Promise.reject(new Error('no example'))));
    paintExample(box, t);
  } catch {
    clear(box).append(h('div', { class: 'xcard' }, h('h3', {}, 'Live example unavailable'), h('p', { class: 'muted small mt' }, 'The quote service did not answer. The planner still works.')));
  }
});

function paintExample(box, t) {
  const rows = t.rows;
  clear(box).append(h('div', { class: 'xcard' },
    h('div', { class: 'xcard-head' }, h('div', {}, h('h3', {}, `Raise ${moneyFull(t.needUsd)} for payday`), h('span', { class: 'muted small' }, 'From live quotes, not a mockup'))),
    h('table', { class: 'rtable mt' }, h('thead', {}, h('tr', {}, h('th', {}, 'Selling'), h('th', {}, 'One day'), h('th', {}, `${t.days} days`))),
      h('tbody', {}, rows.map((r) => h('tr', {}, h('td', {}, r.symbol), h('td', {}, moneyFull(r.lumpCostUsd)), h('td', {}, moneyFull(r.planCostUsd)))))),
    h('div', { class: 'foot' }, h('span', { class: 'dot' }), 'Live from Jupiter just now. ', h('a', { href: '/plan' }, 'Plan your own'))));
  const cmp = $('#cmp');
  if (cmp) clear(cmp).append(...rows.map((r) => h('tr', {}, h('td', {}, r.symbol), h('td', { class: 'num' }, moneyFull(r.lumpCostUsd)), h('td', { class: 'num' }, moneyFull(r.planCostUsd)))));
}
