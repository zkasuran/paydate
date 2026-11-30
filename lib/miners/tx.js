// ONCHAIN_TX_LOOKUP_GENERAL for Solana: status, slot, fee payer, SOL moved and token balance changes of one signature.
// "not_found" is only returned when the cluster has no record of the signature at all. A failed transaction is "reverted".
import * as sol from '../solana.js';
import { fail, requireSolana, round, units, solscan } from './common.js';

export const intent = 'ONCHAIN_TX_LOOKUP_GENERAL';

const LABELS = {
  '11111111111111111111111111111111': 'System Program',
  ComputeBudget111111111111111111111111111111: 'Compute Budget',
  TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA: 'Token Program',
  TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb: 'Token-2022',
  ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL: 'Associated Token Account',
  JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4: 'Jupiter Aggregator v6',
  SQDS4ep65T869zMMBKyuUq6aD6EgTu8psMjkvj52pCf: 'Squads v4',
  whirLbMiicVdio4qvUfM5KAg6Ct8VwpYzGff3uctyCc: 'Orca Whirlpool',
  CAMMCzo5YL8w4VFF8KVHrK22GGUsp5VTaW7grrKgrWqK: 'Raydium CLMM',
  '675kPX9MHTjS2zt1qfr1NYHuzeLXfQM9H24wFSUt1Mp8': 'Raydium AMM v4',
  CPMMoo8L3F4NbTegBCKVNunggL7H1ZpdTHKxQB5qKP1C: 'Raydium CPMM',
  LBUZKhRxPF3XUpBCjp4YzTKgLccjZhTSDM9YuVaPwxo: 'Meteora DLMM',
  MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr: 'Memo',
};
const NOISE = new Set(['ComputeBudget111111111111111111111111111111']);
// Plumbing programs: a transaction "goes to" the first program it calls that is not one of these.
const PLUMBING = new Set(['11111111111111111111111111111111', 'ComputeBudget111111111111111111111111111111', 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA', 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb', 'ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL', 'MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr']);

/** Check a signature without trusting the regex alone: it must decode to exactly 64 bytes. */
export function validSignature(s) {
  if (!sol.SIGNATURE.test(s)) return false;
  const B58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
  let n = 0n;
  for (const c of s) n = n * 58n + BigInt(B58.indexOf(c));
  let len = 0;
  while (n > 0n) { n >>= 8n; len++; }
  for (const c of s) { if (c === '1') len++; else break; }
  return len === 64;
}

const keyOf = (k) => (typeof k === 'string' ? k : k?.pubkey);

/** Every parsed instruction, top level and inner, in execution order. */
function allInstructions(tx) {
  const top = tx.transaction?.message?.instructions || [];
  const inner = (tx.meta?.innerInstructions || []).flatMap((x) => x.instructions || []);
  return [...top, ...inner];
}

/** Net token balance change per (owner, mint), decimals applied, from the pre and post balances the node recorded. */
export function tokenChanges(meta) {
  const key = (b) => `${b.owner}|${b.mint}`;
  const amt = (b) => Number(b.uiTokenAmount?.uiAmountString ?? b.uiTokenAmount?.uiAmount ?? 0);
  const m = new Map();
  for (const b of meta?.preTokenBalances || []) { const k = key(b); const x = m.get(k) || { owner: b.owner, mint: b.mint, pre: 0, post: 0 }; x.pre += amt(b); m.set(k, x); }
  for (const b of meta?.postTokenBalances || []) { const k = key(b); const x = m.get(k) || { owner: b.owner, mint: b.mint, pre: 0, post: 0 }; x.post += amt(b); m.set(k, x); }
  return [...m.values()].map((x) => ({ owner: x.owner, mint: x.mint, change: x.post - x.pre })).filter((x) => Math.abs(x.change) > 0).sort((a, b) => Math.abs(b.change) - Math.abs(a.change));
}

