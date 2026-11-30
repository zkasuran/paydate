// Plans and purchases live in one localStorage key. It is user-editable, so every read is validated and capped.
import { ADDRESS } from './ui.js';

const KEY = 'paydate:v1';
const num = (v, lo, hi, d) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d);
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const SIG = /^[1-9A-HJ-NP-Za-km-z]{64,90}$/;
const VOL_CAPS = [0, 0.05, 0.1, 0.25];
const defaults = () => ({ plans: [], purchases: [], settings: { costPct: 0.5, stress: 1, urgency: 'some', volCap: 0 } });

function cleanPlan(p) {
  if (!p || typeof p !== 'object' || !ADDRESS.test(String(p.vault)) || !DATE.test(String(p.payday)) || !DATE.test(String(p.start))) return null;
  const sales = (Array.isArray(p.sales) ? p.sales : []).slice(0, 400).filter((s) => s && DATE.test(String(s.date)) && ADDRESS.test(String(s.mint))).map((s) => ({
    date: String(s.date), mint: String(s.mint), symbol: String(s.symbol || '').slice(0, 16), usd: num(s.usd, 0, 1e9, 0), decimals: num(s.decimals, 0, 18, 9), price: num(s.price, 0, 1e9, 0),
    expectedCostUsd: num(s.expectedCostUsd, 0, 1e9, 0), done: s.done === true, doneUsd: num(s.doneUsd, 0, 1e9, 0),
    // Set when the sale was confirmed on chain from its transaction signature (Today page).
    sig: SIG.test(String(s.sig || '')) ? String(s.sig) : '', slot: num(s.slot, 0, 1e13, 0), soldTokens: num(s.soldTokens, 0, 1e18, 0),
  }));
  return { id: String(p.id || '').slice(0, 40), vault: String(p.vault), payday: String(p.payday), start: String(p.start), needUsd: num(p.needUsd, 0, 1e10, 0), costPct: num(p.costPct, 0.05, 5, 0.5), created: num(p.created, 0, 4e12, 0), expectedCostUsd: num(p.expectedCostUsd, 0, 1e9, 0), lumpCostUsd: num(p.lumpCostUsd, 0, 1e9, 0), sales };
}

export function load() {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) || 'null');
    if (!raw || typeof raw !== 'object') return defaults();
    const d = defaults();
    const s = raw.settings && typeof raw.settings === 'object' ? raw.settings : {};
    d.settings = { costPct: num(s.costPct, 0.05, 5, 0.5), stress: num(s.stress, 1, 20, 1), urgency: ['none', 'some', 'strong'].includes(s.urgency) ? s.urgency : 'some', volCap: VOL_CAPS.includes(s.volCap) ? s.volCap : 0 };
    d.plans = (Array.isArray(raw.plans) ? raw.plans : []).map(cleanPlan).filter(Boolean).slice(0, 12);
    d.purchases = (Array.isArray(raw.purchases) ? raw.purchases : []).slice(0, 200).filter((p) => p && typeof p === 'object').map((p) => ({
      at: num(p.at, 0, 4e12, 0), pool: ADDRESS.test(String(p.pool)) ? String(p.pool) : '', minerId: String(p.minerId || '').slice(0, 20), minerName: String(p.minerName || '').slice(0, 80),
      answerUsd: num(p.answerUsd, 0, 1e13, 0), measuredUsd: num(p.measuredUsd, 0, 1e13, 0), verdict: ['agrees', 'loose', 'disagrees', 'unusable'].includes(p.verdict) ? p.verdict : 'unusable',
      costUsd: num(p.costUsd, 0, 100, 0), signalHash: /^0x[0-9a-fA-F]{64}$/.test(String(p.signalHash)) ? String(p.signalHash) : '', signalVerified: p.signalVerified === true,
    }));
    return d;
  } catch { return defaults(); }
}
export const save = (s) => { try { localStorage.setItem(KEY, JSON.stringify(s)); return true; } catch { return false; } };
export function update(fn) { const s = load(); fn(s); save(s); return s; }
