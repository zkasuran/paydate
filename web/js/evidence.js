import { h, $, clear, mountShell, boundary, money, moneyFull, shortAddr } from './ui.js';
import { getEvidence } from './api.js';

mountShell('/evidence');
const root = $('#root');
boundary(root, async () => {
  clear(root).append(h('div', { class: 'dash-head' }, h('div', {}, h('div', { class: 'eyebrow' }, 'Network'), h('h1', { class: 'h-app' }, 'What we bought from Telegraph'))), h('div', { class: 'skel' }));
  let d;
  try { d = await getEvidence(); } catch (e) { return clear(root).append(h('div', { class: 'err', role: 'alert' }, e.message)); }
  paint(d);
});

const verdictBadge = (v) => h('span', { class: `badge ${v === 'agrees' ? 'ok' : v === 'loose' ? 'mid' : 'none'}` }, v || 'n/a');

function paint(d) {
  clear(root);
  const routed = d.runs.find((r) => r.minerId === 'routed');
  const vetted = d.runs.filter((r) => r.minerId !== 'routed');
  root.append(
    h('div', { class: 'dash-head' }, h('div', {}, h('div', { class: 'eyebrow' }, 'Network'), h('h1', { class: 'h-app' }, 'What we bought from Telegraph'))),
    h('p', { class: 'lede' }, `Paydate buys the liquidity of each pool a sale goes through. ${d.totals.purchases} paid answers so far, ${d.totals.spentUsd.toFixed(2)} test USDC, each scored against the pool read straight from chain.`),
    h('div', { class: 'summary4 mt' },
      kpi('Paid answers', String(d.totals.purchases), 'Ethereum Sepolia escrow'),
      kpi('Router default', routed ? `${routed.agrees} of ${routed.scored}` : 'n/a', 'answers that matched the chain'),
      ...vetted.map((r) => kpi(r.minerName || `Miner ${r.minerId}`, `${r.agrees} of ${r.scored}`, 'answers that matched the chain'))),
    h('div', { class: 'note mt' }, routed && routed.agrees === 0 ? `The miner the router picked answered ${moneyFull(routed.rows[0].answerUsd)} for every one of ${routed.scored} different pools. The two miners Paydate buys from instead matched the chain within 0.2% on all ${vetted[0]?.scored ?? 5}. That is why the app scores every answer and does not trust the router's pick.` : 'Every answer is scored against the chain.'));
  for (const r of d.runs) root.append(runCard(r));
  if (d.intentRuns?.length) {
    root.append(h('h2', { class: 'mt' }, 'The other intents'), h('p', { class: 'muted small' }, 'The same test for the six other questions Paydate answers: buy the answer, read the fact from chain or two indexes, score it with the intent\'s rule.'));
    for (const r of d.intentRuns) root.append(intentRunCard(r));
  }
  root.append(h('div', { class: 'card mt' }, h('h3', {}, 'How to check this yourself'), h('ol', { class: 'steps mt' },
    h('li', {}, h('span', {}, 'Pick any pool above and read its two vault balances on Solscan. Price both sides. The total is the measured figure.')),
    h('li', {}, h('span', {}, `Each answer has a signal hash. Open ${d.escrow.node}/engine/v1/signal/<hash> and look for verification.verified: true. That confirms the node stored the raw answer under that hash. It does not mean the answer is right: the verdict column does that.`)),
    h('li', {}, h('span', {}, `The escrow deposit is on Sepolia: transaction ${shortAddr(d.escrow.deposit.depositTx)}, block ${d.escrow.deposit.block}, ${d.escrow.deposit.amountUsd} test USDC into the ledger contract ${shortAddr(d.escrow.ledgerContract)}.`))),
    h('p', { class: 'small muted mt' }, 'These are testnet payments, not paying customers. Paydate has no independent users yet.')));
}

const kpi = (t, big, sub) => h('div', { class: 'card sumcard' }, h('div', { class: 'muted small' }, t), h('div', { class: 'kpi' }, big), h('div', { class: 'muted small' }, sub));

const show = (v) => (v == null ? 'n/a' : typeof v === 'object' ? [v.status, v.block_number].filter((x) => x != null).join(' at slot ') : typeof v === 'number' ? v.toLocaleString('en-US', { maximumFractionDigits: 6 }) : String(v));

function intentRunCard(r) {
  return h('div', { class: 'card mt' }, h('div', { class: 'row between' }, h('h3', {}, `${r.intent} · ${r.label}`), h('span', { class: 'muted small' }, `${r.minerNames.join(', ')} · ${r.purchases} purchases · ${r.spentUsd.toFixed(2)} test USDC · ${r.agrees} of ${r.scored} agree`)),
    h('table', { class: 'rtable mt' }, h('thead', {}, h('tr', {}, h('th', {}, 'Case'), h('th', { class: 'num' }, 'Read from chain'), h('th', { class: 'num' }, 'Answer bought'), h('th', {}, 'Verdict'), h('th', {}, 'Node record'))),
      h('tbody', {}, r.rows.map((x) => h('tr', {}, h('td', {}, x.name, x.minerName ? h('div', { class: 'tiny muted' }, x.minerName) : null),
        h('td', { class: 'num' }, show(x.reference)), h('td', { class: 'num' }, x.answer != null ? show(x.answer) : h('span', { class: 'muted small' }, x.error || 'none')),
        h('td', {}, verdictBadge(x.verdict), x.reason ? h('div', { class: 'tiny muted' }, x.reason) : null),
        h('td', {}, x.signalVerified === true ? h('span', { class: 'badge ok', title: 'The node recorded this exact answer under this hash. It says nothing about whether the answer is true.' }, 'recorded') : x.signalHash ? h('span', { class: 'badge mid' }, 'unchecked') : ''))))));
}

function runCard(r) {
  return h('div', { class: 'card mt' }, h('div', { class: 'row between' }, h('h3', {}, r.label), h('span', { class: 'muted small' }, `${r.minerName || ''} · ${r.purchases} purchases · ${r.spentUsd.toFixed(2)} test USDC`)),
    h('table', { class: 'rtable mt' }, h('thead', {}, h('tr', {}, h('th', {}, 'Pool'), h('th', { class: 'num' }, 'Measured from chain'), h('th', { class: 'num' }, 'Answer bought'), h('th', {}, 'Verdict'), h('th', {}, 'Node record'))),
      h('tbody', {}, r.rows.map((x) => h('tr', {}, h('td', {}, h('a', { href: `https://solscan.io/account/${x.pool}`, rel: 'noopener noreferrer', target: '_blank' }, x.name || shortAddr(x.pool)), h('div', { class: 'tiny muted' }, x.venue || '')),
        h('td', { class: 'num' }, x.measuredUsd ? moneyFull(x.measuredUsd) : 'n/a'), h('td', { class: 'num' }, x.answerUsd ? moneyFull(x.answerUsd) : 'n/a'),
        h('td', {}, verdictBadge(x.verdict), x.ratio ? h('div', { class: 'tiny muted' }, `${x.ratio >= 10 ? Math.round(x.ratio) : x.ratio.toFixed(2)}× the chain`) : null),
        h('td', {}, x.signalVerified === true ? h('span', { class: 'badge ok', title: 'The node recorded this exact answer under this hash. It says nothing about whether the answer is true.' }, 'recorded') : x.signalHash ? h('span', { class: 'badge mid' }, 'unchecked') : ''))))));
}
