// Build unsigned Solana transactions by hand: program-derived addresses, associated token accounts and legacy messages.
// Paydate never signs. A message built here is imported into Squads and approved by the multisig's members.
// Checked against @solana/web3.js (addresses and message layout) and against mainnet with simulateTransaction.
import { createHash } from 'node:crypto';
import { toBase58, fromBase58 } from './pools.js';

export const PROGRAM = {
  SYSTEM: '11111111111111111111111111111111',
  TOKEN: 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA',
  TOKEN_2022: 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb',
  ATA: 'ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL',
  MEMO: 'MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr',
};
/** Largest serialized transaction a Solana node accepts, signatures included. */
export const TX_LIMIT = 1232;
/** Rent-exempt minimum of a 165-byte token account, in lamports. */
export const TOKEN_ACCOUNT_RENT = 2_039_280n;

// ed25519 is a curve over GF(2^255 - 19). A program-derived address is a hash that is NOT a point on it.
const P = (1n << 255n) - 19n;
const mod = (a) => ((a % P) + P) % P;
function pow(b, e) {
  let r = 1n;
  b = mod(b);
  while (e > 0n) { if (e & 1n) r = (r * b) % P; b = (b * b) % P; e >>= 1n; }
  return r;
}
const D = mod(-121665n * pow(121666n, P - 2n));

/**
 * True when 32 bytes decode to a point on ed25519, as curve25519-dalek decides it: y is the low 255 bits, and the point
 * exists when (y² - 1) / (d·y² + 1) is a square (zero included). d·y² + 1 is never zero because -1/d is not a square.
 */
export function isOnCurve(bytes) {
  if (!bytes || bytes.length !== 32) return false;
  let y = 0n;
  for (let i = 31; i >= 0; i--) y = (y << 8n) | BigInt(bytes[i]);
  y = mod(y & ((1n << 255n) - 1n));
  const y2 = (y * y) % P;
  const u = mod(y2 - 1n);
  const v = mod(D * y2 + 1n);
  const w = (u * pow(v, P - 2n)) % P;
  return w === 0n || pow(w, (P - 1n) / 2n) === 1n;
}

/** One candidate address: sha256(seeds ‖ program ‖ "ProgramDerivedAddress"), or null when it lands on the curve. */
export function createProgramAddress(seeds, programId) {
  const h = createHash('sha256');
  for (const s of seeds) {
    if (s.length > 32) throw new RangeError('a seed is longer than 32 bytes');
    h.update(s);
  }
  h.update(fromBase58(programId));
  h.update('ProgramDerivedAddress');
  const out = h.digest();
  return isOnCurve(out) ? null : out;
}

/** The canonical program-derived address: the first bump from 255 down whose hash is off the curve. Returns [address, bump]. */
export function findProgramAddress(seeds, programId) {
  for (let bump = 255; bump >= 0; bump--) {
    const a = createProgramAddress([...seeds, Uint8Array.of(bump)], programId);
    if (a) return [toBase58(a), bump];
  }
  throw new Error('no viable bump seed');
}

/** The associated token account of `owner` for `mint`. Works for any owner, a multisig vault included. */
export const associatedTokenAddress = (owner, mint, tokenProgram = PROGRAM.TOKEN) =>
  findProgramAddress([fromBase58(owner), fromBase58(tokenProgram), fromBase58(mint)], PROGRAM.ATA)[0];

const meta = (pubkey, isSigner, isWritable) => ({ pubkey, isSigner, isWritable });

/** Create `owner`'s associated token account if it does not exist yet; a no-op when it does. `payer` pays the rent. */
export function createAtaIdempotent({ payer, ata, owner, mint, tokenProgram = PROGRAM.TOKEN }) {
  return {
    programId: PROGRAM.ATA,
    keys: [meta(payer, true, true), meta(ata, false, true), meta(owner, false, false), meta(mint, false, false), meta(PROGRAM.SYSTEM, false, false), meta(tokenProgram, false, false)],
    data: Uint8Array.of(1),
  };
}

/** SPL TransferChecked: the mint and decimals are part of the instruction, so a wrong mint or decimals fails on chain. */
export function transferChecked({ source, mint, destination, authority, amount, decimals, tokenProgram = PROGRAM.TOKEN }) {
  const data = new Uint8Array(10);
  data[0] = 12;
  new DataView(data.buffer).setBigUint64(1, BigInt(amount), true);
  data[9] = decimals;
  return { programId: tokenProgram, keys: [meta(source, false, true), meta(mint, false, false), meta(destination, false, true), meta(authority, true, false)], data };
}

/** A memo with no signers. It shows in explorers next to the transfers. */
export const memoInstruction = (text) => ({ programId: PROGRAM.MEMO, keys: [], data: new TextEncoder().encode(String(text)) });

/** Solana's compact-u16 length prefix. */
export function shortVec(n) {
  const out = [];
  let v = n;
  for (;;) {
    const b = v & 0x7f;
    v >>= 7;
    if (v === 0) { out.push(b); return out; }
    out.push(b | 0x80);
  }
}

/**
 * Compile a legacy message. Accounts are ordered as the runtime requires: the fee payer first, then writable signers,
 * read-only signers, writable non-signers and read-only non-signers, each group in first-seen order.
 * Returns {message (bytes), accountKeys, header}.
 */
export function compileMessage({ payer, instructions, recentBlockhash }) {
  const metas = new Map();
  const touch = (k, signer, writable) => {
    const m = metas.get(k) || { signer: false, writable: false, order: metas.size };
    m.signer ||= signer;
    m.writable ||= writable;
    metas.set(k, m);
  };
  touch(payer, true, true);
  for (const ix of instructions) {
    for (const k of ix.keys) touch(k.pubkey, k.isSigner, k.isWritable);
    touch(ix.programId, false, false);
  }
  const group = (m) => (m.signer ? (m.writable ? 0 : 1) : (m.writable ? 2 : 3));
  const all = [...metas.entries()].map(([k, m]) => ({ k, ...m }))
    .sort((a, b) => (a.k === payer ? -1 : b.k === payer ? 1 : group(a) - group(b) || a.order - b.order));
  if (all.length > 256) throw new RangeError('too many accounts for one message');
  const index = new Map(all.map((m, i) => [m.k, i]));
  const header = [all.filter((m) => m.signer).length, all.filter((m) => m.signer && !m.writable).length, all.filter((m) => !m.signer && !m.writable).length];
  const bytes = [...header, ...shortVec(all.length)];
  for (const m of all) bytes.push(...fromBase58(m.k));
  bytes.push(...fromBase58(recentBlockhash));
  bytes.push(...shortVec(instructions.length));
  for (const ix of instructions) {
    bytes.push(index.get(ix.programId), ...shortVec(ix.keys.length), ...ix.keys.map((k) => index.get(k.pubkey)), ...shortVec(ix.data.length), ...ix.data);
  }
  return { message: Uint8Array.from(bytes), accountKeys: all.map((m) => m.k), header };
}

/** A transaction with empty signature slots, the form wallets and Squads import. */
export function wrapTransaction(message, numSignatures) {
  return Uint8Array.from([...shortVec(numSignatures), ...new Uint8Array(64 * numSignatures), ...message]);
}

/** Serialized size of a transaction for this message, signatures included. */
export const transactionSize = (message, numSignatures) => shortVec(numSignatures).length + 64 * numSignatures + message.length;
