// EVM reads for the miners and the intelligence modules. No key anywhere: every chain has a short list of public JSON-RPC
// endpoints, tried in order. A read is pinned to one block number on one endpoint, so the answer is a consistent snapshot,
// and the two freshest endpoints are asked at once so a lagging node never decides the answer.
import { getJson, HttpError } from './http.js';
import { fail } from './miners/common.js';

const OP_ORACLE = '0x420000000000000000000000000000000000000F';

export const CHAINS = {
  ethereum: { id: 1, name: 'Ethereum', native: 'ETH', coin: 'coingecko:ethereum', blockS: 12, explorer: 'https://etherscan.io', archive: ['https://eth.drpc.org'],
    rpcs: ['https://ethereum-rpc.publicnode.com', 'https://eth.drpc.org', 'https://eth-mainnet.public.blastapi.io', 'https://rpc.mevblocker.io', 'https://1rpc.io/eth'] },
  base: { id: 8453, name: 'Base', native: 'ETH', coin: 'coingecko:ethereum', blockS: 2, stack: 'op', explorer: 'https://basescan.org', archive: ['https://base.drpc.org'],
    rpcs: ['https://mainnet.base.org', 'https://base-rpc.publicnode.com', 'https://base.drpc.org', 'https://1rpc.io/base'] },
  arbitrum: { id: 42161, name: 'Arbitrum One', native: 'ETH', coin: 'coingecko:ethereum', blockS: 0.25, explorer: 'https://arbiscan.io', archive: ['https://arbitrum.drpc.org'],
    rpcs: ['https://arb1.arbitrum.io/rpc', 'https://arbitrum-one-rpc.publicnode.com', 'https://arbitrum.drpc.org', 'https://1rpc.io/arb'] },
  optimism: { id: 10, name: 'OP Mainnet', native: 'ETH', coin: 'coingecko:ethereum', blockS: 2, stack: 'op', explorer: 'https://optimistic.etherscan.io', archive: ['https://optimism.drpc.org'],
    rpcs: ['https://mainnet.optimism.io', 'https://optimism-rpc.publicnode.com', 'https://optimism.drpc.org', 'https://1rpc.io/op'] },
  polygon: { id: 137, name: 'Polygon', native: 'POL', coin: 'coingecko:polygon-ecosystem-token', blockS: 2, explorer: 'https://polygonscan.com', archive: ['https://polygon.drpc.org'],
    rpcs: ['https://polygon-bor-rpc.publicnode.com', 'https://polygon.drpc.org', 'https://1rpc.io/matic'] },
  avalanche: { id: 43114, name: 'Avalanche C-Chain', native: 'AVAX', coin: 'coingecko:avalanche-2', blockS: 2, explorer: 'https://snowtrace.io', archive: [],
    rpcs: ['https://api.avax.network/ext/bc/C/rpc', 'https://avalanche-c-chain-rpc.publicnode.com', 'https://avalanche.drpc.org', 'https://1rpc.io/avax/c'] },
  bsc: { id: 56, name: 'BNB Smart Chain', native: 'BNB', coin: 'coingecko:binancecoin', blockS: 0.75, explorer: 'https://bscscan.com', archive: [],
    rpcs: ['https://bsc-rpc.publicnode.com', 'https://bsc-dataseed.binance.org', 'https://bsc.drpc.org', 'https://1rpc.io/bnb'] },
};
export const CHAIN_NAMES = Object.keys(CHAINS);

const ALIASES = {
  eth: 'ethereum', mainnet: 'ethereum', 'ethereum-mainnet': 'ethereum', 'eth-mainnet': 'ethereum', 1: 'ethereum',
  arb: 'arbitrum', 'arbitrum-one': 'arbitrum', 'arbitrum one': 'arbitrum', 42161: 'arbitrum',
  op: 'optimism', 'op-mainnet': 'optimism', 'op mainnet': 'optimism', 10: 'optimism',
  matic: 'polygon', 'polygon-pos': 'polygon', pol: 'polygon', 137: 'polygon',
  avax: 'avalanche', 'avalanche-c': 'avalanche', 'avalanche-c-chain': 'avalanche', 'c-chain': 'avalanche', 43114: 'avalanche',
  bnb: 'bsc', 'bnb-chain': 'bsc', 'bnb smart chain': 'bsc', 'binance-smart-chain': 'bsc', binance: 'bsc', 56: 'bsc',
  8453: 'base',
};

