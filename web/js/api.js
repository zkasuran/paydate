import { ADDRESS } from './ui.js';

async function call(path, ms = 75_000) {
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), ms);
  try {
    const res = await fetch(path, { signal: ac.signal, headers: { accept: 'application/json' } });
    const text = await res.text();
    if (text.length > 4_000_000) throw new Error('The answer was too large to read.');
    let body;
    try { body = JSON.parse(text); } catch { throw new Error('The service sent something unreadable. Try again.'); }
    if (!res.ok) throw new Error(typeof body?.error === 'string' && !/^[a-z_]+$/.test(body.error) ? body.error : (body?.message || 'The request failed. Try again in a minute.'));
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

export async function getEvidence() {
  const res = await fetch('/evidence/index.json', { headers: { accept: 'application/json' } });
  if (!res.ok) throw new Error('Evidence file not found.');
  return res.json();
}
