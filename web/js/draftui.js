import { h, moneyFull } from './ui.js';
import { today } from './dates.js';

export function draftBox(d, x, date) {
  const ta = h('textarea', { readonly: '', 'aria-label': 'Transaction message for Squads' }, d.messageBase58);
  return h('div', { class: 'draft' },
    h('div', {}, h('b', {}, `Expect about ${moneyFull(d.expectedUsdc)} USDC`), ` (at least ${moneyFull(d.minUsdc)}). Route: ${d.route.join(', ')}.`),
    h('ol', { class: 'steps small' },
      h('li', {}, h('span', {}, 'Open your multisig in Squads, then Transactions, then Import Transaction.')),
      h('li', {}, h('span', {}, 'Paste this message and import it. Your members review and approve it as usual.'))),
    ta,
    h('div', { class: 'row' }, h('button', { class: 'btn', type: 'button', onclick: async (e) => { try { await navigator.clipboard.writeText(d.messageBase58); e.target.textContent = 'Copied'; } catch { ta.select(); } } }, 'Copy message'),
      h('span', { class: 'tiny muted' }, `Fee payer is your vault. ${date > today() ? 'This quote is live now. Draft again on the day.' : 'The quote is live, so import it within a few minutes.'}`)));
}
