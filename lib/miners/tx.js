// ONCHAIN_TX_LOOKUP_GENERAL for Solana: status, slot, fee payer, SOL moved and token balance changes of one signature.
// "not_found" is only returned when the cluster has no record of the signature at all. A failed transaction is "reverted".
import * as sol from '../solana.js';
import * as evm from '../evm.js';
import { TOKENS } from '../evm-tokens.js';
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
    from: feePayer, to, to_label: LABELS[to] || null, value_sol: Number(lamportsMoved) / 1e9, value_native: Number(lamportsMoved) / 1e9, native_symbol: 'SOL', fee_sol: fee,
    error: failed ? JSON.stringify(tx.meta.err).slice(0, 200) : null,
    programs: programs.map((p) => ({ id: p, label: LABELS[p] || null })),
    token_changes: changes.slice(0, 20),
    // Native SOL changes per account, fee included for the fee payer. A vault that sells SOL shows up here.
    sol_changes: failed ? [] : (tx.meta?.preBalances || []).map((pre, k) => ({ account: keys[k], change: ((tx.meta.postBalances?.[k] ?? pre) - pre) / 1e9 })).filter((c) => c.account && c.change !== 0).sort((a, b) => Math.abs(b.change) - Math.abs(a.change)).slice(0, 12),
    signers: (tx.transaction?.message?.accountKeys || []).filter((k) => k?.signer).map(keyOf).slice(0, 8),
    version: tx.version ?? 'legacy',
  };
}

const ERC20_TRANSFER = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';
// Searched in this order when the caller names no chain.
const SEARCH = ['ethereum', 'base', 'arbitrum', 'optimism', 'polygon', 'bsc', 'avalanche'];

/** Decode an EVM transaction and its receipt into the intent's fields plus the token transfers a treasury checks. */
export function describeEvm(chain, hash, found, e = evm) {
  const { tx, receipt, head, timestamp } = found;
  const c = e.CHAINS[chain];
  const num = (h) => (h == null ? null : parseInt(h, 16));
  const blockNumber = num(receipt?.blockNumber ?? tx?.blockNumber);
  const status = receipt ? (receipt.status === '0x0' ? 'reverted' : 'confirmed') : 'pending';
  const gasUsed = receipt ? num(receipt.gasUsed) : null;
  const price = receipt?.effectiveGasPrice ? BigInt(receipt.effectiveGasPrice) : tx?.gasPrice ? BigInt(tx.gasPrice) : null;
  const l1 = receipt?.l1Fee ? BigInt(receipt.l1Fee) : 0n;
  const feeWei = gasUsed != null && price != null ? BigInt(gasUsed) * price + l1 : null;
  const names = Object.fromEntries(Object.entries(TOKENS[chain] || {}).map(([sym, [addr, dec]]) => [addr.toLowerCase(), { sym, dec }]));
  const transfers = (receipt?.logs || []).filter((l) => l.topics?.[0] === ERC20_TRANSFER && l.topics.length === 3 && /^0x[0-9a-fA-F]{1,64}$/.test(l.data || '')).slice(0, 40).map((l) => {
    const t = names[String(l.address).toLowerCase()];
    const raw = BigInt(l.data);
    return { token: l.address, symbol: t?.sym ?? null, from: `0x${l.topics[1].slice(26)}`, to: `0x${l.topics[2].slice(26)}`, raw_amount: String(raw), amount: t ? Number(e.formatUnits(raw, t.dec)) : null };
  });
  const net = new Map();
  for (const t of transfers) {
    if (t.amount == null) continue;
    for (const [owner, sign] of [[t.from, -1], [t.to, 1]]) { const k = `${owner}|${t.token}`; net.set(k, { owner, token: t.token, symbol: t.symbol, change: (net.get(k)?.change ?? 0) + sign * t.amount }); }
  }
  const changes = [...net.values()].filter((x) => x.change !== 0).sort((a, b) => Math.abs(b.change) - Math.abs(a.change)).slice(0, 20);
  const valueWei = tx?.value ? BigInt(tx.value) : 0n;
  return {
    tx_hash: hash, chain, chain_id: c.id, status, block_number: blockNumber, slot: null, block_time: timestamp ? new Date(timestamp * 1000).toISOString() : null,
    confirmations: blockNumber != null && head != null ? Math.max(0, head - blockNumber + 1) : 0,
    from: tx?.from ?? receipt?.from ?? null, to: tx?.to ?? receipt?.to ?? null, to_label: (tx?.to && names[tx.to.toLowerCase()]?.sym) || null,
    value_native: Number(e.formatUnits(valueWei, 18)), native_symbol: c.native, fee_native: feeWei == null ? null : Number(e.formatUnits(feeWei, 18)),
    gas_used: gasUsed, gas_price_gwei: price == null ? null : Number(price) / 1e9, nonce: num(tx?.nonce), method_selector: tx?.input && tx.input.length >= 10 ? tx.input.slice(0, 10) : null,
    contract_created: receipt?.contractAddress ?? null, error: status === 'reverted' ? 'execution reverted' : null,
    token_transfers: transfers, token_changes: changes,
  };
}

