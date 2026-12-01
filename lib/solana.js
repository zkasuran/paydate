import { getJson, HttpError } from './http.js';

const TOKEN = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
const TOKEN_2022 = 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb';
export const TOKEN_PROGRAMS = [TOKEN, TOKEN_2022];
export const WSOL = 'So11111111111111111111111111111111111111112';
export const ADDRESS = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
/** A transaction signature: 64 bytes in base58, 64 to 88 characters in practice. */
export const SIGNATURE = /^[1-9A-HJ-NP-Za-km-z]{64,90}$/;

/** SOLANA_RPC_URL first, then the fallbacks (comma-separated SOLANA_RPC_FALLBACK, a second public node by default). */
export function endpoints() {
  const primary = process.env.SOLANA_RPC_URL || 'https://api.mainnet-beta.solana.com';
  const extra = String(process.env.SOLANA_RPC_FALLBACK ?? 'https://solana-rpc.publicnode.com').split(',').map((s) => s.trim()).filter(Boolean);
  return [...new Set([primary, ...extra])];
}

const LIMIT = /allowance|rate limit|too many|exceeded|capacity/i;

/**
 * One JSON-RPC call. A node that is down, slow or out of allowance is skipped for the next one. A real RPC error
 * (bad params, no such mint) is not retried elsewhere and keeps its numeric code, so callers can tell it from an outage.
 */
export async function rpc(method, params, { timeoutMs = 15000, retries = 2, maxBytes = 12_000_000 } = {}) {
  let last;
  for (const url of endpoints()) {
    let res;
    try { res = await getJson(url, { method: 'POST', body: { jsonrpc: '2.0', id: 1, method, params }, timeoutMs, retries, maxBytes }); }
    catch (e) {
      if (e.code === 'too_large') throw e;
      // 401 and 403: this node wants a key for the method (publicnode does for the owner index). Another node may not.
      if (e instanceof HttpError && e.status < 500 && ![401, 403, 408, 413, 429].includes(e.status)) throw e;
      // Report the first outage, usually the primary's rate limit, rather than a later node's refusal.
      last = last && !(last instanceof HttpError && [401, 403].includes(last.status)) ? last : e;
      continue;
    }
    if (res.error) {
      const err = Object.assign(new Error(`rpc ${method}: ${res.error.message}`), { rpcCode: res.error.code, code: 'rpc_error' });
      if (LIMIT.test(res.error.message || '')) { last = err; continue; }
      throw err;
    }
    return res.result;
  }
  throw last;
}

export async function solBalance(address) {
  const r = await rpc('getBalance', [address, { commitment: 'confirmed' }]);
  return r.value / 1e9;
}

export async function tokenHoldings(address) {
  const out = new Map();
  for (const programId of TOKEN_PROGRAMS) {
    const r = await rpc('getTokenAccountsByOwner', [address, { programId }, { encoding: 'jsonParsed', commitment: 'confirmed' }]);
    for (const acc of r.value) {
      const info = acc.account?.data?.parsed?.info;
      const ta = info?.tokenAmount;
      if (!info?.mint || !ta || !(Number(ta.amount) > 0)) continue;
      const prev = out.get(info.mint);
      const ui = Number(ta.uiAmountString ?? ta.uiAmount ?? 0);
      out.set(info.mint, { mint: info.mint, decimals: ta.decimals, ui: (prev?.ui || 0) + ui });
    }
  }
  return out;
}

export async function epochInfo() {
  const e = await rpc('getEpochInfo', []);
  const slotsLeft = Math.max(0, e.slotsInEpoch - e.slotIndex);
  return { epoch: e.epoch, hoursToBoundary: (slotsLeft * 0.4) / 3600 };
}

/** Raw integer amount with decimals applied, as a Number. Exact for any realistic balance (< 2^53 whole units). */
export const uiFromRaw = (raw, decimals) => Number(BigInt(raw)) / 10 ** decimals;

/** Native SOL held by an address at one slot. */
export async function nativeBalance(address) {
  const r = await rpc('getBalance', [address, { commitment: 'confirmed' }]);
  return { lamports: BigInt(r.value), sol: r.value / 1e9, slot: r.context?.slot ?? null };
}

/**
 * Balance of one mint across every token account the owner holds for it (associated or not, either token program).
 * Throws {code:'not_found'} when the mint does not exist.
 */
