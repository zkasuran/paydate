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

// Chains only the gas miner reads. Every other miner keeps the seven above, so a balance, transaction or supply answer never changes meaning.
// Each has at least two public endpoints that answered eth_chainId, eth_gasPrice and eth_getBlockByNumber from a plain HTTPS client on 2026-12-03.
const EXTRA = {
  gnosis: { id: 100, name: 'Gnosis Chain', native: 'xDAI', coin: 'coingecko:xdai', blockS: 5, explorer: 'https://gnosisscan.io', archive: [],
    rpcs: ['https://gnosis-rpc.publicnode.com', 'https://rpc.gnosischain.com'] },
  linea: { id: 59144, name: 'Linea', native: 'ETH', coin: 'coingecko:ethereum', blockS: 2, explorer: 'https://lineascan.build', archive: [],
    rpcs: ['https://linea-rpc.publicnode.com', 'https://rpc.linea.build', 'https://1rpc.io/linea'] },
  scroll: { id: 534352, name: 'Scroll', native: 'ETH', coin: 'coingecko:ethereum', blockS: 3, explorer: 'https://scrollscan.com', archive: [],
    rpcs: ['https://scroll-rpc.publicnode.com', 'https://rpc.scroll.io', 'https://1rpc.io/scroll'] },
  zksync: { id: 324, name: 'zkSync Era', native: 'ETH', coin: 'coingecko:ethereum', blockS: 1, explorer: 'https://explorer.zksync.io', archive: [],
    rpcs: ['https://mainnet.era.zksync.io', 'https://1rpc.io/zksync2-era'] },
  mantle: { id: 5000, name: 'Mantle', native: 'MNT', coin: 'coingecko:mantle', blockS: 2, explorer: 'https://mantlescan.xyz', archive: [],
    rpcs: ['https://mantle-rpc.publicnode.com', 'https://rpc.mantle.xyz'] },
  celo: { id: 42220, name: 'Celo', native: 'CELO', coin: 'coingecko:celo', blockS: 1, explorer: 'https://celoscan.io', archive: [],
    rpcs: ['https://celo-rpc.publicnode.com', 'https://forno.celo.org', 'https://1rpc.io/celo'] },
  sonic: { id: 146, name: 'Sonic', native: 'S', coin: 'coingecko:sonic-3', blockS: 1, explorer: 'https://sonicscan.org', archive: [],
    rpcs: ['https://sonic-rpc.publicnode.com', 'https://rpc.soniclabs.com'] },
  unichain: { id: 130, name: 'Unichain', native: 'ETH', coin: 'coingecko:ethereum', blockS: 1, stack: 'op', explorer: 'https://uniscan.xyz', archive: [],
    rpcs: ['https://unichain-rpc.publicnode.com', 'https://mainnet.unichain.org'] },
  mode: { id: 34443, name: 'Mode', native: 'ETH', coin: 'coingecko:ethereum', blockS: 2, stack: 'op', explorer: 'https://modescan.io', archive: [],
    rpcs: ['https://mainnet.mode.network', 'https://1rpc.io/mode'] },
  taiko: { id: 167000, name: 'Taiko', native: 'ETH', coin: 'coingecko:ethereum', blockS: 12, explorer: 'https://taikoscan.io', archive: [],
    rpcs: ['https://rpc.mainnet.taiko.xyz', 'https://taiko-rpc.publicnode.com'] },
  metis: { id: 1088, name: 'Metis', native: 'METIS', coin: 'coingecko:metis-token', blockS: 2, explorer: 'https://explorer.metis.io', archive: [],
    rpcs: ['https://metis-rpc.publicnode.com', 'https://andromeda.metis.io/?owner=1088'] },
};
for (const [k, v] of Object.entries(EXTRA)) CHAINS[k] = { ...v, extra: true };
/** The seven chains every miner reads. */
export const CHAIN_NAMES = Object.keys(CHAINS).filter((k) => !CHAINS[k].extra);
/** Every chain the gas miner reads: the seven plus the extras. */
export const GAS_CHAIN_NAMES = Object.keys(CHAINS);

