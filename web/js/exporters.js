// Files and text a treasurer hands to other people: the schedule as CSV, sale days as a calendar, and a short memo for
// the DAO's governance channel. Pure, so the output is the same in every browser and in the tests.
import { toCsv } from './csv.js';
import { label, addDays } from './dates.js';

const money = (x) => `$${Math.round(x).toLocaleString('en-US')}`;
const short = (a) => (a && a.length > 12 ? `${a.slice(0, 4)}…${a.slice(-4)}` : a || '');

const status = (s, today) => (s.done ? (s.sig ? 'confirmed on chain' : 'marked done') : today && s.date < today ? 'overdue' : 'planned');

/** Every planned sale of the given plans, one row each, with what happened to it. */
export function salesCsv(plans, today = null) {
  const rows = plans.flatMap((p) => p.sales.map((s) => [p.payday, p.vault, s.date, s.symbol, s.mint, s.usd, s.expectedCostUsd, status(s, today), s.doneUsd || '', s.soldTokens || '', s.quoteUsdc || '', s.sig || '', s.slot || '']));
  return toCsv(['payday', 'vault', 'date', 'token', 'mint', 'planned_usd', 'expected_cost_usd', 'status', 'usdc_received', 'tokens_sold', 'quoted_usdc', 'signature', 'slot'], rows);
}
export const planCsv = (plan, today = null) => salesCsv([plan], today);

/** Payouts with one row per person paid. */
export function payoutsCsv(payouts) {
  const rows = [];
  for (const p of payouts) for (const r of p.recipients) rows.push([p.payday, r.name, r.wallet, r.usdc, p.confirmed ? 'confirmed on chain' : 'drafted', (p.sigs || []).join(' '), p.vault]);
  return toCsv(['payday', 'name', 'wallet', 'usdc', 'status', 'signatures', 'vault'], rows);
}

// ---- iCalendar (RFC 5545): all-day events, CRLF line ends, lines folded at 75 octets ------------------------------
const esc = (s) => String(s).replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
function fold(lineText) {
  const bytes = new TextEncoder().encode(lineText);
  if (bytes.length <= 75) return lineText;
  const out = [];
  let cur = '';
  let len = 0;
  for (const ch of lineText) {
    const n = new TextEncoder().encode(ch).length;
    if (len + n > (out.length ? 74 : 75)) { out.push(cur); cur = ''; len = 0; }
    cur += ch;
    len += n;
  }
  out.push(cur);
  return out.join('\r\n ');
}
const ymd = (d) => d.replace(/-/g, '');
const stamp = (ms) => new Date(ms).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');

/** A calendar with one event per day that has sales, one for payday, and the payout. Times are all-day in UTC. */
export function planIcs(plan, { url = '', now = Date.now() } = {}) {
  const byDay = new Map();
  for (const s of plan.sales) { const d = byDay.get(s.date) || []; d.push(s); byDay.set(s.date, d); }
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Paydate//Payroll plan//EN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH', `X-WR-CALNAME:${esc(`Paydate ${label(plan.payday)}`)}`];
  const event = (date, summary, description, uid) => lines.push('BEGIN:VEVENT', `UID:${uid}@paydate`, `DTSTAMP:${stamp(now)}`, `DTSTART;VALUE=DATE:${ymd(date)}`, `DTEND;VALUE=DATE:${ymd(addDays(date, 1))}`, `SUMMARY:${esc(summary)}`, `DESCRIPTION:${esc(description)}`, 'TRANSP:TRANSPARENT', 'END:VEVENT');
  for (const [date, sales] of [...byDay.entries()].sort()) {
    const total = sales.reduce((t, s) => t + s.usd, 0);
    event(date, `Paydate: sell ${money(total)} (${sales.map((s) => s.symbol).join(', ')})`,
      `${sales.map((s) => `${s.symbol} ${money(s.usd)}, expected cost ${money(s.expectedCostUsd)}`).join('\n')}\nDraft each sale for Squads on the day: quotes go stale.${url ? `\n${url}` : ''}`, `${plan.id}-${date}`);
  }
  event(plan.payday, `Payday: ${money(plan.needUsd)} payroll`, `Payroll of ${money(plan.needUsd)} from vault ${plan.vault}.${url ? `\n${url}` : ''}`, `${plan.id}-payday`);
  lines.push('END:VCALENDAR');
  return `${lines.map(fold).join('\r\n')}\r\n`;
}

/**
 * A memo for the DAO's governance channel: what will be sold, when, what it is expected to cost and how members approve it.
 * team (optional): {people, totalUsd}.
 */
export function governanceMemo(plan, { team = null, sample = false } = {}) {
  const total = plan.sales.reduce((t, s) => t + s.usd, 0);
  const days = [...new Set(plan.sales.map((s) => s.date))].sort();
  const byToken = new Map();
  for (const s of plan.sales) byToken.set(s.symbol, (byToken.get(s.symbol) || 0) + s.usd);
  const lines = [
    `## Payroll for ${label(plan.payday)}${sample ? ' (sample treasury)' : ''}`,
    '',
    `- **Payroll:** ${money(plan.needUsd)}${team?.people ? ` to ${team.people} contributor${team.people === 1 ? '' : 's'}` : ''}, paid in USDC from vault \`${plan.vault}\`.`,
    total > 0 ? `- **To raise:** ${money(total)} over ${days.length} day${days.length === 1 ? '' : 's'}, ${label(days[0])} to ${label(days.at(-1))}.` : '- **To raise:** nothing. USDC on hand covers it.',
  ];
  if (total > 0) {
    lines.push(`- **Sales:** ${[...byToken.entries()].sort((a, b) => b[1] - a[1]).map(([sym, usd]) => `${sym} ${money(usd)}`).join(', ')}.`);
    lines.push(`- **Expected cost:** ${money(plan.expectedCostUsd)} (${((plan.expectedCostUsd / total) * 10000).toFixed(1)} bps)${plan.lumpCostUsd ? `, against ${money(plan.lumpCostUsd)} for selling it all in one day` : ''}.`);
    lines.push(`- **Limit:** no sale costs more than ${plan.costPct}% against a tiny sale, measured on Jupiter quotes. Each pool is asked for at most 10% of its liquidity.`);
  }
  lines.push('', '### Schedule', '', '| Day | Sales |', '|---|---|');
  for (const d of days) lines.push(`| ${label(d)} | ${plan.sales.filter((s) => s.date === d).map((s) => `${s.symbol} ${money(s.usd)}`).join(', ')} |`);
  lines.push(`| ${label(plan.payday)} | Payout: ${money(plan.needUsd)} |`);
  lines.push('', 'Each sale and the payout are drafted by Paydate as unsigned transactions and imported into Squads. Members approve each one as usual. Paydate never signs or sends anything.');
  return `${lines.join('\n')}\n`;
}

/** Short text for a chat message or a push notification about today's work. */
export function todayText(plan, today) {
  const due = plan.sales.filter((s) => !s.done && s.date <= today);
  if (!due.length) return `Paydate: nothing to sell today for the ${label(plan.payday)} payroll.`;
  return `Paydate: ${due.length} sale${due.length === 1 ? '' : 's'} due for the ${label(plan.payday)} payroll from ${short(plan.vault)}: ${due.map((s) => `${s.symbol} ${money(s.usd)}${s.date < today ? ' (overdue)' : ''}`).join(', ')}.`;
}
