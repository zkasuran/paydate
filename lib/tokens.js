// Turn what a caller typed into one Solana token. A mint passes through. A symbol or name is matched exactly against
// Jupiter's token list: verified tokens first, then the most liquid. Nothing fuzzy, so "JUP" never becomes "JUPSOL".
import * as jup from './jupiter.js';
import { ADDRESS, WSOL } from './solana.js';

const memo = new Map();
const TTL = 10 * 60_000;

/** Majors whose Solana form has a different symbol. They are priced through the bridged token, and the answer says so. */
export const ALIASES = {
  BTC: { mint: '3NZ9JMVBmGAqocybic2c7LQCJScmgsAZ6vQqTDzcqmJh', via: 'Wrapped BTC (Portal)' },
  XRP: { mint: '6UpQcMAb5xMzxc7ZfPaVMgx3KqsvKZdT5U718BzD5We2', via: 'Wrapped XRP' },
};

/**
 * Coins that live on another chain. On Solana they exist only as bridged copies, so the supply or market cap of the copy
 * would be a wrong answer to a question about the coin. Supply and market questions about them by symbol are refused.
 */
export const NON_NATIVE = new Set(['BTC', 'ETH', 'BNB', 'XRP', 'ADA', 'DOGE', 'TRX', 'AVAX', 'DOT', 'MATIC', 'POL', 'LTC', 'LINK', 'TON', 'SUI', 'APT', 'NEAR', 'ATOM', 'XLM', 'BCH', 'HBAR', 'ETC', 'FIL', 'ARB', 'OP']);

/** Pull the token out of free text: "$JUP", "JUP on Solana", "Jupiter (JUP)", "the BONK token", or a mint address. */
export function tokenQuery(input) {
  const raw = String(input ?? '').normalize('NFKC').trim();
  if (!raw || raw.length > 120) throw Object.assign(new Error('Send a token mint address or a symbol such as JUP.'), { code: 'bad_input' });
  if (/0x[0-9a-fA-F]{40}/.test(raw)) throw Object.assign(new Error('That is an EVM contract address. This service answers for Solana tokens only.'), { code: 'unsupported_chain' });
  const addr = raw.match(/[1-9A-HJ-NP-Za-km-z]{32,44}/)?.[0];
  if (addr && ADDRESS.test(addr)) return { kind: 'mint', value: addr };
  if (/\b(on|in)\s+(ethereum|base|arbitrum|optimism|polygon|bsc|bnb chain|avalanche|tron|bitcoin)\b/i.test(raw)) {
    throw Object.assign(new Error('This service answers for Solana tokens only.'), { code: 'unsupported_chain' });
  }
  let t = raw;
  const paren = t.match(/\(\s*\$?([A-Za-z0-9._-]{1,16})\s*\)/);
  if (paren) t = paren[1];
  t = t.replace(/\b(on|in|at)\s+(the\s+)?solana(\s+(mainnet|chain|network))?\b/gi, ' ')
    .replace(/\b(token|coin|spl|mint|the|of|price|supply|balance)\b/gi, ' ')
    .replace(/\s+/g, ' ').trim().replace(/^\$/, '');
  if (/^solana$/i.test(t)) t = 'SOL';
  if (!t || t.length > 40) throw Object.assign(new Error('Send a token mint address or a symbol such as JUP.'), { code: 'bad_input' });
  return { kind: 'symbol', value: t };
}

const rank = (a, b) => (Number(b.isVerified === true) - Number(a.isVerified === true)) || ((b.liquidity ?? 0) - (a.liquidity ?? 0));

/**
 * Resolve to one token profile (see jupiter.profile). For a mint Jupiter does not list, returns {mint, listed:false}.
 * opts.requireVerified refuses a symbol whose only matches are unverified, which is how scam copies are kept out.
 * Throws {code:'unknown_token'} when no token has that symbol or name.
 */
export async function resolveToken(input, { requireVerified = false, allowAlias = false, nativeOnly = false, deps = { tokenSearch: jup.tokenSearch, now: Date.now } } = {}) {
  const q = tokenQuery(input);
  if (nativeOnly && q.kind === 'symbol' && NON_NATIVE.has(q.value.toUpperCase())) {
    throw Object.assign(new Error(`${q.value.toUpperCase()} is not native to Solana. Its Solana tokens are bridged copies, so their figures would not answer a question about ${q.value.toUpperCase()} itself. Send a mint address to ask about a bridged copy.`), { code: 'unsupported_chain' });
  }
  const key = `${q.kind}:${q.value.toLowerCase()}:${requireVerified}:${allowAlias}`;
  const hit = memo.get(key);
  if (hit && deps.now() - hit.at < TTL) return hit.value;
  let value;
  if (q.kind === 'mint') {
    // A mint needs no lookup to be answered from chain, so a busy token list only costs the extra fields.
    const list = await deps.tokenSearch(q.value).catch(() => null);
    const t = list?.find((x) => x.id === q.value);
    value = t ? { ...jup.profile(t), listed: true, matchedBy: 'mint' } : { mint: q.value, symbol: null, name: null, decimals: null, listed: false, matchedBy: 'mint', degraded: list == null };
    if (list == null) return value;
  } else {
    const upper = q.value.toUpperCase();
    const list = await deps.tokenSearch(upper === 'SOL' ? WSOL : q.value);
    const lower = q.value.toLowerCase();
    const bySymbol = list.filter((x) => String(x.symbol).toLowerCase() === lower);
    const byName = bySymbol.length ? [] : list.filter((x) => String(x.name).toLowerCase() === lower);
    let pool = upper === 'SOL' ? list.filter((x) => x.id === WSOL) : bySymbol.length ? bySymbol : byName;
    if (requireVerified || ALIASES[upper]) pool = pool.filter((x) => x.isVerified === true);
    let pick = pool.sort(rank)[0];
    let via = null;
    if (!pick && allowAlias && ALIASES[upper]) {
      const alias = (await deps.tokenSearch(ALIASES[upper].mint)).find((x) => x.id === ALIASES[upper].mint);
      if (alias) { pick = alias; via = ALIASES[upper].via; }
    }
    if (!pick) {
      const unverified = !requireVerified ? 0 : bySymbol.length + byName.length;
      throw Object.assign(new Error(unverified ? `No verified Solana token has the symbol ${q.value}. Send its mint address instead.` : `No Solana token has the symbol or name ${q.value}.`), { code: 'unknown_token' });
    }
    const rivals = bySymbol.filter((x) => x.id !== pick.id).length;
    value = { ...jup.profile(pick), listed: true, matchedBy: via ? 'alias' : bySymbol.length ? 'symbol' : 'name', sameSymbol: rivals, via };
  }
  memo.set(key, { at: deps.now(), value });
  if (memo.size > 500) memo.clear();
  return value;
}

export const _clearTokenMemo = () => memo.clear();