const ALIASES = {
  eth: 'ethereum', mainnet: 'ethereum', 1: 'ethereum', 'ether': 'ethereum',
  arb: 'arbitrum', 'arbitrum one': 'arbitrum', 42161: 'arbitrum',
  op: 'optimism', 'op mainnet': 'optimism', 'optimistic ethereum': 'optimism', 10: 'optimism',
  matic: 'polygon', 'polygon pos': 'polygon', pol: 'polygon', 'matic network': 'polygon', 137: 'polygon',
  avax: 'avalanche', 'avalanche c': 'avalanche', 'avalanche c chain': 'avalanche', 'c chain': 'avalanche', 'avax c chain': 'avalanche', 43114: 'avalanche',
  bnb: 'bsc', 'bnb chain': 'bsc', 'bnb smart chain': 'bsc', 'binance smart chain': 'bsc', 'binance chain': 'bsc', binance: 'bsc', 'bnb smart': 'bsc', 56: 'bsc',
  'base': 'base', 8453: 'base',
};

const EXTRA_ALIASES = {
  xdai: 'gnosis', 'gnosis chain': 'gnosis', 'xdai chain': 'gnosis', 100: 'gnosis', 'linea mainnet': 'linea', 59144: 'linea', 'scroll mainnet': 'scroll', 534352: 'scroll',
  'zksync era': 'zksync', 'zk sync': 'zksync', 'zk sync era': 'zksync', zk: 'zksync', 324: 'zksync', 'mantle l2': 'mantle', 5000: 'mantle', 42220: 'celo', 'sonic labs': 'sonic', 146: 'sonic',
  130: 'unichain', 34443: 'mode', 'mode network': 'mode', 167000: 'taiko', 'taiko alethia': 'taiko', 1088: 'metis', 'metis andromeda': 'metis',
};

/** "Ethereum Mainnet", "arbitrum-one", "BNB Smart Chain" and "eth_mainnet" all reduce to the same lower-case words. */
const words = (c) => String(c ?? '').toLowerCase().replace(/[_./:-]+/g, ' ').replace(/\b(mainnet|network|l2|layer 2)\b/g, ' ').replace(/\s+/g, ' ').trim();

/** The chain a name stands for, or null. */
export function chainOf(input, { extras = false } = {}) {
  const raw = String(input ?? '').trim().toLowerCase();
  const ok = (k) => (k && CHAINS[k] && (extras || !CHAINS[k].extra) ? k : null);
  const w = words(raw);
  return ok(CHAINS[raw] ? raw : CHAINS[w] ? w : ALIASES[raw] || ALIASES[w] || (extras ? EXTRA_ALIASES[raw] || EXTRA_ALIASES[w] : null));
}

/** Accept a chain the way callers write it (name, alias or chain id). An empty value uses the fallback if one is given. */
export function resolveChain(input, { fallback, extras = false } = {}) {
  const c = String(input ?? '').trim();
  const list = extras ? GAS_CHAIN_NAMES : CHAIN_NAMES;
  if (!c) { if (fallback) return fallback; throw fail('bad_input', 'Send a chain, for example ethereum or base.', { supported_chains: list }); }
  const hit = chainOf(c, { extras });
  if (hit) return hit;
  throw fail('unsupported_chain', `This miner reads ${list.join(', ')} but not ${c.slice(0, 40)}.`, { supported_chains: list });
}

