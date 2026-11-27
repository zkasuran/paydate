// Read the reserves of a Solana DEX pool straight from chain. No indexer, no third-party API.
// Supports the three concentrated-liquidity programs Jupiter routes most size through.
// Account layouts are checked against live pools by test/pools.live.mjs (mint of each vault must equal the pool's own mint field).
import { getJson } from './http.js';

const RPC = () => process.env.SOLANA_RPC_URL || 'https://api.mainnet-beta.solana.com';

export const PROGRAMS = {
  whirLbMiicVdio4qvUfM5KAg6Ct8VwpYzGff3uctyCc: { venue: 'Orca Whirlpool', size: 653, mintA: 101, vaultA: 133, mintB: 181, vaultB: 213 },
  CAMMCzo5YL8w4VFF8KVHrK22GGUsp5VTaW7grrKgrWqK: { venue: 'Raydium CLMM', size: 1544, mintA: 73, vaultA: 137, mintB: 105, vaultB: 169 },
  LBUZKhRxPF3XUpBCjp4YzTKgLccjZhTSDM9YuVaPwxo: { venue: 'Meteora DLMM', size: 904, mintA: 88, vaultA: 152, mintB: 120, vaultB: 184 },
  MNFSTqtC93rEfYHB6hF82sKdZpUDFWkViLByLd1k1Ms: { venue: 'Manifest', size: 256, mintA: 16, vaultA: 80, mintB: 48, vaultB: 112 },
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
const pk = (buf, off) => toBase58(buf.subarray(off, off + 32));

async function rpc(method, params) {
  const r = await getJson(RPC(), { method: 'POST', body: { jsonrpc: '2.0', id: 1, method, params }, timeoutMs: 5000, retries: 3 });
  if (r.error) throw new Error(`rpc ${method}: ${r.error.message}`);
  return r.result;
}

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

/** Reserves of a pool by address. prices: Map(mint -> usd) is applied by the caller. */
export async function poolReserves(address) {
  const acc = await rpc('getAccountInfo', [address, { encoding: 'base64', commitment: 'confirmed' }]);
  if (!acc?.value) throw Object.assign(new Error('no such account'), { code: 'not_found' });
  const data = Buffer.from(acc.value.data[0], 'base64');
  const pool = decodePool(acc.value.owner, data);
  const vaults = await rpc('getMultipleAccounts', [[pool.vaultA, pool.vaultB], { encoding: 'jsonParsed', commitment: 'confirmed' }]);
  const side = (v, mint, vault) => {
    const info = v?.data?.parsed?.info;
    if (!info) throw Object.assign(new Error('vault is not a token account'), { code: 'bad_account' });
    if (info.mint !== mint) throw Object.assign(new Error('vault mint does not match the pool mint, layout mismatch'), { code: 'bad_account' });
    return { mint, vault, amount: Number(info.tokenAmount.uiAmountString ?? info.tokenAmount.uiAmount), decimals: info.tokenAmount.decimals };
  };
  return {
    address, venue: pool.venue, program: acc.value.owner, slot: vaults.context?.slot ?? null,
    a: side(vaults.value[0], pool.mintA, pool.vaultA),
    b: side(vaults.value[1], pool.mintB, pool.vaultB),
  };
}
