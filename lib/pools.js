// Read the reserves of a Solana DEX pool straight from chain. No indexer, no third-party API.
// Known programs are decoded at fixed offsets. Each layout was checked against a live pool on 2026-11-30 by locating the
// pool's two mints and two vault token accounts in its account data. At read time the mint of each vault must equal the
// pool's own mint field, so a wrong offset fails loudly instead of returning a wrong number.
// A program without a known layout is read when the pool holds its own funds: token accounts owned by the pool account
// and referenced in its data (BisonFi works this way). Venues that keep funds elsewhere are refused.
import { rpc as solanaRpc, TOKEN_PROGRAMS } from './solana.js';

export const PROGRAMS = {
  whirLbMiicVdio4qvUfM5KAg6Ct8VwpYzGff3uctyCc: { venue: 'Orca Whirlpool', size: 653, mintA: 101, vaultA: 133, mintB: 181, vaultB: 213 },
  CAMMCzo5YL8w4VFF8KVHrK22GGUsp5VTaW7grrKgrWqK: { venue: 'Raydium CLMM', size: 1544, mintA: 73, vaultA: 137, mintB: 105, vaultB: 169 },
  LBUZKhRxPF3XUpBCjp4YzTKgLccjZhTSDM9YuVaPwxo: { venue: 'Meteora DLMM', size: 904, mintA: 88, vaultA: 152, mintB: 120, vaultB: 184 },
  MNFSTqtC93rEfYHB6hF82sKdZpUDFWkViLByLd1k1Ms: { venue: 'Manifest', size: 256, mintA: 16, vaultA: 80, mintB: 48, vaultB: 112 },
  // Checked on 58oQChx4yWmvKdwLLZzBi4ChoCc2fqCUWBkwMihLYQo2 (SOL/USDC).
  '675kPX9MHTjS2zt1qfr1NYHuzeLXfQM9H24wFSUt1Mp8': { venue: 'Raydium AMM v4', size: 752, mintA: 400, vaultA: 336, mintB: 432, vaultB: 368 },
  // Checked on BakaWqcYAhwR2oGWBw3iHzmSiJqQ3j1uvvBm4DPxg1dU (JUP/SOL).
  CPMMoo8L3F4NbTegBCKVNunggL7H1ZpdTHKxQB5qKP1C: { venue: 'Raydium CPMM', size: 637, mintA: 168, vaultA: 72, mintB: 200, vaultB: 104 },
  // Checked on Gf7sXMoP8iRw4iiXmJ1nq4vxcRycbGXy5RL8a8LnTd3v (USDC/SOL).
  pAMMBay6oceH9fJKBRHGP5D4bD4sWpmSwMn52FMfXEA: { venue: 'PumpSwap', size: 301, mintA: 43, vaultA: 139, mintB: 75, vaultB: 171 },
  // Checked on 8Pm2kZpnxD3hoMmt4bjStX2Pw2Z9abpbHzZxMPqxPmie (SOL/USDC).
  cpamdpZCGKUy5JxQXB4dcpGPiikHawvSWAd6mEn1sGG: { venue: 'Meteora DAMM v2', size: 1112, mintA: 168, vaultA: 232, mintB: 200, vaultB: 264 },
  // Checked on EGZ7tiLeH62TPV1gL8WwbXGzEPa9zmcpVnnkPKKnrE2U (SOL/USDC).
  '9W959DqEETiGZocYWCQPaJ6sBmUzgfxXfqGeTEdp3aQP': { venue: 'Orca legacy pool', size: 324, mintA: 131, vaultA: 35, mintB: 163, vaultB: 67 },
};

/** Programs read through their own token accounts, with the name Jupiter uses for them. */
export const OWNED_VAULT_PROGRAMS = {
  BiSoNHVpsVZW2F7rx2eQ59yQwKxzU5NvBcmKshCSUypi: 'BisonFi',
};

const B58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
export function toBase58(bytes) {
  let n = 0n;
  for (const b of bytes) n = (n << 8n) | BigInt(b);
  let out = '';
  while (n > 0n) { out = B58[Number(n % 58n)] + out; n /= 58n; }
  for (const b of bytes) { if (b === 0) out = '1' + out; else break; }
  return out || '1';
}

/** Decode a base58 public key into its 32 bytes. Throws on anything that is not one. */
export function fromBase58(s) {
  let n = 0n;
  for (const c of String(s)) {
    const v = B58.indexOf(c);
    if (v < 0) throw new RangeError('not base58');
    n = n * 58n + BigInt(v);
  }
  const bytes = [];
  while (n > 0n) { bytes.unshift(Number(n & 255n)); n >>= 8n; }
  for (const c of String(s)) { if (c === '1') bytes.unshift(0); else break; }
  if (bytes.length > 32) throw new RangeError('longer than a public key');
  while (bytes.length < 32) bytes.unshift(0);
  return Buffer.from(bytes);
}

