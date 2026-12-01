import { ADDRESS } from './ui.js';

async function call(path, ms = 75_000, payload = undefined) {
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), ms);
  try {
    const init = payload === undefined ? { headers: { accept: 'application/json' } } : { method: 'POST', headers: { accept: 'application/json', 'content-type': 'application/json' }, body: JSON.stringify(payload) };
    const res = await fetch(path, { signal: ac.signal, ...init });
    const text = await res.text();
    if (text.length > 4_000_000) throw new Error('The answer was too large to read.');
    let body;
    try { body = JSON.parse(text); } catch { throw new Error('The service sent something unreadable. Try again.'); }
    if (!res.ok || body?.verified === false) throw new Error(typeof body?.error === 'string' && !/^[a-z_]+$/.test(body.error) ? body.error : (body?.message || 'The request failed. Try again in a minute.'));
    return body;
  } catch (e) {
    if (e.name === 'AbortError') throw new Error('This is taking too long. Try again in a minute.');
    if (e instanceof TypeError) throw new Error('You appear to be offline.');
    throw e;
  } finally { clearTimeout(t); }
}

export async function getTreasury(vault, needUsd) {
  if (!ADDRESS.test(vault)) throw new Error('That does not look like a Solana address.');
  const b = await call(`/api/treasury?vault=${vault}&need=${Math.round(needUsd)}`);
  if (!Array.isArray(b.assets) || !b.assets.every((a) => a && typeof a.mint === 'string' && typeof a.valueUsd === 'number')) throw new Error('The answer had an unexpected shape.');
  return b;
}

export async function getDraft(vault, mint, rawAmount) {
  if (!ADDRESS.test(vault) || !ADDRESS.test(mint) || !/^[1-9][0-9]{0,19}$/.test(rawAmount)) throw new Error('Bad draft request.');
  const b = await call(`/api/draft?vault=${vault}&mint=${mint}&amount=${rawAmount}`, 40_000);
  if (typeof b.messageBase58 !== 'string' || !(b.expectedUsdc > 0)) throw new Error('The draft had an unexpected shape.');
  return b;
}

/** Payout drafts for Squads. recipients: [{name, wallet, amount}]. */
export async function postPayout(vault, recipients, memo) {
  const b = await call('/api/payout', 60_000, { vault, recipients, memo });
  if (!Array.isArray(b.drafts) || !b.drafts.every((d) => typeof d.messageBase58 === 'string')) throw new Error('The payout draft had an unexpected shape.');
  return b;
}

/** The transaction miner's answer for a signature. */
export async function getTx(sig) {
  if (!/^[1-9A-HJ-NP-Za-km-z]{64,90}$/.test(sig)) throw new Error('Paste the full transaction signature from Squads or Solscan.');
  return call(`/api/miner/tx?tx_hash=${encodeURIComponent(sig)}&chain=solana`, 40_000);
}

export async function getEvidence() {
  const res = await fetch('/evidence/index.json', { headers: { accept: 'application/json' } });
  if (!res.ok) throw new Error('Evidence file not found.');
  return res.json();
}
