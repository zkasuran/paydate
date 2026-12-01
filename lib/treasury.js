// Read a treasury and gather everything the planner needs: balances, measured cost curves, the pools each sale goes
// through, and the depth of those pools (measured from chain and, when a buyer is configured, bought from Telegraph).
import * as sol from './solana.js';
import * as jup from './jupiter.js';
import * as dex from './dexscreener.js';
import { ladder } from './ladder.js';
import { routePools } from './routes.js';
import { depthFor } from './depth.js';
import { crossCheck, buying } from './intel.js';
import { judgeIntent } from '../web/js/score.js';
import { pool as runPool } from './http.js';

const MIN_USD = 1000;
const MAX_ASSETS = 8;
const STABLES = new Set([
  'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB', // USDT
  '2b1kV6DkPAnxd5ixfnxCpjxmKwqjjaYmCZfHsFu24GXo', // PYUSD
  '2u1tszSeqZ3qBWF3uNGPFc8TzMk2tdiwknnRMWGWjGWH', // USDG
]);
const LSTS = new Set([
  'J1toso1uCk3RLmjorhTtrVwY9HJ7X8V9yYac6Y7kGCPn', 'mSoLzYCxHdYgdzU16g5QSh3i5K3z3KZK7ytfqcJm7So',
  'bSo13r4TkiE4KumL71LsHTPpL2euBYLFx6h9HP3piy1', 'jupSoLaHXQiZZTSfEWMTRRgpnyFm8f6sZdosWBjx93v',
]);
export const volClassOf = (mint) => (STABLES.has(mint) ? 'stable' : LSTS.has(mint) ? 'lst' : 'volatile');

// Symbols for common treasury tokens, used only when both Jupiter's index and DexScreener fail to answer (rate limits).
const KNOWN_SYMBOLS = {
  So11111111111111111111111111111111111111112: 'SOL',
  JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN: 'JUP',
  DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263: 'Bonk',
  J1toso1uCk3RLmjorhTtrVwY9HJ7X8V9yYac6Y7kGCPn: 'JitoSOL',
  mSoLzYCxHdYgdzU16g5QSh3i5K3z3KZK7ytfqcJm7So: 'mSOL',
  bSo13r4TkiE4KumL71LsHTPpL2euBYLFx6h9HP3piy1: 'bSOL',
  jupSoLaHXQiZZTSfEWMTRRgpnyFm8f6sZdosWBjx93v: 'JupSOL',
  Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB: 'USDT',
  '2b1kV6DkPAnxd5ixfnxCpjxmKwqjjaYmCZfHsFu24GXo': 'PYUSD',
  '2u1tszSeqZ3qBWF3uNGPFc8TzMk2tdiwknnRMWGWjGWH': 'USDG',
};
/** The token's symbol: Jupiter's index, then DexScreener's pool, then the list above, then the start of the mint. */
export const symbolOf = (mint, meta, ds) => meta?.symbol || ds?.baseSymbol || KNOWN_SYMBOLS[mint] || mint.slice(0, 4);

const raw = (usd, price, decimals) => BigInt(Math.max(1, Math.floor((usd / price) * 10 ** decimals))).toString();

export const realDeps = { sol, jup, dex, ladder, routePools, depthFor, crossCheck };

/**
 * Market context for one asset, from data the read already has: Jupiter's token record, the mint account and DexScreener.
 * Nothing here changes the plan unless the owner turns on the volume cap in the browser.
 */
export function context(t, meta = {}, mint = null, ds = null) {
  // The wrapped SOL mint records no supply (SOL itself is not an SPL token), so SOL uses Jupiter's total supply.
  const onChain = mint?.supplyRaw != null && mint.supplyRaw > 0n ? Number(mint.supplyRaw) / 10 ** mint.decimals : null;
  const total = onChain ?? meta.totalSupply ?? null;
  const market = { mcapUsd: meta.mcapUsd ?? null, volume24hUsd: meta.volume24hUsd ?? null, organicVolume24hUsd: meta.organicVolume24hUsd ?? null, liquidityUsd: meta.liquidityUsd ?? null, holders: meta.holders ?? null };
  const supply = { total, source: onChain != null ? 'mint account' : total != null ? 'Jupiter token index' : null, circulating: meta.circSupply ?? null, mintAuthority: mint ? mint.mintAuthority : null, supplyFixed: mint ? mint.mintAuthority == null : meta.mintAuthorityDisabled ?? null, heldPct: total > 0 ? (t.ui / total) * 100 : null };
  let priceCheck = null;
  if (ds?.priceUsd > 0 && t.price > 0) {
    const j = judgeIntent('CRYPTO_PRICE_USD', ds.priceUsd, t.price);
    priceCheck = { jupiterUsd: t.price, dexscreenerUsd: ds.priceUsd, spreadBps: Math.round((Math.abs(ds.priceUsd - t.price) / t.price) * 10000), score: j.score, verdict: j.verdict, pool: ds.pool };
  }
  return { market, supply, priceCheck };
}

