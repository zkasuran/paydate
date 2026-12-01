// The team and its pay schedule. Pure, shared by the Team, Plan, Today, Treasury and Report pages and the tests.
import { addDays, daysBetween, valid, label } from './dates.js';
import { isAddress } from './b58.js';
import { parseCsv, toCsv, unguard } from './csv.js';

export const MAX_MEMBERS = 200;
export const MAX_PER_PERSON = 10_000_000;
const cut = (s, n) => unguard(String(s ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim()).slice(0, n);
const cents = (x) => Math.round(x * 100) / 100;

/** "$5,000.50", "5000.5 USDC" or 5000.5. null when it is not an amount. */
export function parseAmount(v) {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  const s = String(v ?? '').replace(/[\s$,]/g, '').replace(/usdc?$/i, '');
  return /^\d+(\.\d+)?$/.test(s) ? Number(s) : null;
}

const OFF = /^(no|n|false|0|inactive|paused|off)$/i;

/** One contributor, cleaned. Returns {member} or {error}. The wallet is the id: one person, one wallet. */
export function checkMember(m) {
  const name = cut(m?.name, 60);
  const wallet = String(m?.wallet ?? '').trim();
  const who = name || 'This row';
  if (!isAddress(wallet)) return { error: `${who}: the wallet is not a Solana address.` };
  const usd = parseAmount(m?.usd ?? m?.amount);
  if (usd == null || usd < 0.01) return { error: `${who}: the amount must be at least $0.01.` };
  if (usd > MAX_PER_PERSON) return { error: `${who}: more than $10,000,000 a payday. Check the amount.` };
  const a = m?.active;
  const active = a === false ? false : typeof a === 'string' ? !OFF.test(a.trim()) : true;
  return { member: { id: wallet, name: name || `Contributor ${wallet.slice(0, 4)}`, wallet, usd: cents(usd), active, note: cut(m?.note, 80) } };
}

export function cleanSchedule(s) {
  if (s?.kind === 'weeks') {
    const every = [1, 2, 4].includes(Number(s.every)) ? Number(s.every) : 2;
    const anchor = valid(String(s.anchor || '')) ? String(s.anchor) : '2026-01-02';
    return { kind: 'weeks', every, anchor };
  }
  return { kind: 'monthly', day: Math.min(28, Math.max(1, Math.round(Number(s?.day) || 1))) };
}

/** The team as stored. Unknown fields dropped, members validated and de-duplicated by wallet. */
export function cleanTeam(t) {
  const seen = new Set();
  const members = [];
  for (const m of Array.isArray(t?.members) ? t.members.slice(0, MAX_MEMBERS * 2) : []) {
    const r = checkMember(m);
    if (!r.member || seen.has(r.member.wallet)) continue;
    seen.add(r.member.wallet);
    members.push(r.member);
    if (members.length >= MAX_MEMBERS) break;
  }
  return { name: cut(t?.name, 60), members, schedule: cleanSchedule(t?.schedule) };
}

/**
 * The next `count` paydays on or after `from` (inclusive) or strictly after it. Monthly days run 1 to 28 so every
 * month has one. A weekly schedule repeats every 1, 2 or 4 weeks from its anchor date.
 */
export function paydays(schedule, from, count = 6, { inclusive = true } = {}) {
  const s = cleanSchedule(schedule);
  const out = [];
  if (s.kind === 'weeks') {
    const step = 7 * s.every;
    let d = addDays(s.anchor, Math.ceil(daysBetween(s.anchor, from) / step) * step);
    if (!inclusive && d === from) d = addDays(d, step);
    while (out.length < count) { out.push(d); d = addDays(d, step); }
    return out;
  }
  let [y, m] = from.split('-').map(Number);
  while (out.length < count) {
    const d = `${y}-${String(m).padStart(2, '0')}-${String(s.day).padStart(2, '0')}`;
    if (d > from || (inclusive && d === from)) out.push(d);
    m += 1;
    if (m > 12) { m = 1; y += 1; }
  }
  return out;
}

/** Average days between paydays. */
export const cycleDays = (schedule) => { const s = cleanSchedule(schedule); return s.kind === 'weeks' ? 7 * s.every : 30.44; };

const ordinal = (n) => `${n}${n % 10 === 1 && n !== 11 ? 'st' : n % 10 === 2 && n !== 12 ? 'nd' : n % 10 === 3 && n !== 13 ? 'rd' : 'th'}`;
export function describeSchedule(schedule) {
  const s = cleanSchedule(schedule);
  if (s.kind === 'monthly') return `the ${ordinal(s.day)} of each month`;
  return `${s.every === 1 ? 'every week' : `every ${s.every} weeks`} from ${label(s.anchor)}`;
}

export const activeMembers = (members) => (members || []).filter((m) => m.active);
export const teamTotal = (members) => cents(activeMembers(members).reduce((t, m) => t + m.usd, 0));
/** The payout request for the active members. */
export const payoutRecipients = (members) => activeMembers(members).map((m) => ({ name: m.name, wallet: m.wallet, amount: m.usd }));

/**
 * Read a pasted or uploaded roster. With a header row, columns are found by name (name, wallet or address, usdc or
 * amount, active, note or role). Without one, the wallet column is the one holding an address and the amount the
 * first other column that reads as a number. Returns {members, errors}; one error per line that cannot be used.
 */
export function parseRoster(text, existing = []) {
  const rows = parseCsv(text, { maxRows: MAX_MEMBERS + 1 });
  if (!rows.length) return { members: [], errors: ['Paste at least one row: name, wallet, amount.'] };
  const head = rows[0].map((x) => x.toLowerCase());
  let cols;
  let start = 0;
  if (head.some((x) => /wallet|address|pubkey/.test(x))) {
    const find = (re) => head.findIndex((x) => re.test(x));
    cols = { wallet: find(/wallet|address|pubkey/), usd: find(/usdc|usd|amount|pay|salary/), name: find(/name|contributor|who/), active: find(/active|status/), note: find(/note|role|title/) };
    start = 1;
  } else {
    const r0 = rows[0];
    const wallet = r0.findIndex((x) => isAddress(x));
    const usd = r0.findIndex((x, i) => i !== wallet && parseAmount(x) != null);
    const name = r0.findIndex((x, i) => i !== wallet && i !== usd);
    cols = { wallet, usd, name, active: -1, note: r0.findIndex((x, i) => ![wallet, usd, name].includes(i)) };
  }
  if (cols.wallet < 0 || cols.usd < 0) return { members: [], errors: ['Could not find a wallet column and an amount column. Use: name, wallet, usdc.'] };
  const seen = new Set((existing || []).map((m) => m.wallet));
  const members = [];
  const errors = [];
  rows.slice(start).forEach((r, i) => {
    const at = (k) => (cols[k] >= 0 ? r[cols[k]] : undefined);
    const got = checkMember({ name: at('name'), wallet: at('wallet'), usd: at('usd'), active: at('active'), note: at('note') });
    const n = i + start + 1;
    if (got.error) errors.push(`Line ${n}: ${got.error}`);
    else if (seen.has(got.member.wallet)) errors.push(`Line ${n}: ${got.member.name} has a wallet that is already on the team.`);
    else { seen.add(got.member.wallet); members.push(got.member); }
  });
  if (members.length + (existing || []).length > MAX_MEMBERS) return { members: [], errors: [`At most ${MAX_MEMBERS} people on a team.`] };
  return { members, errors };
}

export const rosterCsv = (members) => toCsv(['name', 'wallet', 'usdc', 'active', 'note'], (members || []).map((m) => [m.name, m.wallet, m.usd, m.active ? 'yes' : 'no', m.note || '']));

// A made-up team so the Team page is never empty. The wallets are random keys nobody holds, and the sample vault they
// are paid from does not exist, so a sample payout can never move real money.
export const SAMPLE_TEAM = {
  name: 'Sample DAO',
  schedule: { kind: 'monthly', day: 1 },
  members: [
    ['Ada (protocol lead)', '6mxGWSCHYjVHFnf8kiDjqdeanny7tfZRUDfgHgMZpKD2', 70000, 'Core'],
    ['Bram (smart contracts)', '8eNFNNYJowZYrV1xHWGTgwdkXVBfFTJ4aEY5r28Y6cEu', 60000, 'Core'],
    ['Chen (frontend)', 'HjvTYCnnK1H6fywN2kUB5o3mGPf1Brm93ikYC6nZR9j4', 45000, 'Core'],
    ['Dara (research)', '2Lo2ULL5oJhLEF3jYLzNy2jC2ZGnMfetZvwSioYRAy2B', 40000, 'Grants'],
    ['Eli (community)', '3fvwYqZw4mVq1FgJKjStZ6KP2baTsSkvj3CFB4hipgCB', 30000, 'Ops'],
    ['Femi (design)', 'CyLmX5HYkmpWSrQ79FP3juvSFftDtBdmZLQ8j1PUWYdB', 30000, 'Core'],
    ['Gus (security review)', 'AGzP1A7GRaXxsSjjNBK89jAeXrKqCEVmXrDmvz3ELcx2', 25000, 'Contract'],
  ].map(([name, wallet, usd, note]) => ({ id: wallet, name, wallet, usd, active: true, note })),
};
