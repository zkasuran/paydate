// Stablecoin watch: what a treasury should know about the dollar token it pays in. Price against the peg, supply and where it sits, and
// for tokens on the Paydate list a direct chain read of the supply and the issuer's pause switch. Index data is DefiLlama's stablecoin
// API (no key). The chain read is independent of it, so a disagreement between the two is itself a finding.
import { getJson } from '../http.js';
import * as evm from '../evm.js';
import { lookup, TOKENS } from '../evm-tokens.js';
import { fail } from '../miners/common.js';
import { memo, intParam } from './memo.js';

const URL_LIST = 'https://stablecoins.llama.fi/stablecoins?includePrices=true';
/** DefiLlama's names for the chains Paydate reads. */
export const LLAMA_CHAIN = { ethereum: 'Ethereum', base: 'Base', arbitrum: 'Arbitrum', optimism: 'OP Mainnet', polygon: 'Polygon', avalanche: 'Avalanche', bsc: 'BSC' };
export const PEG = { onPegBps: 30, watchBps: 100 };

const usd = (o) => Number(o?.peggedUSD ?? o?.current?.peggedUSD ?? Object.values(o || {})[0] ?? 0) || 0;
const pctChange = (now, before) => (before > 0 ? Math.round(((now - before) / before) * 10000) / 100 : null);
const round2 = (x) => (x == null || !Number.isFinite(x) ? null : Math.round(x * 100) / 100);

/** How far the price is from one dollar, in basis points, and what that means. Null for tokens pegged to another currency. */
export function pegStatus(price, pegType) {
  if (pegType !== 'peggedUSD' || !Number.isFinite(price) || price <= 0) return { deviation_bps: null, peg_status: pegType && pegType !== 'peggedUSD' ? 'not_usd' : 'unpriced' };
  const bps = Math.round((price - 1) * 10000);
  const a = Math.abs(bps);
  return { deviation_bps: bps, peg_status: a <= PEG.onPegBps ? 'on_peg' : a <= PEG.watchBps ? 'watch' : 'off_peg' };
}

const row = (a) => {
  const circ = usd(a.circulating);
  return {
    symbol: a.symbol, name: a.name, price_usd: Number.isFinite(a.price) ? a.price : null, ...pegStatus(a.price, a.pegType), peg_type: a.pegType, mechanism: a.pegMechanism || null,
    circulating_usd: Math.round(circ), change_7d_pct: pctChange(circ, usd(a.circulatingPrevWeek)), change_30d_pct: pctChange(circ, usd(a.circulatingPrevMonth)), chains: a.chains?.length ?? null,
  };
};

export const loadList = (deps = {}) => memo('stable:list', 60_000, async () => {
  const j = await (deps.getJson || getJson)(URL_LIST, { timeoutMs: 15000, retries: 1, maxBytes: 20_000_000 });
  if (!Array.isArray(j?.peggedAssets) || !j.peggedAssets.length) throw fail('upstream_error', 'The stablecoin index returned no assets.');
  return j.peggedAssets;
});

function find(list, input) {
  const t = String(input).trim().toLowerCase().replace(/^\$/, '');
  const hits = list.filter((a) => String(a.symbol).toLowerCase() === t || String(a.id) === t || String(a.name).toLowerCase() === t || String(a.gecko_id || '').toLowerCase() === t);
  return hits.sort((a, b) => usd(b.circulating) - usd(a.circulating))[0] || null;
}

/** The chain read: total supply and the issuer's pause switch for the token's Ethereum (or first listed) contract. Null when the token is not on the list. */
async function onchain(symbol, a, deps) {
  const e = deps.evm || evm;
  const sym = String(symbol).toUpperCase();
  const chain = TOKENS.ethereum[sym] ? 'ethereum' : Object.keys(TOKENS).find((c) => TOKENS[c][sym]);
  if (!chain) return null;
  const t = lookup(chain, sym);
  try {
    const [info, paused] = await Promise.all([e.erc20Info(chain, t.address), e.contractCall(chain, t.address, e.SEL.paused).catch(() => null)]);
    const supply = Number(e.formatUnits(info.supply, info.decimals));
    const indexed = usd(a.chainCirculating?.[LLAMA_CHAIN[chain]]);
    const diff = indexed > 0 ? Math.round(((supply - indexed) / indexed) * 10000) : null;
    return {
      chain, token_address: t.address, total_supply: Math.round(supply), index_supply: Math.round(indexed), difference_bps: diff, block: info.block,
      note: 'total_supply is what the contract reports. The index figure leaves out tokens locked in bridges and held by the issuer, so it is usually lower.',
      issuer_paused: paused?.data && paused.data !== '0x' ? BigInt(paused.data) !== 0n : null, explorer: e.explorer(chain, 'token', t.address),
    };
  } catch { return { chain, token_address: t.address, error: 'The chain could not be read just now.' }; }
}