/**
 * opts.needUsd sets how far up the cost curve we measure. opts.buyer enables paid depth answers.
 * Returns assets ready for the planner plus the evidence behind every number.
 */
export async function loadTreasury(vault, opts = {}, deps = realDeps) {
  const { needUsd = 100_000, buyer = null, participation = 0.1 } = opts;
  const [solBal, holdings] = await Promise.all([deps.sol.solBalance(vault), deps.sol.tokenHoldings(vault)]);
  if (solBal > 0.05) holdings.set(deps.sol.WSOL, { mint: deps.sol.WSOL, decimals: 9, ui: (holdings.get(deps.sol.WSOL)?.ui || 0) + solBal - 0.02 });
  const mints = [...holdings.keys()].slice(0, 300);
  const prices = await deps.jup.prices(mints);
  const meta = await deps.jup.metadata([...prices.keys()].slice(0, 100)).catch(() => new Map());

  let usdc = 0;
  const cand = [];
  for (const h of holdings.values()) {
    const px = prices.get(h.mint)?.usd;
    if (!px) continue;
    const usd = h.ui * px;
    if (h.mint === jup.USDC) { usdc = usd; continue; }
    if (usd >= MIN_USD) cand.push({ ...h, price: px, usd });
  }
  cand.sort((a, b) => b.usd - a.usd);
  const top = cand.slice(0, MAX_ASSETS);
  const topMints = top.map((t) => t.mint);
  // Two batched reads for every asset at once: the mint accounts (supply, authorities) and DexScreener's price.
  const [mintAccts, dexPairs] = await Promise.all([
    deps.sol.mintInfo ? deps.sol.mintInfo(topMints).catch(() => new Map()) : new Map(),
    deps.dex?.tokensBatch ? deps.dex.tokensBatch(topMints).catch(() => new Map()) : new Map(),
  ]);
  const buy = buying();

  const assets = await runPool(top.map((t) => async () => {
    const m = meta.get(t.mint) || {};
    const anchor = Math.min(Math.max(needUsd, 5000), 2_000_000, t.usd * 0.5);
    const ctx = context(t, m, mintAccts.get(t.mint) || null, dexPairs.get(t.mint) || null);
    if (buyer && buy.has('price') && deps.crossCheck && m.symbol) {
      ctx.pricePurchases = await deps.crossCheck({ intent: 'CRYPTO_PRICE_USD', params: { symbol: m.symbol }, measured: t.price, buyer }).catch(() => null);
    }
    const base = { mint: t.mint, symbol: symbolOf(t.mint, m, dexPairs.get(t.mint)), name: m.name || '', decimals: t.decimals, valueUsd: t.usd, amount: t.ui, price: t.price, volClass: volClassOf(t.mint), maxSellFraction: 0.5, ...ctx };
    const l = await deps.ladder({ mint: t.mint, decimals: t.decimals, price: t.price, anchorUsd: anchor });
    if (!l.routable) return { ...base, status: 'no_route', curve: l.points };
    const routes = await deps.routePools(t.mint, raw(Math.min(t.usd * 0.1, anchor), t.price, t.decimals)).catch(() => []);
    const depths = [];
    for (const r of routes.filter((x) => x.share >= 0.15).slice(0, 3)) depths.push({ ...r, ...(await deps.depthFor(r.pool, { buyer: buy.has('liquidity') ? buyer : null })) });
    // A sale of s dollars puts s * share through each pool. Keep that under `participation` of what the pool holds.
    const caps = depths.filter((d) => d.trustedUsd > 0).map((d) => (d.trustedUsd * participation) / d.share);
    return { ...base, status: 'ok', curve: l.points, routes: depths, participationCapUsd: caps.length ? Math.min(...caps) : null };
  }), 2);

  const out = assets.map((r, i) => (r.ok ? r.value : { mint: top[i].mint, symbol: symbolOf(top[i].mint, meta.get(top[i].mint), dexPairs.get(top[i].mint)), valueUsd: top[i].usd, status: 'unknown', note: 'Quotes could not be fetched. Try again in a minute.' }));
  return { vault, asOf: new Date().toISOString(), usdcUsd: usdc, assets: out, totalUsd: out.reduce((t, a) => t + a.valueUsd, 0) + usdc, skipped: Math.max(0, cand.length - top.length) };
}
