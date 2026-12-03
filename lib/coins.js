// Market data for coins and tokens the public indexes list: price, market cap, 24-hour volume and rank, from CoinGecko and CoinPaprika read at the same
// time. Either one is enough. A coin is found by symbol or name in the table of large coins first, then by CoinGecko's search (exact symbol or exact name only).
import { getJson } from './http.js';
import { COINS, majorOf } from './cex.js';

const GECKO = () => process.env.COINGECKO_BASE || 'https://api.coingecko.com/api/v3';
const PAPRIKA = () => process.env.COINPAPRIKA_BASE || 'https://api.coinpaprika.com/v1';
const T = { timeoutMs: 6000, retries: 0 };
const slug = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
/** CoinPaprika spells a few ids differently from symbol-name. null: not listed there. */
const PAPRIKA_ID = { POL: 'pol-polygon-ecosystem-token', HBAR: 'hbar-hedera-hashgraph', AAVE: 'aave-new', INJ: 'inj-injective-protocol', TON: null, USDC: 'usdc-usd-coin', USDT: 'usdt-tether', DAI: 'dai-dai', USDS: 'usds-usds', PYUSD: 'pyusd-paypal-usd', USDE: 'usde-ethena-usde' };

const memo = new Map();
const inflight = new Map();
const FRESH_MS = 90_000;
const STALE_MS = 15 * 60_000;
async function cached(key, ttl, stale, load) {
  const hit = memo.get(key);
  if (hit && Date.now() - hit.at < ttl) return hit.value;
  if (inflight.has(key)) return inflight.get(key);
  const run = (async () => {
    try { const value = await load(); memo.set(key, { at: Date.now(), value }); if (memo.size > 400) memo.clear(); return value; }
    catch (e) { if (hit && Date.now() - hit.at < ttl + stale) return { ...hit.value, stale_seconds: Math.round((Date.now() - hit.at) / 1000) }; throw e; }
  })().finally(() => inflight.delete(key));
  inflight.set(key, run);
  return run;
}
export const _reset = () => { memo.clear(); inflight.clear(); };

/** The coin a caller means: {symbol, name, geckoId, paprikaId} or null. */
export async function find(input, { fetchJson = getJson } = {}) {
  const text = String(input ?? '').normalize('NFKC').trim();
  if (!text || text.length > 80) return null;
  const sym = majorOf(text);
  if (sym) { const c = COINS[sym]; return { symbol: sym, name: c.name, geckoId: c.id, paprikaId: PAPRIKA_ID[sym] !== undefined ? PAPRIKA_ID[sym] : `${sym.toLowerCase()}-${slug(c.name)}` }; }
  const paren = text.match(/\(\s*\$?([A-Za-z0-9._-]{2,12})\s*\)/);
  const q = (paren ? paren[1] : text.replace(/^\$/, '').replace(/\b(token|coin|the|price|market cap|of)\b/gi, ' ').replace(/\s+/g, ' ').trim()).slice(0, 60);
  if (q.length < 2) return null;
  const res = await cached(`s:${q.toLowerCase()}`, 10 * 60_000, 6 * 3600_000, () => fetchJson(`${GECKO()}/search?query=${encodeURIComponent(q)}`, T));
  const coins = Array.isArray(res?.coins) ? res.coins : [];
  const lc = q.toLowerCase();
  const pick = (list) => list.sort((a, b) => (a.market_cap_rank || 1e9) - (b.market_cap_rank || 1e9))[0];
  const hit = pick(coins.filter((c) => String(c.symbol).toLowerCase() === lc)) || pick(coins.filter((c) => String(c.name).toLowerCase() === lc));
  if (!hit || !hit.market_cap_rank) return null;
  // CoinPaprika's ids are only trusted for the table of large coins above: a guessed id can name a different coin with the same symbol.
  return { symbol: String(hit.symbol).toUpperCase(), name: hit.name, geckoId: hit.id, paprikaId: null };
}

const num = (x) => { const n = Number(x); return Number.isFinite(n) ? n : null; };

/** Market numbers for one coin: [{source, label, price, marketCap, volume24h, change24h, rank, fdv}] from the sources that answered, newest first read. */
export async function market(coin, { fetchJson = getJson } = {}) {
  return cached(`m:${coin.geckoId}`, FRESH_MS, STALE_MS, async () => {
    const jobs = [
      fetchJson(`${GECKO()}/coins/markets?vs_currency=usd&ids=${encodeURIComponent(coin.geckoId)}&per_page=1`, T).then((r) => {
        const c = Array.isArray(r) ? r[0] : null;
        if (!c) return null;
        return { source: 'coingecko', label: 'CoinGecko', price: num(c.current_price), marketCap: num(c.market_cap), volume24h: num(c.total_volume), change24h: num(c.price_change_percentage_24h), rank: num(c.market_cap_rank), fdv: num(c.fully_diluted_valuation), circulating: num(c.circulating_supply) };
      }),
      coin.paprikaId ? fetchJson(`${PAPRIKA()}/tickers/${encodeURIComponent(coin.paprikaId)}`, T).then((r) => {
        const u = r?.quotes?.USD;
        if (!u) return null;
        return { source: 'coinpaprika', label: 'CoinPaprika', price: num(u.price), marketCap: num(u.market_cap), volume24h: num(u.volume_24h), change24h: num(u.percent_change_24h), rank: num(r.rank), fdv: null, circulating: num(r.circulating_supply) };
      }) : Promise.resolve(null),
    ];
    const done = await Promise.allSettled(jobs);
    const sources = done.filter((d) => d.status === 'fulfilled' && d.value && (d.value.marketCap > 0 || d.value.price > 0)).map((d) => d.value);
    if (!sources.length) throw Object.assign(new Error('No public market index answered for this coin just now.'), { code: 'upstream_busy' });
    return { coin, sources };
  });
}