export async function answer(q, deps = {}) {
  const list = await loadList(deps);
  const asset = String(q.asset ?? q.symbol ?? '').trim();
  const asOf = new Date().toISOString();
  if (!asset) {
    const limit = intParam(q.limit, 1, 50, 15);
    const rows = list.map(row).sort((a, b) => b.circulating_usd - a.circulating_usd).slice(0, limit);
    return {
      kind: 'board', count: rows.length, assets_indexed: list.length, total_circulating_usd: Math.round(list.reduce((s, a) => s + usd(a.circulating), 0)), peg_thresholds_bps: PEG,
      stablecoins: rows, as_of: asOf, source: 'DefiLlama stablecoins API', summary: `${rows.length} largest stablecoins by supply. ${rows.filter((r) => r.peg_status === 'off_peg').length} off peg by more than ${PEG.watchBps} bps.`,
    };
  }
  const a = find(list, asset);
  if (!a) throw fail('not_found', `No stablecoin called ${asset.slice(0, 30)} in the index. Try USDC, USDT, DAI or PYUSD.`);
  const r = row(a);
  const now = usd(a.circulating);
  const chains = Object.entries(a.chainCirculating || {}).map(([chain, v]) => ({ chain, circulating_usd: Math.round(usd(v)), prev_week_usd: usd(v.circulatingPrevWeek) })).filter((c) => c.circulating_usd > 0)
    .sort((x, y) => y.circulating_usd - x.circulating_usd).slice(0, 8).map((c) => ({ chain: c.chain, circulating_usd: c.circulating_usd, share_pct: round2((c.circulating_usd / now) * 100), change_7d_pct: pctChange(c.circulating_usd, c.prev_week_usd) }));
  const oc = await onchain(a.symbol, a, deps);
  const flags = [];
  if (r.peg_status === 'off_peg') flags.push(`Trades ${Math.abs(r.deviation_bps)} bps ${r.deviation_bps < 0 ? 'under' : 'over'} one dollar.`);
  else if (r.peg_status === 'watch') flags.push(`Trades ${Math.abs(r.deviation_bps)} bps from one dollar, outside the ${PEG.onPegBps} bps band.`);
  if (r.change_30d_pct != null && r.change_30d_pct <= -10) flags.push(`Supply fell ${Math.abs(r.change_30d_pct)}% in 30 days.`);
  if (chains[0] && chains[0].share_pct >= 70) flags.push(`${chains[0].share_pct}% of the supply sits on ${chains[0].chain}.`);
  if (r.mechanism && r.mechanism !== 'fiat-backed') flags.push(`Backed by ${r.mechanism}, not by cash and treasuries.`);
  if (oc?.issuer_paused === true) flags.push('The issuer has paused transfers.');
  // The chain's total supply is normally higher than the index's: the index leaves out tokens locked in bridges and held by the issuer, so they are not counted twice.
  // Only an index figure above the chain's total is a finding.
  if (oc?.difference_bps != null && oc.difference_bps < -50) flags.push(`The index counts ${Math.abs(oc.difference_bps)} bps more ${oc.chain} supply than the contract reports.`);
  return {
    kind: 'asset', ...r, id: a.id, top_chains: chains, onchain: oc, flags,
    as_of: asOf, source: 'DefiLlama stablecoins API' + (oc && !oc.error ? ' and EVM JSON-RPC totalSupply and paused()' : ''),
    summary: `${r.symbol} trades at $${r.price_usd == null ? 'n/a' : r.price_usd.toFixed(4)} (${r.peg_status.replace('_', ' ')}), supply ${r.circulating_usd >= 1e9 ? `$${(r.circulating_usd / 1e9).toFixed(2)}B` : `$${Math.round(r.circulating_usd / 1e6)}M`}.${flags.length ? ` ${flags.length} thing${flags.length === 1 ? '' : 's'} to know.` : ' Nothing unusual.'}`,
  };
}