/** Decode a looked-up transaction into the intent's fields plus the detail a treasury needs to confirm a sale. */
export function describe(signature, tx, status) {
  const keys = (tx.transaction?.message?.accountKeys || []).map(keyOf);
  const feePayer = keys[0] || null;
  const failed = tx.meta?.err != null;
  const top = (tx.transaction?.message?.instructions || []).map((i) => i.programId || keys[i.programIdIndex]).filter(Boolean);
  const programs = [...new Set(top)].filter((p) => !NOISE.has(p));
  const changes = failed ? [] : tokenChanges(tx.meta);
  // "to": the main program called; for a plain SOL or token transfer, the recipient.
  let to = programs.find((p) => !PLUMBING.has(p)) ?? null;
  if (!to) {
    const transfer = allInstructions(tx).find((ix) => ix.program === 'system' && ix.parsed?.type === 'transfer');
    to = transfer?.parsed?.info?.destination ?? changes.find((c) => c.change > 0 && c.owner !== feePayer)?.owner ?? programs[0] ?? null;
  }
  // SOL that left the fee payer beyond the fee: transfers out and rent for new accounts. Nothing moves in a failed one.
  const fee = Number(tx.meta?.fee ?? 0) / 1e9;
  const pre = tx.meta?.preBalances?.[0];
  const post = tx.meta?.postBalances?.[0];
  const lamportsMoved = !failed && pre != null && post != null ? BigInt(Math.max(0, pre - post - Number(tx.meta?.fee ?? 0))) : 0n;
  const commitment = status?.confirmationStatus || 'confirmed';
  return {
    tx_hash: signature, chain: 'solana', status: failed ? 'reverted' : 'confirmed', block_number: tx.slot, slot: tx.slot,
    block_time: tx.blockTime ? new Date(tx.blockTime * 1000).toISOString() : null, commitment,
    from: feePayer, to, to_label: LABELS[to] || null, value_sol: Number(lamportsMoved) / 1e9, fee_sol: fee,
    error: failed ? JSON.stringify(tx.meta.err).slice(0, 200) : null,
    programs: programs.map((p) => ({ id: p, label: LABELS[p] || null })),
    token_changes: changes.slice(0, 20),
    // Native SOL changes per account, fee included for the fee payer. A vault that sells SOL shows up here.
    sol_changes: failed ? [] : (tx.meta?.preBalances || []).map((pre, k) => ({ account: keys[k], change: ((tx.meta.postBalances?.[k] ?? pre) - pre) / 1e9 })).filter((c) => c.account && c.change !== 0).sort((a, b) => Math.abs(b.change) - Math.abs(a.change)).slice(0, 12),
    signers: (tx.transaction?.message?.accountKeys || []).filter((k) => k?.signer).map(keyOf).slice(0, 8),
    version: tx.version ?? 'legacy',
  };
}

export async function answer(q, deps = { sol }) {
  const sig = String(q.tx_hash ?? q.signature ?? q.tx ?? '').trim();
  if (/^0x[0-9a-fA-F]{64}$/.test(sig)) throw fail('unsupported_chain', 'That is an EVM transaction hash. This miner answers for Solana signatures only.', { supported_chains: ['solana'] });
  if (!validSignature(sig)) throw fail('bad_input', 'Send a Solana transaction signature: base58, 64 bytes (about 88 characters).');
  requireSolana(q.chain);
  const asOf = new Date().toISOString();
  const [tx, status] = await Promise.all([deps.sol.transaction(sig), deps.sol.signatureStatus(sig).catch(() => null)]);
  if (tx) {
    const d = describe(sig, tx, status);
    const moved = d.token_changes.slice(0, 2).map((c) => `${c.change > 0 ? '+' : ''}${units(round(c.change, 6))} of ${c.mint.slice(0, 4)}… for ${c.owner.slice(0, 4)}…`).join(', ');
    return {
      ...d, as_of: asOf, confidence: d.commitment === 'finalized' ? 0.99 : 0.95, source: 'Solana RPC getTransaction and getSignatureStatuses', explorer: solscan('tx', sig),
      summary: `${d.status === 'reverted' ? 'Failed' : 'Confirmed'} at slot ${d.slot}${d.block_time ? ` (${d.block_time})` : ''}, paid by ${String(d.from).slice(0, 6)}…, fee ${d.fee_sol} SOL.${moved ? ` Token changes: ${moved}.` : ''}`,
    };
  }
  if (status) {
    const pending = status.confirmationStatus === 'processed';
    return {
      tx_hash: sig, chain: 'solana', status: status.err ? 'reverted' : pending ? 'pending' : 'confirmed', block_number: status.slot ?? null, slot: status.slot ?? null,
      commitment: status.confirmationStatus ?? null, from: null, to: null, value_sol: null, fee_sol: null, error: status.err ? JSON.stringify(status.err).slice(0, 200) : null,
      token_changes: [], as_of: asOf, confidence: 0.8, source: 'Solana RPC getSignatureStatuses (transaction detail not served by this node)', explorer: solscan('tx', sig),
      summary: `The signature is ${pending ? 'processed but not yet confirmed' : status.confirmationStatus} at slot ${status.slot}. Detail is not available from this node.`,
    };
  }
  return {
    tx_hash: sig, chain: 'solana', status: 'not_found', block_number: null, slot: null, from: null, to: null, value_sol: null, fee_sol: null, error: null, token_changes: [],
    as_of: asOf, confidence: 0.9, source: 'Solana RPC getTransaction and getSignatureStatuses with history search', explorer: solscan('tx', sig),
    summary: 'The cluster has no record of this signature. It was never sent, was dropped before landing, or is mistyped.',
  };
}
