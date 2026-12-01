// Check that an executed transaction is the day's sale: it succeeded, the vault's token went down and its USDC went up.
// Input is the transaction miner's answer (/api/miner/tx). Pure, so the tests and the Today page share it.
export const USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
export const WSOL = 'So11111111111111111111111111111111111111112';

/**
 * tx: {status, slot, token_changes: [{owner, mint, change}], value_sol}. sale: {vault, mint}.
 * Returns {ok:true, receivedUsdc, soldTokens, slot} or {ok:false, reason}.
 */
export function confirmSale(tx, { vault, mint }) {
  if (!tx || typeof tx !== 'object') return { ok: false, reason: 'No answer for that signature.' };
  if (tx.status === 'not_found') return { ok: false, reason: 'Solana has no record of that signature. Check it was copied in full.' };
  if (tx.status === 'pending') return { ok: false, reason: 'That transaction has not confirmed yet. Try again in a minute.' };
  if (tx.status === 'reverted') return { ok: false, reason: 'That transaction failed on chain, so nothing was sold. Draft the sale again.' };
  if (tx.status !== 'confirmed') return { ok: false, reason: 'The transaction status could not be read.' };
  const mine = (tx.token_changes || []).filter((c) => c.owner === vault);
  const usdc = mine.filter((c) => c.mint === USDC).reduce((t, c) => t + c.change, 0);
  // Native SOL leaves the vault as lamports, not as a token balance, when the swap wraps it on the fly.
  const lamports = -(tx.sol_changes || []).filter((c) => c.account === vault).reduce((t, c) => t + c.change, 0);
  const wrapped = -mine.filter((c) => c.mint === mint).reduce((t, c) => t + c.change, 0);
  const sold = mint === WSOL ? Math.max(wrapped, 0) + Math.max(lamports, 0) : wrapped;
  if (!mine.length && !(mint === WSOL && lamports > 0)) return { ok: false, reason: 'This transaction did not change the vault\'s balances. Is it the right one?' };
  if (!(usdc > 0)) return { ok: false, reason: 'No USDC came into the vault in this transaction.' };
  if (!(sold > 0)) return { ok: false, reason: 'The vault did not sell this token in this transaction.' };
  return { ok: true, receivedUsdc: usdc, soldTokens: sold, slot: tx.slot ?? null };
}

const statusReason = (tx) => {
  if (!tx || typeof tx !== 'object') return 'No answer for that signature.';
  if (tx.status === 'not_found') return 'Solana has no record of that signature. Check it was copied in full.';
  if (tx.status === 'pending') return 'That transaction has not confirmed yet. Try again in a minute.';
  if (tx.status === 'reverted') return 'That transaction failed on chain, so nobody was paid. Draft the payout again.';
  if (tx.status !== 'confirmed') return 'The transaction status could not be read.';
  return null;
};

/**
 * Check that a transaction is one payout draft: it succeeded, each person in `recipients` ([{wallet, usdc}]) received
 * their USDC, and the vault's USDC went down by the total. Returns {ok, paid, missing, slot} or {ok:false, reason}.
 */
export function confirmPayout(tx, { vault, recipients }) {
  const bad = statusReason(tx);
  if (bad) return { ok: false, reason: bad };
  const changes = tx.token_changes || [];
  const got = (owner) => changes.filter((c) => c.owner === owner && c.mint === USDC).reduce((t, c) => t + c.change, 0);
  const paid = [];
  const missing = [];
  for (const r of recipients) {
    const received = got(r.wallet);
    if (Math.abs(received - r.usdc) <= 0.000001 + r.usdc * 1e-9) paid.push({ wallet: r.wallet, usdc: received });
    else missing.push({ wallet: r.wallet, expected: r.usdc, received });
  }
  const total = recipients.reduce((t, r) => t + r.usdc, 0);
  const out = -got(vault);
  if (!paid.length) return { ok: false, reason: 'Nobody on this draft received USDC in that transaction. Is it the right signature?' };
  if (missing.length) return { ok: false, reason: `${missing.length} of ${recipients.length} people on this draft did not receive their amount in that transaction.`, paid, missing };
  if (Math.abs(out - total) > 0.00001) return { ok: false, reason: 'The USDC did not come from this vault.' };
  return { ok: true, paid, missing, totalUsdc: total, slot: tx.slot ?? null };
}