// A chain named inside a sentence. Short or common words (base, op, mode, scroll, zk) count only where they clearly name a chain.
const AMBIGUOUS = new Set(['base', 'op', 'mode', 'scroll', 'zk', 'arb', 'pol', 'sonic', 'eth']);
let phraseTable = null;
function phrases() {
  if (phraseTable) return phraseTable;
  const m = new Map();
  for (const [k, v] of Object.entries(CHAINS)) { m.set(words(k), k); m.set(words(v.name), k); }
  for (const [k, v] of Object.entries({ ...ALIASES, ...EXTRA_ALIASES })) if (!/^\d+$/.test(k)) m.set(words(k), v);
  phraseTable = [...m.entries()].filter(([p]) => p.length >= 2).sort((a, b) => b[0].length - a[0].length);
  return phraseTable;
}
/**
 * The chain a sentence is about ("What is the gas price on Base right now?", "Fee estimate for an ERC-20 transfer on Polygon PoS"), or null.
 * Longer names win ("op mainnet" before "op"). A word that is also common English counts after on, in, for or on a chain/network/mainnet/l2 suffix.
 */
export function chainFromText(text, { extras = true } = {}) {
  const t = ` ${words(String(text ?? '').replace(/[?!.,;:()\[\]{}"']+/g, ' '))} `;
  for (const [p, chain] of phrases()) {
    if (!extras && CHAINS[chain].extra) continue;
    const at = t.indexOf(` ${p} `);
    if (at < 0) continue;
    if (AMBIGUOUS.has(p) && t.trim() !== p) {
      const before = t.slice(0, at).trim().split(' ').pop();
      const after = t.slice(at + p.length + 2).trim().split(' ')[0];
      const cue = ['on', 'in', 'for', 'across', 'from', 'to', 'via'].includes(before) || ['chain', 'network', 'l2', 'mainnet', 'layer'].includes(after);
      const fee = p === 'base' && ['fee', 'fees', 'price', 'rate', 'currency', 'asset'].includes(after);
      if (!cue || fee) continue;
    }
    return chain;
  }
  return null;
}

const SOLANA_WORDS = new Set(['solana', 'sol', 'solana mainnet', 'mainnet beta', 'solana mainnet beta']);

/**
 * "USDC on Base", "WETH (Arbitrum)", "0xA0b8... Ethereum": the token and the chain the caller wrote after it.
 * Returns {token, chain} with chain an EVM chain name or "solana", or null when no known chain ends the text.
 */
export function splitChainSuffix(input) {
  const t = String(input ?? '').trim();
  const parts = t.split(/\s+/);
  for (let k = Math.min(3, parts.length - 1); k >= 1; k--) {
    const tail = parts.slice(-k).join(' ').replace(/[(),;:@]+/g, ' ').replace(/\s+/g, ' ').trim();
    const chain = SOLANA_WORDS.has(words(tail)) ? 'solana' : chainOf(tail);
    if (!chain) continue;
    const head = parts.slice(0, -k).join(' ').replace(/[\s(,;:@-]+$/g, '').replace(/\s+(on|in|at|from)$/i, '').trim();
    if (head) return { token: head, chain };
  }
  const paren = /^(.+?)\s*[(\[]\s*([^)\]]+?)\s*[)\]]$/.exec(t);
  if (paren) { const chain = SOLANA_WORDS.has(words(paren[2])) ? 'solana' : chainOf(paren[2]); if (chain) return { token: paren[1].trim(), chain }; }
  return null;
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
 * Run tasks at once and stop waiting soon after the first one succeeds: a node that hangs must not hold up an answer a faster node already gave.
 * The others get graceMs more to deliver a fresher or matching result. Resolves {ok: [...values], bad: [...errors]}.
 */
export function raceOk(tasks, graceMs = 350) {
  return new Promise((resolve) => {
    const ok = [];
    const bad = [];
    let pending = tasks.length;
    let timer = null;
    const finish = () => { clearTimeout(timer); resolve({ ok, bad }); };
    if (!pending) return finish();
    for (const task of tasks) {
      Promise.resolve().then(task).then((v) => { ok.push(v); if (!timer) timer = setTimeout(finish, graceMs); }, (e) => { bad.push(e); }).finally(() => { if (--pending === 0) finish(); });
    }
    return undefined;
  });
}

/**
 * Read at one consistent block. read(url, blockHex, blockNumber) does the reads; the two freshest endpoints are asked at the same time
 * and the higher block wins. A real RPC error (a revert, bad params) is thrown at once, an outage moves on to the next pair.
 * Returns {block, value, url}.
 */
