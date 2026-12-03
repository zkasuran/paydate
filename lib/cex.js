// Public spot prices of the large coins, read from exchanges and one aggregator at the same time. No key anywhere.
// A source that is down, slow, blocked or missing the coin is skipped; the answer is the median of what came back.
import { getJson } from './http.js';

/** Symbol -> DefiLlama/CoinGecko id (the aggregator) and the Kraken pair name where it differs from SYMUSD. */
export const COINS = {
  BTC: { id: 'bitcoin', kraken: 'XBTUSD', name: 'Bitcoin' }, ETH: { id: 'ethereum', name: 'Ethereum' }, SOL: { id: 'solana', name: 'Solana' }, BNB: { id: 'binancecoin', name: 'BNB' },
  XRP: { id: 'ripple', name: 'XRP' }, ADA: { id: 'cardano', name: 'Cardano' }, DOGE: { id: 'dogecoin', kraken: 'XDGUSD', name: 'Dogecoin' }, AVAX: { id: 'avalanche-2', name: 'Avalanche' },
  DOT: { id: 'polkadot', name: 'Polkadot' }, LINK: { id: 'chainlink', name: 'Chainlink' }, LTC: { id: 'litecoin', name: 'Litecoin' }, TRX: { id: 'tron', name: 'TRON' },
  TON: { id: 'the-open-network', name: 'Toncoin' }, POL: { id: 'polygon-ecosystem-token', name: 'POL' }, MATIC: { id: 'matic-network', name: 'Polygon' }, UNI: { id: 'uniswap', name: 'Uniswap' },
  ATOM: { id: 'cosmos', name: 'Cosmos' }, NEAR: { id: 'near', name: 'NEAR Protocol' }, APT: { id: 'aptos', name: 'Aptos' }, SUI: { id: 'sui', name: 'Sui' }, ARB: { id: 'arbitrum', name: 'Arbitrum' },
  OP: { id: 'optimism', name: 'Optimism' }, BCH: { id: 'bitcoin-cash', name: 'Bitcoin Cash' }, XLM: { id: 'stellar', name: 'Stellar' }, HBAR: { id: 'hedera-hashgraph', name: 'Hedera' },
  ETC: { id: 'ethereum-classic', name: 'Ethereum Classic' }, FIL: { id: 'filecoin', name: 'Filecoin' }, AAVE: { id: 'aave', name: 'Aave' }, MKR: { id: 'maker', name: 'Maker' },
  USDS: { id: 'usds', name: 'USDS' }, PYUSD: { id: 'paypal-usd', name: 'PayPal USD' }, USDE: { id: 'ethena-usde', name: 'Ethena USDe' },
  SHIB: { id: 'shiba-inu', name: 'Shiba Inu' }, PEPE: { id: 'pepe', name: 'Pepe' }, INJ: { id: 'injective-protocol', name: 'Injective' }, ALGO: { id: 'algorand', name: 'Algorand' },
  XMR: { id: 'monero', name: 'Monero' }, TRUMP: { id: 'official-trump', name: 'Official Trump' }, USDT: { id: 'tether', name: 'Tether' }, USDC: { id: 'usd-coin', name: 'USD Coin' }, DAI: { id: 'dai', name: 'Dai' },
};
const BY_NAME = new Map(Object.entries(COINS).flatMap(([sym, c]) => [[c.name.toLowerCase(), sym], [c.id, sym]]));
BY_NAME.set('ether', 'ETH'); BY_NAME.set('ripple', 'XRP'); BY_NAME.set('binance coin', 'BNB'); BY_NAME.set('bnb chain', 'BNB'); BY_NAME.set('doge', 'DOGE');

/** The major coin a caller means ("BTC", "bitcoin", "$ETH", "Ethereum (ETH)", "price of XRP"), or null. */
export function majorOf(input) {
  let t = String(input ?? '').normalize('NFKC').trim();
  const paren = t.match(/\(\s*\$?([A-Za-z0-9]{2,6})\s*\)/);
  if (paren && COINS[paren[1].toUpperCase()]) return paren[1].toUpperCase();
  t = t.replace(/\b(the|current|live|latest|price|prices|of|in|usd|us dollars?|dollars?|spot|coin|token|crypto|cryptocurrency|what|is|for|a|an)\b/gi, ' ').replace(/[^A-Za-z0-9 -]+/g, ' ').replace(/\s+/g, ' ').trim();
  const up = t.toUpperCase();
  if (COINS[up]) return up;
  return BY_NAME.get(t.toLowerCase()) || null;
}

const num = (x) => { const n = Number(x); return Number.isFinite(n) && n > 0 ? n : null; };
const T = { timeoutMs: 4500, retries: 0 };

export const SOURCES = {
  coinbase: { label: 'Coinbase', get: async (s) => num((await getJson(`https://api.coinbase.com/v2/prices/${s}-USD/spot`, T))?.data?.amount) },
  kraken: { label: 'Kraken', get: async (s) => {
    const pair = COINS[s].kraken || `${s}USD`;
    const r = (await getJson(`https://api.kraken.com/0/public/Ticker?pair=${pair}`, T))?.result;
    return num(r && Object.values(r)[0]?.c?.[0]);
  } },
  bitstamp: { label: 'Bitstamp', get: async (s) => num((await getJson(`https://www.bitstamp.net/api/v2/ticker/${s.toLowerCase()}usd/`, T))?.last) },
  okx: { label: 'OKX', get: async (s) => num((await getJson(`https://www.okx.com/api/v5/market/ticker?instId=${s}-USDT`, T))?.data?.[0]?.last) },
  kucoin: { label: 'KuCoin', get: async (s) => num((await getJson(`https://api.kucoin.com/api/v1/market/orderbook/level1?symbol=${s}-USDT`, T))?.data?.price) },
  gate: { label: 'Gate', get: async (s) => num((await getJson(`https://api.gateio.ws/api/v4/spot/tickers?currency_pair=${s}_USDT`, T))?.[0]?.last) },
  llama: { label: 'DefiLlama', get: async (s) => { const k = `coingecko:${COINS[s].id}`; return num((await getJson(`https://coins.llama.fi/prices/current/${k}`, T))?.coins?.[k]?.price); } },
};

/** Ask every source at once. Returns [{source, label, price}] for the ones that answered with a positive price. */
export async function quotes(symbol, { sources = SOURCES } = {}) {
  const s = String(symbol).toUpperCase();
  if (!COINS[s]) return [];
  const out = await Promise.allSettled(Object.entries(sources).map(async ([source, def]) => ({ source, label: def.label, price: await def.get(s) })));
  return out.filter((r) => r.status === 'fulfilled' && r.value.price).map((r) => r.value);
}

const median = (xs) => { const a = [...xs].sort((x, y) => x - y); const m = a.length >> 1; return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2; };

/**
 * One price from several quotes: the median, after dropping a quote that is more than maxOffBps away from it (a stale or broken feed).
 * Returns {price, kept, dropped, spreadBps} or null with no quotes.
 */
export function consensus(list, { maxOffBps = 200 } = {}) {
  if (!list.length) return null;
  const m = median(list.map((q) => q.price));
  const kept = list.filter((q) => (Math.abs(q.price - m) / m) * 10000 <= maxOffBps);
  const dropped = list.filter((q) => !kept.includes(q));
  const price = median(kept.map((q) => q.price));
  const lo = Math.min(...kept.map((q) => q.price));
  const hi = Math.max(...kept.map((q) => q.price));
  return { price, kept, dropped, spreadBps: Math.round(((hi - lo) / lo) * 10000) };
}