async function evmTx(q, hash, deps) {
  const named = String(q.chain ?? '').trim();
  const chains = named ? [deps.evm.resolveChain(named)] : SEARCH;
  const asOf = new Date().toISOString();
  const settled = await Promise.allSettled(chains.map(async (ch) => ({ ch, found: await deps.evm.transaction(ch, hash) })));
  const hit = settled.find((s) => s.status === 'fulfilled' && s.value.found)?.value;
  if (!hit) {
    if (settled.every((s) => s.status === 'rejected')) throw settled[0].reason;
    return {
      tx_hash: hash, chain: chains.length === 1 ? chains[0] : null, status: 'not_found', block_number: null, slot: null, from: null, to: null, value_native: null, fee_native: null, error: null, token_changes: [], token_transfers: [],
      as_of: asOf, confidence: settled.some((s) => s.status === 'rejected') ? 0.7 : 0.9, source: 'EVM JSON-RPC eth_getTransactionByHash and eth_getTransactionReceipt',
      summary: `${chains.length === 1 ? deps.evm.CHAINS[chains[0]].name : 'None of the seven chains Paydate reads'} has no record of this transaction. It was never sent, was dropped, sits on another chain or is mistyped.`,
    };
  }
  const d = describeEvm(hit.ch, hash, hit.found, deps.evm);
  const moved = d.token_changes.slice(0, 2).map((x) => `${x.change > 0 ? '+' : ''}${units(round(x.change, 6))} ${x.symbol || 'tokens'} for ${x.owner.slice(0, 8)}…`).join(', ');
  return {
    ...d, as_of: asOf, confidence: d.confirmations >= 12 ? 0.99 : d.status === 'pending' ? 0.8 : 0.95, source: 'EVM JSON-RPC eth_getTransactionByHash and eth_getTransactionReceipt', explorer: deps.evm.explorer(hit.ch, 'tx', hash),
    summary: `${d.status === 'reverted' ? 'Reverted' : d.status === 'pending' ? 'Pending' : 'Confirmed'} on ${deps.evm.CHAINS[hit.ch].name}${d.block_number != null ? ` in block ${d.block_number}` : ''}${d.block_time ? ` (${d.block_time})` : ''}, sent by ${String(d.from).slice(0, 8)}…${d.fee_native != null ? `, fee ${round(d.fee_native, 8)} ${d.native_symbol}` : ''}.${moved ? ` Token changes: ${moved}.` : ''}`,
  };
}

export async function answer(q, deps = { sol, evm }) {
  const sig = String(q.tx_hash ?? q.signature ?? q.tx ?? '').trim();
  if (/^0x/i.test(sig)) {
    if (!/^0x[0-9a-fA-F]{64}$/.test(sig)) throw fail('bad_input', 'An EVM transaction hash is 0x followed by 64 hex characters.');
    return evmTx(q, sig.toLowerCase(), deps);
  }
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
    summary: 'The cluster has no record of this signature. It was never sent, was dropped before landing or is mistyped.',
  };
}