export async function snapshot(chain, read, { width = 2, timeoutMs = 6000 } = {}) {
  const list = urls(chain);
  let real;
  for (let i = 0; i < list.length; i += width) {
    const { ok, bad } = await raceOk(list.slice(i, i + width).map((url) => async () => {
      const block = parseInt(await call(url, 'eth_blockNumber', [], { timeoutMs }), 16);
      if (!Number.isFinite(block)) throw new HttpError(502, 'no block number');
      return { url, block, value: await read(url, hex(block), block) };
    }));
    if (ok.length) return ok.sort((x, y) => y.block - x.block)[0];
    real = real || bad.find((e) => e?.code === 'rpc_error' && !e.soft);
    if (real) throw real;
  }
  throw busy(chain);
}

/** Read at a chosen block. Recent blocks come from any node, older ones need a node that keeps history, so the archive list goes first. */
export async function pinned(chain, block, read) {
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
  const { ok } = await raceOk(urls(chain).slice(0, 3).map((u) => async () => {
    const n = parseInt(await call(u, 'eth_blockNumber', [], { timeoutMs: 6000 }), 16);
    if (!Number.isFinite(n)) throw new HttpError(502, 'no block number');
    return n;
  }));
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
  const list = urls(chain);
  let seen = 0;
  let lastErr;
  for (let i = 0; i < list.length; i += 2) {
    const { ok, bad } = await raceOk(list.slice(i, i + 2).map((url) => async () => {
      const [tx, rc, bn] = await Promise.all([call(url, 'eth_getTransactionByHash', [hash], { timeoutMs: 6000 }), call(url, 'eth_getTransactionReceipt', [hash], { timeoutMs: 6000 }), call(url, 'eth_blockNumber', [], { timeoutMs: 6000 })]);
      if (!tx && !rc) return { none: true };
      const bh = rc?.blockNumber || tx?.blockNumber;
      const blk = bh ? await call(url, 'eth_getBlockByNumber', [bh, false], { timeoutMs: 6000 }).catch(() => null) : null;
      return { tx, receipt: rc, head: parseInt(bn, 16), timestamp: blk ? parseInt(blk.timestamp, 16) : null };
    }));
    const hit = ok.find((r) => !r.none);
    if (hit) return hit;
    seen += ok.length;
    const hard = bad.find((e) => e?.code === 'rpc_error' && !e.soft);
    if (hard) throw hard;
    lastErr = bad[0] || lastErr;
    if (seen >= 2) return null; // two nodes agree there is no such transaction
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

/** The gas price in wei: the median of up to three nodes' eth_gasPrice, with the newest block's base fee, size and the nodes' suggested tip. */
export async function gasPrice(chain) {
  const { ok } = await raceOk(urls(chain).slice(0, 3).map((u) => async () => ({
    price: BigInt(await call(u, 'eth_gasPrice', [], { timeoutMs: 6000 })),
    blk: await call(u, 'eth_getBlockByNumber', ['latest', false], { timeoutMs: 6000 }).catch(() => null),
    tip: await call(u, 'eth_maxPriorityFeePerGas', [], { timeoutMs: 4000 }).then((t) => BigInt(t)).catch(() => null),
  })), 450);
  if (!ok.length) throw busy(chain, 'gas price query');
  const sorted = ok.map((o) => o.price).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const blk = ok.map((o) => o.blk).filter(Boolean).sort((a, b) => parseInt(b.number, 16) - parseInt(a.number, 16))[0];
  const tips = ok.map((o) => o.tip).filter((t) => t != null).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  return {
    wei: sorted[Math.floor((sorted.length - 1) / 2)], nodes: ok.length, spreadWei: sorted[sorted.length - 1] - sorted[0],
    baseFeeWei: blk?.baseFeePerGas ? BigInt(blk.baseFeePerGas) : null, block: blk ? parseInt(blk.number, 16) : null,
    gasUsedPct: blk ? Math.round((parseInt(blk.gasUsed, 16) / parseInt(blk.gasLimit, 16)) * 1000) / 10 : null,
    tipWei: tips.length ? tips[Math.floor((tips.length - 1) / 2)] : null,
    txCount: blk?.transactions ? blk.transactions.length : null, gasUsed: blk ? parseInt(blk.gasUsed, 16) : null, gasLimit: blk ? parseInt(blk.gasLimit, 16) : null,
    timestamp: blk ? parseInt(blk.timestamp, 16) : null,
  };
}

/** One block by number from the first node that has it: base fee, gas used and limit, transaction count and time. Null when no node has that block. */
export async function blockDetail(chain, number) {
  const list = urls(chain);
  let seen = 0;
  let lastErr;
  for (let i = 0; i < list.length; i += 2) {
    const { ok, bad } = await raceOk(list.slice(i, i + 2).map((url) => async () => {
      const b = await call(url, 'eth_getBlockByNumber', [hex(number), false], { timeoutMs: 7000 });
      return b ? { b } : { none: true };
    }));
    const hit = ok.find((r) => r.b);
    if (hit) {
      const b = hit.b;
      return { number: parseInt(b.number, 16), timestamp: parseInt(b.timestamp, 16), baseFeeWei: b.baseFeePerGas ? BigInt(b.baseFeePerGas) : null, gasUsed: parseInt(b.gasUsed, 16), gasLimit: parseInt(b.gasLimit, 16), txCount: b.transactions ? b.transactions.length : null };
    }
    seen += ok.length;
    lastErr = bad[0] || lastErr;
    if (seen >= 2) return null;
  }
  if (seen) return null;
  throw lastErr?.code === 'upstream_error' ? lastErr : busy(chain, 'block query');
}

/** What an OP-stack chain charges on top for posting a transaction of about this size to Ethereum, in wei. Null on other chains. */
export async function l1DataFee(chain, bytes = 110) {
  if (CHAINS[chain].stack !== 'op') return null;
  const body = '01'.repeat(bytes);
  const data = `0x49948e0e${'20'.padStart(64, '0')}${bytes.toString(16).padStart(64, '0')}${body.padEnd(Math.ceil(body.length / 64) * 64, '0')}`;
  const r = await snapshot(chain, (url, bh) => call(url, 'eth_call', [{ to: OP_ORACLE, data }, bh]));
  return uint(r.value);
}

// ---- ENS (Ethereum mainnet) ----
const ENS_REGISTRY = '0x00000000000C2E074eC69A0dFb2997BA6C7d2e1e';
const lastAddress = (data) => (data && data.length >= 66 ? `0x${data.slice(-40)}` : null);
const isZero = (a) => !a || /^0x0{40}$/.test(a);

/** An ENS name to the address it points at, through the registry and its resolver. Names with offchain (CCIP-read) records are not resolved. */
export async function resolveEns(name) {
  // Loaded when an ENS name is asked for. The name tables are large and most calls never need them.
  const { namehash, normalize: ensNormalize } = await import('viem/ens');
  const { getAddress } = await import('viem/utils');
  let node;
  try { node = namehash(ensNormalize(String(name).trim())).slice(2); } catch { throw fail('bad_input', 'That is not a valid ENS name.'); }
  const resolver = lastAddress((await contractCall('ethereum', ENS_REGISTRY, `0x0178b8bf${node}`)).data);
  if (isZero(resolver)) throw fail('not_found', `${String(name).slice(0, 60)} has no resolver, so it does not point at an address.`);
  const addr = lastAddress((await contractCall('ethereum', resolver, `0x3b3b57de${node}`)).data);
  if (isZero(addr)) throw fail('not_found', `${String(name).slice(0, 60)} does not point at an address.`);
  return { address: getAddress(addr), name: String(name).trim().toLowerCase(), resolver };
}
export const isEnsName = (s) => /^[^\s/@]+\.eth$/i.test(String(s).trim());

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
