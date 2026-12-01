// The ERC-20 tokens a treasury holds, by symbol, per chain. Every address here is checked against the chain by
// scripts/verify-evm-tokens.mjs (symbol and decimals must match). A token not listed can still be asked for by its 0x address.
import { getJson } from './http.js';
import { memo } from './intel/memo.js';

export const TOKENS = {
  ethereum: {
    USDC: ['0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48', 6], USDT: ['0xdAC17F958D2ee523a2206206994597C13D831ec7', 6], DAI: ['0x6B175474E89094C44Da98b954EedeAC495271d0F', 18],
    PYUSD: ['0x6c3ea9036406852006290770BEdFcAbA0e23A0e8', 6], USDS: ['0xdC035D45d973E3EC169d2276DDab16f1e407384F', 18], USDE: ['0x4c9EDD5852cd905f086C759E8383e09bff1E68B3', 18],
    WETH: ['0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2', 18], WBTC: ['0x2260FAC5E5542a773Aa44fBCfeDf7C193bc2C599', 8], STETH: ['0xae7ab96520DE3A18E5e111B5EaAb095312D7fE84', 18],
    WSTETH: ['0x7f39C581F595B53c5cb19bD0b3f8dA6c935E2Ca0', 18], LINK: ['0x514910771AF9Ca656af840dff83E8264EcF986CA', 18], UNI: ['0x1f9840a85d5aF5bf1D1762F925BDADdC4201F984', 18],
    AAVE: ['0x7Fc66500c84A76Ad7e9c93437bFc5Ac33E2DDaE9', 18],
  },
  base: {
    USDC: ['0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913', 6], DAI: ['0x50c5725949A6F0c72E6C4a641F24049A917DB0Cb', 18], WETH: ['0x4200000000000000000000000000000000000006', 18],
    CBBTC: ['0xcbB7C0000aB88B473b1f5aFd9ef808440eed33Bf', 8], USDT: ['0xfde4C96c8593536E31F229EA8f37b2ADa2699bb2', 6],
  },
  arbitrum: {
    USDC: ['0xaf88d065e77c8cC2239327C5EDb3A432268e5831', 6], USDT: ['0xFd086bC7CD5C481DCC9C85ebE478A1C0b69FCbb9', 6], DAI: ['0xDA10009cBd5D07dd0CeCc66161FC93D7c9000da1', 18],
    WETH: ['0x82aF49447D8a07e3bd95BD0d56f35241523fBab1', 18], ARB: ['0x912CE59144191C1204E64559FE8253a0e49E6548', 18],
  },
  optimism: {
    USDC: ['0x0b2C639c533813f4Aa9D7837CAf62653d097Ff85', 6], USDT: ['0x94b008aA00579c1307B0EF2c499aD98a8ce58e58', 6], DAI: ['0xDA10009cBd5D07dd0CeCc66161FC93D7c9000da1', 18],
    WETH: ['0x4200000000000000000000000000000000000006', 18], OP: ['0x4200000000000000000000000000000000000042', 18],
  },
  polygon: {
    USDC: ['0x3c499c542cEF5E3811e1192ce70d8cC03d5c3359', 6], USDT: ['0xc2132D05D31c914a87C6611C10748AEb04B58e8F', 6], DAI: ['0x8f3Cf7ad23Cd3CaDbD9735AFf958023239c6A063', 18],
    WETH: ['0x7ceB23fD6bC0adD59E62ac25578270cFf1b9f619', 18], WPOL: ['0x0d500B1d8E8eF31E21C99d1Db9A6444d3ADf1270', 18],
  },
  avalanche: {
    USDC: ['0xB97EF9Ef8734C71904D8002F8b6Bc66Dd9c48a6E', 6], USDT: ['0x9702230A8Ea53601f5cD2dc00fDBc13d4dF4A8c7', 6], WAVAX: ['0xB31f66AA3C1e785363F0875A1B74E27b85FD66c7', 18],
  },
  bsc: {
    USDT: ['0x55d398326f99059fF775485246999027B3197955', 18], USDC: ['0x8AC76a51cc950d9822D68b83fE1Ad97B32Cd580d', 18], WBNB: ['0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c', 18],
  },
};

