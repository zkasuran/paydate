// TVL_LOOKUP_GENERAL, Solana side. Three kinds of subject:
//   a token (mint or symbol): its own trading liquidity, summed over the pools DexScreener lists, with the deepest pools
//     re-read from chain so the total is checked against reserves rather than trusted;
//   a pool address: the pool's reserves read from chain, the same reading the depth miner serves;
//   a protocol or chain name: DefiLlama's total value locked.
import * as sol from '../solana.js';
import { resolveToken } from '../tokens.js';
import * as dex from '../dexscreener.js';
import * as llama from '../llama.js';
import { measurePool } from '../measure.js';
import { fail, round, spreadBps, usd, solscan } from './common.js';

export const intent = 'TVL_LOOKUP_GENERAL';

const TOKEN_CUE = /(^\$)|\b(token|coin|liquidity|pools?|dex)\b/i;

async function tokenLiquidity(t, input, deps) {
  const pairs = await deps.dex.tokenPairs(t.mint);
  const ds = dex.summarizePairs(t.mint, pairs);
  if (!(ds.liquidityUsd > 0)) throw fail('no_pools', 'No DEX pool with liquidity was found for this token.');
  const top = pairs.filter((p) => p.liquidityUsd > 0).slice(0, 3);
  const checks = [];
  for (const p of top) {
    try {
      const m = await deps.measurePool(p.pool);
      checks.push({ pool: p.pool, venue: m.venue, indexed_usd: round(p.liquidityUsd, 2), measured_usd: round(m.liquidity_usd, 2), difference_bps: spreadBps(p.liquidityUsd, m.liquidity_usd) });
    } catch (e) { checks.push({ pool: p.pool, venue: p.venue, indexed_usd: round(p.liquidityUsd, 2), measured_usd: null, note: e.code === 'unsupported_venue' ? 'venue not readable from chain' : 'chain read failed' }); }
  }
  const measured = checks.filter((c) => c.measured_usd != null);
  const agree = measured.filter((c) => c.difference_bps <= 500).length;
  const measuredShare = measured.reduce((s, c) => s + c.indexed_usd, 0) / ds.liquidityUsd;
  return {
    protocol_or_chain: `${t.symbol || t.mint} token liquidity on Solana DEXes`, kind: 'token', token_mint: t.mint, token_symbol: t.symbol || null, chain: 'solana',
    tvl_usd: round(ds.liquidityUsd, 2), chain_tvl_usd: round(ds.liquidityUsd, 2), pools_counted: ds.pools, list_capped: ds.capped,
    jupiter_liquidity_usd: round(t.liquidityUsd, 2),
    pools: pairs.slice(0, 5).map((p) => ({ pool: p.pool, venue: p.venue, pair: `${p.baseSymbol}/${p.quoteSymbol}`, liquidity_usd: round(p.liquidityUsd, 2) })),
    chain_checks: checks, as_of: new Date().toISOString(),
    confidence: measured.length && agree === measured.length ? 0.93 : measured.length ? 0.75 : 0.7,
    source: 'DexScreener pool index, deepest pools re-read from Solana vaults', explorer: solscan('token', t.mint),
    summary: `${t.symbol || 'The token'} has about ${usd(ds.liquidityUsd)} of DEX liquidity across ${ds.pools} Solana pools${ds.capped ? ' (the index lists 30 at most, so this is a floor)' : ''}. ${measured.length ? `${agree} of ${measured.length} of the deepest pools match their on-chain reserves within 5%, covering ${(measuredShare * 100).toFixed(0)}% of the total.` : 'None of the deepest pools could be read from chain.'}`,
  };
}

export async function answer(q, deps = { sol, resolveToken, dex, llama, measurePool }) {
  const input = String(q.protocol ?? q.pool ?? q.token ?? q.query ?? '').trim();
  if (!input) throw fail('bad_input', 'Send a Solana token, a pool address, or a protocol name such as kamino.');
  if (input.length > 120) throw fail('bad_input', 'That subject is too long.');
  const asOf = new Date().toISOString();

  const addr = input.match(/[1-9A-HJ-NP-Za-km-z]{32,44}/)?.[0];
  if (addr && sol.ADDRESS.test(addr)) {
    const [acct] = await deps.sol.parsedAccounts([addr]);
    if (!acct) throw fail('not_found', 'No account with that address on Solana.');
    if (acct.data?.parsed?.type === 'mint') return tokenLiquidity(await deps.resolveToken(addr), input, deps);
    const m = await deps.measurePool(addr);
    return {
      protocol_or_chain: `${m.venue} pool ${addr}`, kind: 'pool', pool: addr, venue: m.venue, chain: 'solana', tvl_usd: round(m.liquidity_usd, 2), chain_tvl_usd: round(m.liquidity_usd, 2),
      sides: m.sides.map((s) => ({ mint: s.mint, amount: s.amount, usd: round(s.usd, 2) })), slot: m.slot, as_of: m.as_of, confidence: m.method === 'layout' ? 0.97 : 0.9,
      source: 'Solana RPC vault balances, priced by Jupiter', explorer: solscan('account', addr),
      summary: `${m.venue} pool ${addr.slice(0, 6)}… holds ${usd(m.liquidity_usd)} across both sides at slot ${m.slot}.`,
    };
  }
  if (/^0x[0-9a-fA-F]{40}$/.test(input)) throw fail('unsupported_chain', 'That is an EVM address. This miner answers for Solana tokens and pools, and for protocols by name.', { supported_chains: ['solana'] });

  if (/^solana(\s+(chain|network|blockchain|defi))?$/i.test(input)) {
    const c = await deps.llama.chainTvl('Solana');
    if (!c) throw fail('upstream_error', 'DefiLlama did not return a figure for Solana.');
    return { protocol_or_chain: 'Solana', kind: 'chain', chain: 'solana', tvl_usd: round(c.tvlUsd, 2), chain_tvl_usd: round(c.tvlUsd, 2), as_of: asOf, confidence: 0.9, source: 'DefiLlama chain TVL', summary: `DefiLlama puts the value locked on Solana at ${usd(c.tvlUsd)}.` };
  }

  // A token cue or a $ prefix means the caller wants the token's own liquidity. Otherwise try a protocol first.
  if (!TOKEN_CUE.test(input)) {
    const slug = llama.slugify(input.replace(/\b(protocol|tvl|total value locked|on solana)\b/gi, ''));
    if (slug.length >= 2) {
      const tvl = await deps.llama.protocolTvl(slug);
      if (tvl != null) return { protocol_or_chain: slug, kind: 'protocol', protocol: slug, tvl_usd: round(tvl, 2), chain_tvl_usd: null, as_of: asOf, confidence: 0.9, source: `DefiLlama protocol TVL (https://defillama.com/protocol/${slug})`, summary: `DefiLlama puts the value locked in ${slug} at ${usd(tvl)}.` };
    }
  }
  const bare = input.replace(/\b(token|coin|liquidity|pools?|dex|tvl|total value locked)\b/gi, ' ').replace(/\s+/g, ' ').trim() || input;
  const t = await deps.resolveToken(bare, { requireVerified: true, nativeOnly: true });
  return tokenLiquidity(t, input, deps);
}
