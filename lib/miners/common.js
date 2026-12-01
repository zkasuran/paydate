// Shared pieces for the Solana miners: typed failures, chain checks and rounding.

/** A failure the HTTP layer turns into a status code and a plain message. */
export const fail = (code, message, extra = {}) => Object.assign(new Error(message), { code, ...extra });

const SOLANA = new Set(['', 'solana', 'sol', 'solana-mainnet', 'solana mainnet', 'mainnet-beta', 'solana-mainnet-beta', 'mainnet']);

/** Accept Solana in the ways callers write it. Anything else is refused with the chains this miner covers. */
export function requireSolana(chain) {
  const c = String(chain ?? '').trim().toLowerCase();
  if (SOLANA.has(c)) return 'solana';
  throw fail('unsupported_chain', `This miner answers for Solana only, not ${String(chain).slice(0, 40)}.`, { supported_chains: ['solana'] });
}

/** True for inputs that clearly belong to an EVM chain (0x addresses and hashes, ENS names). */
export const looksEvm = (s) => /^0x[0-9a-fA-F]{40}([0-9a-fA-F]{24})?$/.test(String(s).trim()) || /\.eth$/i.test(String(s).trim());

export const round = (x, d = 2) => (x == null || !Number.isFinite(x) ? null : Math.round(x * 10 ** d) / 10 ** d);

/** Compact dollars for a summary sentence. */
export function usd(x) {
  if (x == null || !Number.isFinite(x)) return 'n/a';
  if (Math.abs(x) >= 1e9) return `$${(x / 1e9).toFixed(2)}B`;
  if (Math.abs(x) >= 1e6) return `$${(x / 1e6).toFixed(2)}M`;
  if (Math.abs(x) >= 1e3) return `$${Math.round(x).toLocaleString('en-US')}`;
  if (Math.abs(x) >= 1) return `$${x.toFixed(2)}`;
  return `$${x.toPrecision(4)}`;
}

/** Whole-unit number for a summary sentence, without float noise. */
export const units = (x) => (x == null ? 'n/a' : Number(x).toLocaleString('en-US', { maximumFractionDigits: Math.abs(x) >= 1000 ? 2 : 6 }));

/** Relative spread between two positive numbers, in basis points. */
export const spreadBps = (a, b) => (a > 0 && b > 0 ? Math.round((Math.abs(a - b) / Math.min(a, b)) * 10000) : null);

export const solscan = (kind, id) => `https://solscan.io/${kind}/${id}`;