const pk = (buf, off) => toBase58(buf.subarray(off, off + 32));

const rpc = (method, params) => solanaRpc(method, params, { timeoutMs: 5000, retries: 2 });

/** Decode one pool account into its two mints and two vault addresses. Throws on anything unrecognised. */
export function decodePool(owner, data) {
  const layout = PROGRAMS[owner];
  if (!layout) throw Object.assign(new Error(`unsupported pool program ${owner}`), { code: 'unsupported_venue' });
  if (data.length < layout.vaultB + 32) throw Object.assign(new Error('pool account too short'), { code: 'bad_account' });
  return {
    venue: layout.venue,
    mintA: pk(data, layout.mintA), vaultA: pk(data, layout.vaultA),
    mintB: pk(data, layout.mintB), vaultB: pk(data, layout.vaultB),
  };
}

/**
 * For a program without a known layout: the token accounts owned by the pool account that its own data points at.
 * accounts: [{pubkey, mint, raw (BigInt), amount, decimals}]. Returns exactly two vaults of two different mints or throws.
 */
export function pickOwnedVaults(data, accounts) {
  const referenced = accounts.filter((a) => a.raw > 0n && data.includes(fromBase58(a.pubkey)));
  const byMint = new Map();
  for (const a of referenced) { const prev = byMint.get(a.mint); if (!prev || a.raw > prev.raw) byMint.set(a.mint, a); }
  if (byMint.size !== 2) throw Object.assign(new Error(byMint.size < 2 ? 'the pool does not hold its own funds' : 'the pool references more than two funded token accounts'), { code: 'unsupported_venue' });
  return [...byMint.values()];
}

/** Reserves of a pool by address. prices: Map(mint -> usd) is applied by the caller. */
export async function poolReserves(address) {
  const acc = await rpc('getAccountInfo', [address, { encoding: 'base64', commitment: 'confirmed' }]);
  if (!acc?.value) throw Object.assign(new Error('no such account'), { code: 'not_found' });
  const data = Buffer.from(acc.value.data[0], 'base64');
  const owner = acc.value.owner;
  if (!PROGRAMS[owner]) return ownedVaultReserves(address, owner, data);
  const pool = decodePool(owner, data);
  const vaults = await rpc('getMultipleAccounts', [[pool.vaultA, pool.vaultB], { encoding: 'jsonParsed', commitment: 'confirmed' }]);
  const side = (v, mint, vault) => {
    const info = v?.data?.parsed?.info;
    if (!info) throw Object.assign(new Error('vault is not a token account'), { code: 'bad_account' });
    if (info.mint !== mint) throw Object.assign(new Error('vault mint does not match the pool mint, layout mismatch'), { code: 'bad_account' });
    return { mint, vault, amount: Number(info.tokenAmount.uiAmountString ?? info.tokenAmount.uiAmount), decimals: info.tokenAmount.decimals };
  };
  return {
    address, venue: pool.venue, program: owner, slot: vaults.context?.slot ?? null, method: 'layout',
    a: side(vaults.value[0], pool.mintA, pool.vaultA),
    b: side(vaults.value[1], pool.mintB, pool.vaultB),
  };
}

async function ownedVaultReserves(address, owner, data) {
  if (owner === '11111111111111111111111111111111' || TOKEN_PROGRAMS.includes(owner)) throw Object.assign(new Error('that account is a wallet or a token account, not a pool'), { code: 'unsupported_venue' });
  const accounts = [];
  let slot = null;
  for (const programId of TOKEN_PROGRAMS) {
    const r = await rpc('getTokenAccountsByOwner', [address, { programId }, { encoding: 'jsonParsed', commitment: 'confirmed' }]);
    slot = r.context?.slot ?? slot;
    for (const a of r.value || []) {
      const info = a.account?.data?.parsed?.info;
      const ta = info?.tokenAmount;
      if (!info?.mint || !ta) continue;
      accounts.push({ pubkey: a.pubkey, mint: info.mint, raw: BigInt(ta.amount), amount: Number(ta.uiAmountString ?? ta.uiAmount), decimals: ta.decimals });
    }
  }
  const [x, y] = pickOwnedVaults(data, accounts);
  const venue = OWNED_VAULT_PROGRAMS[owner] || `program ${owner.slice(0, 4)}…${owner.slice(-4)}`;
  return {
    address, venue, program: owner, slot, method: 'owned-vaults',
    a: { mint: x.mint, vault: x.pubkey, amount: x.amount, decimals: x.decimals },
    b: { mint: y.mint, vault: y.pubkey, amount: y.amount, decimals: y.decimals },
  };
}