/** Accept a chain the way callers write it (name, alias or chain id). An empty value uses the fallback if one is given. */
export function resolveChain(input, { fallback } = {}) {
  const c = String(input ?? '').trim().toLowerCase();
  if (!c) { if (fallback) return fallback; throw fail('bad_input', 'Send a chain, for example ethereum or base.', { supported_chains: CHAIN_NAMES }); }
  if (CHAINS[c]) return c;
  if (ALIASES[c]) return ALIASES[c];
  throw fail('unsupported_chain', `This miner reads ${CHAIN_NAMES.join(', ')} but not ${c.slice(0, 40)}.`, { supported_chains: CHAIN_NAMES });
}

export const isAddress = (s) => /^0x[0-9a-fA-F]{40}$/.test(String(s).trim());
export const isTxHash = (s) => /^0x[0-9a-fA-F]{64}$/.test(String(s).trim());

let spin = 0;
/** The chain's endpoints in call order: EVM_RPC_<CHAIN> from the environment first, then the public list (start rotated to spread load). */
export function urls(chain, { rotate = true } = {}) {
  const env = String(process.env[`EVM_RPC_${chain.toUpperCase()}`] ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  const list = [...new Set([...env, ...CHAINS[chain].rpcs])];
  if (!rotate || list.length < 3) return list;
  const k = env.length + (spin++ % (list.length - env.length));
  return [...list.slice(0, env.length), ...list.slice(k), ...list.slice(env.length, k)];
}

// Messages a public node sends when it will not serve this request (no archive state, over its allowance). Another node may.
const SOFT = /archive|rate limit|too many|exceeded|capacity|usage limit|unknown state|missing trie|not available|header not found|pruned|allowance|first available|state at block|no historical|requires a/i;

/** One JSON-RPC call to one endpoint. */
export async function call(url, method, params = [], { timeoutMs = 9000 } = {}) {
  const res = await getJson(url, { method: 'POST', body: { jsonrpc: '2.0', id: 1, method, params }, timeoutMs, retries: 0 });
  if (res?.error) throw Object.assign(new Error(`rpc ${method}: ${res.error.message}`), { code: 'rpc_error', rpcCode: res.error.code, soft: SOFT.test(res.error.message || '') });
  return res?.result;
}

const busy = (chain, what = 'read') => fail('upstream_error', `No public ${CHAINS[chain].name} node answered this ${what} just now. Try again in a moment.`);
const hex = (n) => `0x${Number(n).toString(16)}`;

/**
 * Read at one consistent block. read(url, blockHex, blockNumber) does the reads; the two freshest endpoints are asked at the same time
 * and the higher block wins. A real RPC error (a revert, bad params) is thrown at once, an outage moves on to the next pair.
 * Returns {block, value, url}.
 */
export async function snapshot(chain, read, { width = 2, timeoutMs = 9000 } = {}) {
  const list = urls(chain);
  let real;
  for (let i = 0; i < list.length; i += width) {
    const settled = await Promise.allSettled(list.slice(i, i + width).map(async (url) => {
      const block = parseInt(await call(url, 'eth_blockNumber', [], { timeoutMs }), 16);
      if (!Number.isFinite(block)) throw new HttpError(502, 'no block number');
      return { url, block, value: await read(url, hex(block), block) };
    }));
    const ok = settled.filter((s) => s.status === 'fulfilled').map((s) => s.value).sort((a, b) => b.block - a.block);
    if (ok.length) return ok[0];
    real = real || settled.map((s) => s.reason).find((e) => e?.code === 'rpc_error' && !e.soft);
    if (real) throw real;
  }
  throw busy(chain);
}

/** Read at a chosen block. Recent blocks come from any node, older ones need a node that keeps history, so the archive list goes first. */
export async function pinned(chain, block, read, { timeoutMs = 12000 } = {}) {
  const c = CHAINS[chain];
  const list = [...new Set([...(c.archive || []), ...urls(chain, { rotate: false })])];
  for (const url of list) {
    try { return { url, block, value: await read(url, hex(block), block) }; }
    catch (e) { if (e?.code === 'rpc_error' && !e.soft) throw e; }
  }
  throw fail('upstream_error', `No public ${c.name} node kept the state at block ${block}. Reading history needs an archive node.`, { reason: 'archive_unavailable' });
}

/** The newest block number any of the first nodes reports. */
export async function head(chain) {
  const list = urls(chain).slice(0, 3);
  const got = await Promise.allSettled(list.map(async (u) => parseInt(await call(u, 'eth_blockNumber'), 16)));
  const ok = got.filter((g) => g.status === 'fulfilled' && Number.isFinite(g.value)).map((g) => g.value);
  if (!ok.length) throw busy(chain, 'block query');
  return Math.max(...ok);
}

// ---- ABI helpers (just what ERC-20 reads need) ----
export const SEL = { name: '0x06fdde03', symbol: '0x95d89b41', decimals: '0x313ce567', totalSupply: '0x18160ddd', balanceOf: '0x70a08231', paused: '0x5c975abb', owner: '0x8da5cb5b' };
export const word = (addr) => addr.toLowerCase().replace(/^0x/, '').padStart(64, '0');
export const uint = (h) => (h && h !== '0x' ? BigInt(h) : 0n);

/** Decode a string return (dynamic string, or the bytes32 some old tokens use). */
export function decodeString(h) {
  if (!h || h === '0x') return null;
  const b = h.replace(/^0x/, '');
  try {
    if (b.length === 64) return Buffer.from(b, 'hex').toString('utf8').replace(/\0+$/, '') || null;
    const off = Number(BigInt(`0x${b.slice(0, 64)}`)) * 2;
    const len = Number(BigInt(`0x${b.slice(off, off + 64)}`)) * 2;
    if (len > 400) return null;
    return Buffer.from(b.slice(off + 64, off + 64 + len), 'hex').toString('utf8').replace(/\0+$/, '') || null;
  } catch { return null; }
}

/** A raw integer as a decimal string with the token's decimals applied, no float noise. */
export function formatUnits(raw, decimals) {
  const neg = raw < 0n;
  const s = (neg ? -raw : raw).toString().padStart(decimals + 1, '0');
  const whole = s.slice(0, s.length - decimals);
  const frac = s.slice(s.length - decimals).replace(/0+$/, '');
  return `${neg ? '-' : ''}${whole}${frac ? `.${frac}` : ''}`;
}
export const toNumber = (raw, decimals) => Number(formatUnits(raw, decimals));

const ethCall = (url, to, data, blockHex) => call(url, 'eth_call', [{ to, data }, blockHex]).catch((e) => {
  // A contract that does not implement the call (or an address with no code) reverts or returns nothing: that is an answer, not an outage.
  if (e?.code === 'rpc_error' && /revert|execution|invalid opcode|out of gas/i.test(e.message)) return '0x';
  throw e;
});

/** symbol, name, decimals, total supply of one ERC-20 at one block. */
export async function erc20Info(chain, token, { block } = {}) {
  const run = async (url, bh) => {
    const [sym, nm, dec, sup] = await Promise.all([ethCall(url, token, SEL.symbol, bh), ethCall(url, token, SEL.name, bh), ethCall(url, token, SEL.decimals, bh), ethCall(url, token, SEL.totalSupply, bh)]);
    return { symbol: decodeString(sym), name: decodeString(nm), decimals: dec && dec !== '0x' ? Number(BigInt(dec)) : null, supply: sup && sup !== '0x' ? BigInt(sup) : null };
  };
  const r = block != null ? await pinned(chain, block, run) : await snapshot(chain, run);
  if (r.value.supply == null || r.value.decimals == null) throw fail('bad_input', `${token.slice(0, 10)}… is not an ERC-20 token on ${CHAINS[chain].name} (no totalSupply or decimals).`);
  return { ...r.value, block: r.block };
}

/** The ERC-20 balance of one holder. */
export async function erc20Balance(chain, token, holder, { block } = {}) {
  const run = async (url, bh) => {
    const [bal, dec, sym] = await Promise.all([ethCall(url, token, SEL.balanceOf + word(holder), bh), ethCall(url, token, SEL.decimals, bh), ethCall(url, token, SEL.symbol, bh)]);
    return { raw: bal && bal !== '0x' ? BigInt(bal) : null, decimals: dec && dec !== '0x' ? Number(BigInt(dec)) : null, symbol: decodeString(sym) };
  };
  const r = block != null ? await pinned(chain, block, run) : await snapshot(chain, run);
  if (r.value.raw == null || r.value.decimals == null) throw fail('bad_input', `${token.slice(0, 10)}… is not an ERC-20 token on ${CHAINS[chain].name}.`);
  return { ...r.value, block: r.block };
}

/** Native balance, nonce and whether the address holds code, at one block (latest when none is given). */
export async function account(chain, address, { block } = {}) {
  const run = async (url, bh) => {
    const [bal, nonce, code] = await Promise.all([call(url, 'eth_getBalance', [address, bh]), call(url, 'eth_getTransactionCount', [address, bh]), call(url, 'eth_getCode', [address, bh])]);
    return { wei: uint(bal), nonce: Number(uint(nonce)), isContract: !!code && code !== '0x' };
  };
  const r = block != null ? await pinned(chain, block, run) : await snapshot(chain, run);
  return { ...r.value, block: r.block, url: r.url };
}

/** A transaction and its receipt, from the first node that has it. Null when no node knows the hash. */
export async function transaction(chain, hash) {
  let seen = 0;
  let lastErr;
  for (const url of urls(chain).slice(0, 4)) {
    try {
      const [tx, rc, bn] = await Promise.all([call(url, 'eth_getTransactionByHash', [hash]), call(url, 'eth_getTransactionReceipt', [hash]), call(url, 'eth_blockNumber')]);
      seen++;
      if (tx || rc) {
        const bh = rc?.blockNumber || tx?.blockNumber;
        const blk = bh ? await call(url, 'eth_getBlockByNumber', [bh, false]).catch(() => null) : null;
        return { tx, receipt: rc, head: parseInt(bn, 16), timestamp: blk ? parseInt(blk.timestamp, 16) : null };
      }
      if (seen >= 2) return null; // two nodes agree there is no such transaction
    } catch (e) { lastErr = e; if (e?.code === 'rpc_error' && !e.soft) throw e; }
  }
  if (seen) return null;
  throw lastErr?.code === 'upstream_error' ? lastErr : busy(chain, 'transaction lookup');
}

/** The block's timestamp and base fee. */
export async function blockInfo(chain, blockHex = 'latest') {
  const r = await snapshot(chain, (url) => call(url, 'eth_getBlockByNumber', [blockHex, false]));
  const b = r.value;
  return { number: b ? parseInt(b.number, 16) : r.block, timestamp: b ? parseInt(b.timestamp, 16) : null, baseFeeWei: b?.baseFeePerGas ? BigInt(b.baseFeePerGas) : null, gasUsed: b ? parseInt(b.gasUsed, 16) : null, gasLimit: b ? parseInt(b.gasLimit, 16) : null };
}

/** The gas price in wei: the median of up to three nodes' eth_gasPrice. */
export async function gasPrice(chain) {
  const list = urls(chain).slice(0, 3);
  const got = await Promise.allSettled(list.map(async (u) => ({ price: BigInt(await call(u, 'eth_gasPrice')), blk: await call(u, 'eth_getBlockByNumber', ['latest', false]).catch(() => null) })));
  const ok = got.filter((g) => g.status === 'fulfilled').map((g) => g.value);
  if (!ok.length) throw busy(chain, 'gas price query');
  const sorted = ok.map((o) => o.price).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const blk = ok.map((o) => o.blk).filter(Boolean).sort((a, b) => parseInt(b.number, 16) - parseInt(a.number, 16))[0];
  return {
    wei: sorted[Math.floor((sorted.length - 1) / 2)], nodes: ok.length, spreadWei: sorted[sorted.length - 1] - sorted[0],
    baseFeeWei: blk?.baseFeePerGas ? BigInt(blk.baseFeePerGas) : null, block: blk ? parseInt(blk.number, 16) : null,
    gasUsedPct: blk ? Math.round((parseInt(blk.gasUsed, 16) / parseInt(blk.gasLimit, 16)) * 1000) / 10 : null,
  };
}

/** What an OP-stack chain charges on top for posting a transaction of about this size to Ethereum, in wei. Null on other chains. */
export async function l1DataFee(chain, bytes = 110) {
  if (CHAINS[chain].stack !== 'op') return null;
  const body = '01'.repeat(bytes);
  const data = `0x49948e0e${'20'.padStart(64, '0')}${bytes.toString(16).padStart(64, '0')}${body.padEnd(Math.ceil(body.length / 64) * 64, '0')}`;
  const r = await snapshot(chain, (url, bh) => call(url, 'eth_call', [{ to: OP_ORACLE, data }, bh]));
  return uint(r.value);
}

// ---- prices ----
const priceCache = new Map();
/** USD price of a DefiLlama coin id such as coingecko:ethereum (60 s cache). */
export async function coinPrice(coin) {
  const hit = priceCache.get(coin);
  if (hit && Date.now() - hit.at < 60_000) return hit.price;
  const j = await getJson(`https://coins.llama.fi/prices/current/${encodeURIComponent(coin)}`, { timeoutMs: 8000, retries: 1 });
  const price = Number(j?.coins?.[coin]?.price);
  if (!Number.isFinite(price) || price <= 0) throw fail('unpriced', `No price for ${coin}.`);
  priceCache.set(coin, { at: Date.now(), price });
  return price;
}
/** USD price of a chain's native coin. */
export const nativePrice = (chain) => coinPrice(CHAINS[chain].coin);

/** One read-only contract call at the freshest block. Returns {data, block}. A revert is an empty answer, not an error. */
export async function contractCall(chain, to, data) {
  const r = await snapshot(chain, (url, bh) => ethCall(url, to, data, bh));
  return { data: r.value, block: r.block };
}

export const weiToGwei = (wei) => Number(wei) / 1e9;
export const weiToEther = (wei) => Number(formatUnits(wei, 18));
export const explorer = (chain, kind, id) => `${CHAINS[chain].explorer}/${kind}/${id}`;
