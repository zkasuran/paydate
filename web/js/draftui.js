import { h, moneyFull, copyButton } from './ui.js';
import { today } from './dates.js';

/** What the plan expected this sale to bring in, after its cost. */
const plannedNet = (x) => x.usd - (x.expectedCostUsd ?? x.costUsd ?? 0);

export function draftBox(d, x, date) {
  const ta = h('textarea', { readonly: '', 'aria-label': 'Transaction message for Squads' }, d.messageBase58);
  const planned = plannedNet(x);
  const diff = planned > 0 ? (d.expectedUsdc - planned) / planned : null;
  const drift = diff == null ? null : h('div', { class: `small ${diff < -0.01 ? 'warn-text' : 'muted'}` },
    `The plan expected about ${moneyFull(planned)}. The quote now pays ${moneyFull(d.expectedUsdc)} (${diff >= 0 ? '+' : ''}${(diff * 100).toFixed(2)}%), price moves and cost together.${diff < -0.01 ? ' That is more than 1% below plan: consider selling less today, or re-plan the rest.' : ''}`);
  return h('div', { class: 'draft' },
    h('div', {}, h('b', {}, `Expect about ${moneyFull(d.expectedUsdc)} USDC`), ` (at least ${moneyFull(d.minUsdc)}). Route: ${d.route.join(', ')}.`),
    drift,
    h('ol', { class: 'steps small' },
      h('li', {}, h('span', {}, 'Open your multisig in Squads, then Transactions, then Import Transaction.')),
      h('li', {}, h('span', {}, 'Paste this message and import it. Your members review and approve it as usual.'))),
    ta,
    h('div', { class: 'row' }, copyButton('Copy message', d.messageBase58),
      h('span', { class: 'tiny muted' }, `Fee payer is your vault. ${date > today() ? 'This quote is live now. Draft again on the day.' : 'The quote is live, so import it within a few minutes.'}`)));
}
