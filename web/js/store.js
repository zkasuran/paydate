// Everything Paydate remembers lives in one localStorage key: plans, the team, payouts and settings. It is
// user-editable, so every read is validated and capped. A backup is the same data as a JSON file.
import { ADDRESS } from './ui.js';
import { cleanTeam } from './payroll.js';

const KEY = 'paydate:v1';
const num = (v, lo, hi, d) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d);
const str = (v, n) => String(v ?? '').replace(/[\u0000-\u001f]/g, '').slice(0, n);
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const SIG = /^[1-9A-HJ-NP-Za-km-z]{64,90}$/;
const VOL_CAPS = [0, 0.05, 0.1, 0.25];
const defaults = () => ({ plans: [], purchases: [], payouts: [], team: cleanTeam({}), settings: { costPct: 0.5, stress: 1, urgency: 'some', volCap: 0, vault: '' } });

/** A saved plan, cleaned. null when it is not one. Exported for share links and backups. */
export function cleanPlan(p) {
  if (!p || typeof p !== 'object' || !ADDRESS.test(String(p.vault)) || !DATE.test(String(p.payday)) || !DATE.test(String(p.start))) return null;
  const sales = (Array.isArray(p.sales) ? p.sales : []).slice(0, 400).filter((s) => s && DATE.test(String(s.date)) && ADDRESS.test(String(s.mint))).map((s) => ({
    date: String(s.date), mint: String(s.mint), symbol: str(s.symbol, 16), usd: num(s.usd, 0, 1e9, 0), decimals: num(s.decimals, 0, 18, 9), price: num(s.price, 0, 1e9, 0),
    expectedCostUsd: num(s.expectedCostUsd, 0, 1e9, 0), done: s.done === true, doneUsd: num(s.doneUsd, 0, 1e9, 0),
    // Set when the sale was confirmed on chain from its transaction signature (Today page).
    sig: SIG.test(String(s.sig || '')) ? String(s.sig) : '', slot: num(s.slot, 0, 1e13, 0), soldTokens: num(s.soldTokens, 0, 1e18, 0),
    // The quote of the last draft: what Jupiter expected to pay for quoteTokens. Measures the slippage of the real sale.
    quoteUsdc: num(s.quoteUsdc, 0, 1e9, 0), quoteTokens: num(s.quoteTokens, 0, 1e18, 0), quotedAt: num(s.quotedAt, 0, 4e12, 0),
  }));
  return { id: str(p.id, 40), vault: String(p.vault), payday: String(p.payday), start: String(p.start), needUsd: num(p.needUsd, 0, 1e10, 0), costPct: num(p.costPct, 0.05, 5, 0.5), created: num(p.created, 0, 4e12, 0), expectedCostUsd: num(p.expectedCostUsd, 0, 1e9, 0), lumpCostUsd: num(p.lumpCostUsd, 0, 1e9, 0), sample: p.sample === true, sales };
}

/** A payout record: who was drafted to be paid on a payday, and the signatures that confirmed it. */
export function cleanPayout(p) {
  if (!p || typeof p !== 'object' || !ADDRESS.test(String(p.vault)) || !DATE.test(String(p.payday))) return null;
  const recipients = (Array.isArray(p.recipients) ? p.recipients : []).slice(0, 200).filter((r) => r && ADDRESS.test(String(r.wallet))).map((r) => ({ name: str(r.name, 60), wallet: String(r.wallet), usdc: num(r.usdc, 0, 1e8, 0), draft: num(r.draft, 1, 100, 1), paid: r.paid === true }));
  const drafts = (Array.isArray(p.drafts) ? p.drafts : []).slice(0, 100).map((d) => ({
    index: num(d?.index, 1, 100, 1), sig: SIG.test(String(d?.sig || '')) ? String(d.sig) : '', slot: num(d?.slot, 0, 1e13, 0), confirmed: d?.confirmed === true,
    // The message stays with the record, so a treasurer can import it, come back after execution and confirm it.
    message: /^[1-9A-HJ-NP-Za-km-z]{1,2400}$/.test(String(d?.message || '')) ? String(d.message) : '',
    totalUsdc: num(d?.totalUsdc, 0, 1e10, 0), bytes: num(d?.bytes, 0, 2000, 0), createsAccounts: num(d?.createsAccounts, 0, 100, 0),
    sim: ['ok', 'failed', 'skipped'].includes(d?.sim) ? d.sim : 'skipped', simNote: str(d?.simNote, 300),
  }));
  return { id: str(p.id, 60), vault: String(p.vault), payday: String(p.payday), at: num(p.at, 0, 4e12, 0), sample: p.sample === true, recipients, drafts, totalUsdc: num(p.totalUsdc, 0, 1e10, 0) };
}

