import { getJson } from './http.js';

const TOKEN = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
const TOKEN_2022 = 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb';
export const WSOL = 'So11111111111111111111111111111111111111112';
export const ADDRESS = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

const endpoint = () => process.env.SOLANA_RPC_URL || 'https://api.mainnet-beta.solana.com';

async function rpc(method, params) {
  const res = await getJson(endpoint(), { method: 'POST', body: { jsonrpc: '2.0', id: 1, method, params }, timeoutMs: 15000, retries: 3, maxBytes: 12_000_000 });
  if (res.error) throw new Error(`rpc ${method}: ${res.error.message}`);
  return res.result;
}

export async function solBalance(address) {
  const r = await rpc('getBalance', [address, { commitment: 'confirmed' }]);
  return r.value / 1e9;
}

export async function tokenHoldings(address) {
  const out = new Map();
  for (const programId of [TOKEN, TOKEN_2022]) {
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