/** The native coin question: nothing, "native", "coin" or the chain's own symbol (MATIC still means POL). A wrapped token such as WETH is a token, never native. */
export const isNative = (token, nativeSymbol) => {
  const t = String(token ?? '').trim().toLowerCase();
  const n = String(nativeSymbol).toLowerCase();
  return t === '' || t === 'native' || t === 'coin' || t === n || (n === 'pol' && t === 'matic');
};

/** A symbol or an 0x address to {address, symbol|null, decimals|null, listed}. Throws null when the symbol is not on that chain's list. */
export function lookup(chain, input) {
  const t = String(input ?? '').trim();
  if (/^0x[0-9a-fA-F]{40}$/.test(t)) {
    const hit = Object.entries(TOKENS[chain] || {}).find(([, [a]]) => a.toLowerCase() === t.toLowerCase());
    return { address: t, symbol: hit ? hit[0] : null, decimals: hit ? hit[1][1] : null, listed: !!hit };
  }
  const hit = (TOKENS[chain] || {})[t.toUpperCase().replace(/^\$/, '')];
  return hit ? { address: hit[0], symbol: t.toUpperCase().replace(/^\$/, ''), decimals: hit[1], listed: true } : null;
}

/** The chains a symbol is listed on, for the "not on this chain" message. */
export const chainsWith = (symbol) => Object.entries(TOKENS).filter(([, m]) => m[String(symbol).toUpperCase()]).map(([c]) => c);

// ---- the wider list: Uniswap's default token list, for symbols not on the verified list above ----
const LIST_URL = 'https://tokens.uniswap.org';
const CHAIN_BY_ID = { 1: 'ethereum', 10: 'optimism', 56: 'bsc', 137: 'polygon', 8453: 'base', 42161: 'arbitrum', 43114: 'avalanche' };

/** {chain: Map(SYMBOL -> {address, decimals})}. Cached six hours. The first token listed for a symbol wins. */
export const loadTokenList = (deps = {}) => memo('evm:tokenlist', 6 * 3600_000, async () => {
  const j = await (deps.getJson || getJson)(LIST_URL, { timeoutMs: 15000, retries: 1, maxBytes: 6_000_000 });
  const by = {};
  for (const t of Array.isArray(j?.tokens) ? j.tokens : []) {
    const chain = CHAIN_BY_ID[t.chainId];
    if (!chain || !/^0x[0-9a-fA-F]{40}$/.test(t.address || '') || !t.symbol) continue;
    const map = (by[chain] ||= new Map());
    const k = String(t.symbol).toUpperCase();
    if (!map.has(k)) map.set(k, { address: t.address, decimals: Number(t.decimals) });
  }
  return by;
});

/**
 * A symbol or 0x address to a token on one chain. The verified list answers first. Any other symbol is looked up in the wider list,
 * and the caller must check the contract's own symbol against the one asked for (from: 'token list' marks these). Null when unknown.
 */
export async function resolveSymbol(chain, input, deps = {}) {
  const known = lookup(chain, input);
  if (known) return known;
  const t = String(input ?? '').trim().replace(/^\$/, '');
  if (!/^[A-Za-z0-9.$_-]{1,20}$/.test(t)) return null;
  try {
    const hit = (await loadTokenList(deps))[chain]?.get(t.toUpperCase());
    if (hit) return { address: hit.address, symbol: t.toUpperCase(), decimals: Number.isFinite(hit.decimals) ? hit.decimals : null, listed: false, from: 'token list' };
  } catch { /* the wider list is a convenience: without it only the verified list answers */ }
  return null;
}

const squash = (x) => String(x ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
/** True when the contract calls itself what the caller asked for (USDC.e and USDC are not the same token). */
export const sameSymbol = (onchain, asked) => squash(onchain) === squash(asked);