/** Derived: a payout is confirmed when every draft has a confirmed signature. */
export const payoutConfirmed = (p) => p.drafts.length > 0 && p.drafts.every((d) => d.confirmed);

function clean(raw) {
  const d = defaults();
  if (!raw || typeof raw !== 'object') return d;
  const s = raw.settings && typeof raw.settings === 'object' ? raw.settings : {};
  d.settings = { costPct: num(s.costPct, 0.05, 5, 0.5), stress: num(s.stress, 1, 20, 1), urgency: ['none', 'some', 'strong'].includes(s.urgency) ? s.urgency : 'some', volCap: VOL_CAPS.includes(s.volCap) ? s.volCap : 0, vault: ADDRESS.test(String(s.vault || '')) ? String(s.vault) : '' };
  d.plans = (Array.isArray(raw.plans) ? raw.plans : []).map(cleanPlan).filter(Boolean).slice(0, 24);
  d.payouts = (Array.isArray(raw.payouts) ? raw.payouts : []).map(cleanPayout).filter(Boolean).slice(0, 48);
  d.team = cleanTeam(raw.team);
  d.purchases = (Array.isArray(raw.purchases) ? raw.purchases : []).slice(0, 200).filter((p) => p && typeof p === 'object').map((p) => ({
    at: num(p.at, 0, 4e12, 0), pool: ADDRESS.test(String(p.pool)) ? String(p.pool) : '', minerId: str(p.minerId, 20), minerName: str(p.minerName, 80),
    answerUsd: num(p.answerUsd, 0, 1e13, 0), measuredUsd: num(p.measuredUsd, 0, 1e13, 0), verdict: ['agrees', 'loose', 'disagrees', 'unusable'].includes(p.verdict) ? p.verdict : 'unusable',
    costUsd: num(p.costUsd, 0, 100, 0), signalHash: /^0x[0-9a-fA-F]{64}$/.test(String(p.signalHash)) ? String(p.signalHash) : '', signalVerified: p.signalVerified === true,
  }));
  return d;
}

export function load() {
  try { return clean(JSON.parse(localStorage.getItem(KEY) || 'null')); } catch { return defaults(); }
}
export const save = (s) => { try { localStorage.setItem(KEY, JSON.stringify(s)); return true; } catch { return false; } };
export function update(fn) { const s = load(); fn(s); save(s); return s; }

/** Everything as a JSON file a treasurer can keep or move to another browser. */
export function backup(now = Date.now()) {
  return `${JSON.stringify({ app: 'paydate', v: 1, exportedAt: new Date(now).toISOString(), data: load() }, null, 1)}\n`;
}

/** Replace the stored data with a backup. Returns counts of what was restored, or throws with a plain message. */
export function restore(text) {
  let doc;
  try { doc = JSON.parse(String(text)); } catch { throw new Error('That file is not a Paydate backup.'); }
  if (!doc || doc.app !== 'paydate' || doc.v !== 1 || typeof doc.data !== 'object') throw new Error('That file is not a Paydate backup.');
  const d = clean(doc.data);
  if (!save(d)) throw new Error('This browser would not store the backup.');
  return { plans: d.plans.length, people: d.team.members.length, payouts: d.payouts.length };
}

/** The vault to open pages on: the saved one, else null (pages then fall back to the sample treasury). */
export const savedVault = () => load().settings.vault || null;