export async function tokenBalance(owner, mint, opts = {}) {
  let r;
  try { r = await rpc('getTokenAccountsByOwner', [owner, { mint }, { encoding: 'jsonParsed', commitment: 'confirmed' }], opts); }
  catch (e) {
    if (e.rpcCode === -32602) throw Object.assign(new Error('no such mint on Solana'), { code: 'not_found' });
    throw e;
  }
  let raw = 0n;
  let decimals = null;
  let program = null;
  const accounts = [];
  for (const acc of r.value || []) {
    const info = acc.account?.data?.parsed?.info;
    const ta = info?.tokenAmount;
    if (!info || info.mint !== mint || !ta) continue;
    raw += BigInt(ta.amount);
    decimals = ta.decimals;
    program = acc.account.owner;
    accounts.push({ address: acc.pubkey, amount: Number(ta.uiAmountString ?? ta.uiAmount ?? 0), raw: String(ta.amount), state: info.state || 'initialized' });
  }
  return { raw, decimals, ui: decimals == null ? 0 : uiFromRaw(raw, decimals), accounts, program, slot: r.context?.slot ?? null };
}

/** Total supply of a mint, decimals applied. Throws {code:'not_found'} for an account that is not a mint. */
export async function tokenSupply(mint) {
  let r;
  try { r = await rpc('getTokenSupply', [mint, { commitment: 'confirmed' }]); }
  catch (e) {
    if (e.rpcCode === -32602) throw Object.assign(new Error('that address is not a token mint'), { code: 'not_found' });
    throw e;
  }
  return { raw: BigInt(r.value.amount), decimals: r.value.decimals, ui: Number(r.value.uiAmountString), slot: r.context?.slot ?? null };
}

/** Parsed accounts for up to 100 addresses at once. Missing accounts come back as null. */
export async function parsedAccounts(addresses) {
  const out = [];
  for (let i = 0; i < addresses.length; i += 100) {
    const r = await rpc('getMultipleAccounts', [addresses.slice(i, i + 100), { encoding: 'jsonParsed', commitment: 'confirmed' }]);
    out.push(...r.value);
  }
  return out;
}

/** Mint details (decimals, supply, authorities, program) for many mints in one call. */
export async function mintInfo(mints) {
  const accs = await parsedAccounts(mints);
  const out = new Map();
  accs.forEach((a, i) => {
    const info = a?.data?.parsed?.type === 'mint' ? a.data.parsed.info : null;
    if (!info) return;
    out.set(mints[i], { decimals: info.decimals, supplyRaw: BigInt(info.supply), mintAuthority: info.mintAuthority ?? null, freezeAuthority: info.freezeAuthority ?? null, program: a.owner });
  });
  return out;
}

/** A confirmed transaction with parsed instructions and balance changes, or null when the node has no record of it. */
export async function transaction(signature) {
  // Version 1 transactions are live on mainnet; a lower ceiling makes the node refuse them.
  return rpc('getTransaction', [signature, { encoding: 'jsonParsed', maxSupportedTransactionVersion: 1, commitment: 'confirmed' }], { retries: 2 });
}

/** Status of a signature, searching history. null when no node has seen it. */
export async function signatureStatus(signature) {
  const r = await rpc('getSignatureStatuses', [[signature], { searchTransactionHistory: true }], { retries: 2 });
  return r.value?.[0] ?? null;
}

export async function largestTokenAccounts(mint) {
  const r = await rpc('getTokenLargestAccounts', [mint, { commitment: 'confirmed' }]);
  return r.value || [];
}

export async function signaturesFor(address, limit = 25) {
  return rpc('getSignaturesForAddress', [address, { limit, commitment: 'confirmed' }]);
}

export async function currentSlot() {
  return rpc('getSlot', [{ commitment: 'confirmed' }]);
}

export async function latestBlockhash() {
  const r = await rpc('getLatestBlockhash', [{ commitment: 'confirmed' }]);
  return { blockhash: r.value.blockhash, lastValidBlockHeight: r.value.lastValidBlockHeight, slot: r.context?.slot ?? null };
}

/**
 * Run a transaction against current chain state without signatures. Nothing is sent. The node swaps in a fresh
 * blockhash, so a draft can be checked minutes after it was built. Returns {ok, error, logs, unitsConsumed, slot}.
 */
export async function simulate(base64Tx) {
  const r = await rpc('simulateTransaction', [base64Tx, { encoding: 'base64', sigVerify: false, replaceRecentBlockhash: true, commitment: 'confirmed' }], { retries: 1 });
  const v = r.value || {};
  return { ok: v.err == null, error: v.err == null ? null : JSON.stringify(v.err).slice(0, 300), logs: (v.logs || []).slice(-12), unitsConsumed: v.unitsConsumed ?? null, slot: r.context?.slot ?? null };
}
