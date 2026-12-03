// TVL_LOOKUP_GENERAL. The subject can be a whole question or just a name. Six kinds of subject:
//   a protocol or a protocol family (Aave, Morpho Blue, THORChain DEX, Balancer): DefiLlama's value locked, with the name matched against every
//     protocol DefiLlama lists (exact name, then whole words, then spelling) and a family such as Aave or Balancer summed over its versions;
//   a protocol on one chain ("Uniswap V3 on Arbitrum"): the value it holds on that chain, next to its total;
//   a chain name (Solana, Ethereum, Base, BNB Chain...): DefiLlama's value locked on that chain;
//   a category (Dexs, Lending, Liquid Staking...) or DeFi as a whole: the sum DefiLlama lists;
//   a Solana token (mint or symbol): its own trading liquidity, summed over the pools DexScreener lists, with the deepest pools re-read from chain;
//   a Solana pool address: the pool's reserves read from chain, the same reading the depth miner serves.
// Every answer is one plain sentence first (name, figure, category, main chain, change, source, time) and the fields behind it.
import * as sol from '../solana.js';
import { resolveToken } from '../tokens.js';
import * as dex from '../dexscreener.js';
import * as llama from '../llama.js';
import { measurePool } from '../measure.js';
import { fail, round, spreadBps, usd, solscan } from './common.js';

export const intent = 'TVL_LOOKUP_GENERAL';

const TOKEN_CUE = /(^\$)|\b(token|coin|liquidity|pools?)\b/i;
const MULTI = /^(multi[- ]?chain|all chains?|every chain|any chain|across all chains?|all)$/i;
const DEFI_TOTAL = /^(defi|all defi|total defi|all of defi|the whole of defi|decentralized finance|total|everything|defillama|total tvl|overall)$/i;

/** Compact dollars for a sentence: $9.52 billion, $236.1 million, $54,321. */
export function dollars(x) {
  if (x == null || !Number.isFinite(x)) return 'n/a';
  const a = Math.abs(x);
  if (a >= 1e12) return `$${(x / 1e12).toFixed(2)} trillion`;
  if (a >= 1e9) return `$${(x / 1e9).toFixed(2)} billion`;
  if (a >= 1e6) return `$${(x / 1e6).toFixed(a >= 1e8 ? 1 : 2)} million`;
  return `$${Math.round(x).toLocaleString('en-US')}`;
}
const full = (x) => `$${Math.round(x).toLocaleString('en-US')}`;
const pct = (x) => (x == null || !Number.isFinite(x) ? null : `${x > 0 ? '+' : ''}${x.toFixed(Math.abs(x) >= 10 ? 1 : 2)}%`);

// The shapes a TVL question takes. Each captures the name of the thing asked about.
const ASKS = [
  /\b(?:total value locked|tvl)(?: \(tvl\))? (?:of|for|in|on) (?:the )?(?:protocol )?(.+?)(?: right now| today| currently| at the moment| now| according to defi ?llama)?[?.!]*$/i,
  /^(?:give me|show me|tell me|what is|what's|get)(?: the)? (?:current |latest |live )?(?:tvl|total value locked)(?: of| for| in)? (?:the )?(?:protocol )?(.+?)[?.!]*$/i,
  /^(.+?): how much (?:value|capital|money) is (?:locked|deposited)/i,
  /\bwhat chain is (.+?) (?:mainly|mostly|primarily) on\b/i,
  /\bhow much (?:tvl|value|capital|money) (?:does|is (?:locked|deposited) in) (.+?)(?: have| hold| contracts)?(?: today| right now| currently| now)?(?:,? according to .+)?[?.!]*$/i,
  /\bhow (?:big|large) is (.+?) in (?:deposits|tvl|value locked)\b/i,
  /\bhow much (?:capital|value|money) sits in (.+?) (?:contracts|at the moment|right now|today)\b/i,
  /\bis (.+?) still a (?:large|big|major) protocol\b/i,
  /\bhow (?:large|big) is (?:the )?(.+?) (?:protocol|ecosystem)\b/i,
];

/**
 * The name inside a question, and a chain when one is named after "on" or "in".
 * "What is the total value locked in SUNSwap V2 right now?" -> SUNSwap V2.  "Uniswap V3 on Arbitrum" -> Uniswap V3 and Arbitrum.
 */
export function parseSubject(raw, chainWords = new Set()) {
  let t = String(raw ?? '').normalize('NFKC').replace(/\s+/g, ' ').trim();
  // A leading context sentence ("Support ticket: ...", "Need this for an audit. ...") is dropped when a question follows it.
  for (const re of ASKS) {
    const m = re.exec(t);
    if (m && m[1]) { t = m[1].trim(); break; }
  }
  t = t.replace(/^[\s"'`$]+|[\s"'`.?!,;:]+$/g, '').replace(/^(?:the )?protocol /i, '').trim();
  let chain = null;
  const on = /^(.+?)(?:,)? (?:on|in|across|within) (?:the )?(.+?)(?: chain| network| mainnet)?$/i.exec(t);
  if (on && (MULTI.test(on[2].trim()) || chainWords.has(on[2].trim().toLowerCase()))) { chain = on[2].trim(); t = on[1].trim(); }
  else {
    const par = /^(.+?) \((.+?)\)$/.exec(t);
    if (par && (MULTI.test(par[2].trim()) || chainWords.has(par[2].trim().toLowerCase()))) { chain = par[2].trim(); t = par[1].trim(); }
  }
  return { entity: t, chain: chain && !MULTI.test(chain) ? chain : null, multi: !!chain && MULTI.test(chain) };
}

/** Names DefiLlama calls its chains, lower case, for reading "on <chain>". */
async function chainWordSet(deps) {
  try {
    const dir = await deps.llama.directory();
    const set = new Set();
    for (const it of dir.items) for (const c of it.chainNames) set.add(String(c).toLowerCase());
    for (const a of ['bnb chain', 'bnb smart chain', 'binance smart chain', 'polygon pos', 'arbitrum one', 'op mainnet', 'optimism', 'avalanche', 'ethereum mainnet', 'bsc', 'xdai', 'gnosis']) set.add(a);
    return set;
  } catch { return new Set(['ethereum', 'solana', 'base', 'arbitrum', 'optimism', 'polygon', 'bsc', 'avalanche', 'bnb chain']); }
}

/** DefiLlama spells some chains differently from the way people write them. */
const CHAIN_NAME = { 'bnb chain': 'BSC', 'bnb smart chain': 'BSC', 'binance smart chain': 'BSC', bsc: 'BSC', binance: 'BSC', 'polygon pos': 'Polygon', matic: 'Polygon', 'arbitrum one': 'Arbitrum', 'op mainnet': 'OP Mainnet', optimism: 'OP Mainnet', op: 'OP Mainnet', avax: 'Avalanche', 'ethereum mainnet': 'Ethereum', eth: 'Ethereum', xdai: 'xDai', gnosis: 'xDai', 'hyperliquid': 'Hyperliquid L1' };
function chainKey(entry, chain) {
  const want = String(chain).trim().toLowerCase();
  const alias = CHAIN_NAME[want];
  return Object.keys(entry.chains || {}).find((k) => k.toLowerCase() === want || (alias && k.toLowerCase() === alias.toLowerCase())) || null;
}

function protocolAnswer(entry, how, p, asOf) {
  const chains = llama.chainBreakdown(entry);
  const total = entry.tvl;
  const main = chains[0] || null;
  const wanted = p.chain ? chainKey(entry, p.chain) : null;
  const chainTvl = wanted ? entry.chains[wanted] : null;
  const shown = chainTvl != null ? chainTvl : total;
  const top3 = chains.slice(0, 3);
  const parts = [];
  if (p.chain && wanted) parts.push(`${entry.name} has about ${dollars(chainTvl)} locked on ${wanted} (${full(chainTvl)}), out of ${dollars(total)} across all chains, according to DefiLlama, read ${asOf}.`);
  else if (p.chain) parts.push(`DefiLlama lists no value locked for ${entry.name} on ${p.chain}. Its total across all chains is ${dollars(total)} (${full(total)}), read ${asOf}.`);
  else if (total > 0) parts.push(`${entry.name} has about ${dollars(total)} locked (TVL ${full(total)}), according to DefiLlama, read ${asOf}.`);
  else parts.push(`DefiLlama lists ${entry.name} with no value locked right now (TVL $0), read ${asOf}.`);
  if (entry.category) parts.push(`It is listed under ${entry.category}${main && total > 0 ? ` and is mainly on ${main.chain} (${dollars(main.tvl)}, ${Math.round((main.tvl / total) * 100)}% of the total)` : ''}.`);
  if (top3.length > 1) parts.push(`Largest chains: ${top3.map((c) => `${c.chain} ${dollars(c.tvl)}`).join(', ')}.`);
  const d1 = pct(entry.change1d);
  const d7 = pct(entry.change7d);
  if (d1 || d7) parts.push(`TVL changed ${[d1 && `${d1} over 1 day`, d7 && `${d7} over 7 days`].filter(Boolean).join(' and ')}.`);
  if (entry.kind === 'parent') {
    const kids = [...entry.children].sort((a, b) => b.tvl - a.tvl).slice(0, 3);
    parts.push(`This is the family total over ${entry.children.length} listing${entry.children.length === 1 ? '' : 's'}: ${kids.map((k) => `${k.name} ${dollars(k.tvl)}`).join(', ')}${entry.children.length > 3 ? ' and others' : ''}.`);
  }
  if (how === 'renamed' || how === 'alias' || how === 'described-as') parts.push(`DefiLlama now lists this protocol as ${entry.name}.`);
  if (how === 'spelling' || how === 'family') parts.push(`The name was matched to ${entry.name}, the closest protocol DefiLlama lists.`);
  const text = parts.join(' ');
  const exactish = ['exact', 'compact', 'alias', 'renamed', 'whole-words'].includes(how);
  return {
    protocol_or_chain: entry.name, kind: 'protocol', listing: entry.kind === 'parent' ? 'family' : 'single', protocol: entry.slug, category: entry.category,
    tvl_usd: round(shown, 2), chain_tvl_usd: chainTvl != null ? round(chainTvl, 2) : null, protocol_total_tvl_usd: round(total, 2),
    chain: wanted || null, main_chain: main?.chain || null, largest_chains: top3.map((c) => ({ chain: c.chain, tvl_usd: round(c.tvl, 2) })),
    change_1d_pct: entry.change1d == null ? null : round(entry.change1d, 2), change_7d_pct: entry.change7d == null ? null : round(entry.change7d, 2),
    tvl_formatted: dollars(shown), matched_by: how, as_of: asOf, confidence: exactish ? 0.95 : 0.8,
    source: `DefiLlama protocol TVL (https://defillama.com/protocol/${entry.slug})`, url: `https://defillama.com/protocol/${entry.slug}`,
    answer: text, summary: text,
  };
}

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
  const text = `${t.symbol || 'The token'} has about ${usd(ds.liquidityUsd)} of DEX liquidity across ${ds.pools} Solana pools${ds.capped ? ' (the index lists 30 at most, so this is a floor)' : ''}. ${measured.length ? `${agree} of ${measured.length} of the deepest pools match their on-chain reserves within 5%, covering ${(measuredShare * 100).toFixed(0)}% of the total.` : 'None of the deepest pools could be read from chain.'}`;
  return {
    protocol_or_chain: `${t.symbol || t.mint} token liquidity on Solana DEXes`, kind: 'token', token_mint: t.mint, token_symbol: t.symbol || null, chain: 'solana',
    tvl_usd: round(ds.liquidityUsd, 2), chain_tvl_usd: round(ds.liquidityUsd, 2), pools_counted: ds.pools, list_capped: ds.capped,
    jupiter_liquidity_usd: round(t.liquidityUsd, 2),
    pools: pairs.slice(0, 5).map((p) => ({ pool: p.pool, venue: p.venue, pair: `${p.baseSymbol}/${p.quoteSymbol}`, liquidity_usd: round(p.liquidityUsd, 2) })),
    chain_checks: checks, as_of: new Date().toISOString(),
    confidence: measured.length && agree === measured.length ? 0.93 : measured.length ? 0.75 : 0.7,
    source: 'DexScreener pool index, deepest pools re-read from Solana vaults', explorer: solscan('token', t.mint),
    answer: text, summary: text,
  };
}

/** The answer from DefiLlama's data for a parsed subject, or null when DefiLlama has nothing by that name. */
async function fromDefiLlama(p, deps, asOf, { exactOnly = false } = {}) {
  const L = deps.llama;
  const name = p.entity;
  if (!name) return null;
  if (!p.chain && !exactOnly && !DEFI_TOTAL.test(name)) {
    const c = await L.chainTvl(L.stripNoise(name.replace(/\bon solana\b/gi, ' '))).catch(() => null);
    if (c && c.tvlUsd > 0) {
      const text = `${c.name} has about ${dollars(c.tvlUsd)} locked (${full(c.tvlUsd)}) across all of its protocols, according to DefiLlama chain TVL, read ${asOf}.${c.name === 'Solana' ? '' : ' This is the chain total, not one protocol.'}`;
      return { protocol_or_chain: c.name, kind: 'chain', chain: L.slugify(c.name), tvl_usd: round(c.tvlUsd, 2), chain_tvl_usd: round(c.tvlUsd, 2), tvl_formatted: dollars(c.tvlUsd), as_of: asOf, confidence: 0.92, source: 'DefiLlama chain TVL', url: `https://defillama.com/chain/${c.name}`, answer: text, summary: text };
    }
  }
  if (DEFI_TOTAL.test(name) && L.totalTvl) {
    const t = await L.totalTvl().catch(() => null);
    if (t) {
      const d = pct(t.change1d);
      const text = `All of DeFi has about ${dollars(t.tvlUsd)} locked (${full(t.tvlUsd)}), according to DefiLlama's total TVL on ${t.date}${d ? `, ${d} over 1 day` : ''}. Read ${asOf}.`;
      return { protocol_or_chain: 'DeFi (all chains)', kind: 'total', tvl_usd: round(t.tvlUsd, 2), chain_tvl_usd: null, change_1d_pct: t.change1d == null ? null : round(t.change1d, 2), tvl_formatted: dollars(t.tvlUsd), as_of: asOf, confidence: 0.9, source: 'DefiLlama total TVL', url: 'https://defillama.com/', answer: text, summary: text };
    }
  }
  const dir = await L.directory();
  const hits = L.match(dir, name).filter((h) => !exactOnly || h.how === 'exact' || h.how === 'compact');
  if (hits.length) return protocolAnswer(hits[0].entry, hits[0].how, p, asOf);
  if (!exactOnly && L.categoryTvl) {
    const cat = await L.categoryTvl(name, dir).catch(() => null);
    if (cat) {
      const text = `The ${cat.name} category holds about ${dollars(cat.tvlUsd)} locked (${full(cat.tvlUsd)}) across ${cat.protocols.toLocaleString('en-US')} protocols on DefiLlama. The largest are ${cat.top.map((t) => `${t.name} ${dollars(t.tvl)}`).join(', ')}. Read ${asOf}.`;
      return { protocol_or_chain: `${cat.name} (category)`, kind: 'category', category: cat.name, tvl_usd: round(cat.tvlUsd, 2), chain_tvl_usd: null, protocols_counted: cat.protocols, tvl_formatted: dollars(cat.tvlUsd), as_of: asOf, confidence: 0.85, source: 'DefiLlama protocol list, summed by category', url: 'https://defillama.com/categories', answer: text, summary: text };
    }
  }
  return null;
}

/** When the protocol directory cannot be read, the slug route still answers for a name that is DefiLlama's own slug. */
async function legacy(p, deps, asOf) {
  const slug = deps.llama.slugify(p.entity);
  if (slug.length < 2) return null;
  const v = await deps.llama.protocolTvl(slug);
  if (v == null) return null;
  const text = `${p.entity} has about ${dollars(v)} locked (${full(v)}), according to DefiLlama, read ${asOf}.`;
  return { protocol_or_chain: p.entity, kind: 'protocol', protocol: slug, tvl_usd: round(v, 2), chain_tvl_usd: null, tvl_formatted: dollars(v), as_of: asOf, confidence: 0.85, source: `DefiLlama protocol TVL (https://defillama.com/protocol/${slug})`, answer: text, summary: text };
}

export async function answer(q, deps = { sol, resolveToken, dex, llama, measurePool }) {
  const named = String(q.protocol ?? q.pool ?? q.token ?? q.query ?? q.name ?? '').trim();
  const asked = String(q.question ?? '').trim();
  // The question as written carries what the name alone cannot, such as a chain after "on". It is used when it contains the name.
  const raw = !named ? asked : asked && asked.toLowerCase().includes(named.toLowerCase()) ? asked : named;
  if (!raw) throw fail('bad_input', 'Send a protocol name such as kamino, a chain, a Solana token or a pool address.');
  if (raw.length > 300) throw fail('bad_input', 'That subject is too long.');
  const asOf = new Date().toISOString();

  const addr = raw.match(/[1-9A-HJ-NP-Za-km-z]{32,44}/)?.[0];
  if (addr && deps.sol.ADDRESS.test(addr)) {
    const [acct] = await deps.sol.parsedAccounts([addr]);
    if (!acct) throw fail('not_found', 'No account with that address on Solana.');
    if (acct.data?.parsed?.type === 'mint') return tokenLiquidity(await deps.resolveToken(addr), raw, deps);
    const m = await deps.measurePool(addr);
    const text = `${m.venue} pool ${addr.slice(0, 6)}… holds ${usd(m.liquidity_usd)} across both sides at slot ${m.slot}.`;
    return {
      protocol_or_chain: `${m.venue} pool ${addr}`, kind: 'pool', pool: addr, venue: m.venue, chain: 'solana', tvl_usd: round(m.liquidity_usd, 2), chain_tvl_usd: round(m.liquidity_usd, 2),
      sides: m.sides.map((s) => ({ mint: s.mint, amount: s.amount, usd: round(s.usd, 2) })), slot: m.slot, as_of: m.as_of, confidence: m.method === 'layout' ? 0.97 : 0.9,
      source: 'Solana RPC vault balances, priced by Jupiter', explorer: solscan('account', addr), answer: text, summary: text,
    };
  }
  if (/^0x[0-9a-fA-F]{40}$/.test(raw)) throw fail('unsupported_chain', 'That is an EVM address. This miner answers for protocols, chains and categories on DefiLlama, and for Solana tokens and pools.', { supported_chains: ['solana'] });

  const p = parseSubject(raw, await chainWordSet(deps));
  // A word such as "token", "coin", "liquidity" or "pool", or a $ sign, points at a Solana token. The one exception is a name DefiLlama lists exactly ("Fluid DEX").
  const cue = TOKEN_CUE.test(raw);
  const bare = p.entity.replace(/\b(token|coin|liquidity|pools?|tvl|total value locked)\b/gi, ' ').replace(/\s+/g, ' ').trim() || p.entity;
  let hit = null;
  try {
    hit = await fromDefiLlama(p, deps, asOf, { exactOnly: cue });
    if (!hit && cue && bare !== p.entity) hit = await fromDefiLlama({ ...p, entity: bare }, deps, asOf, { exactOnly: true });
  } catch (e) {
    if (!cue) hit = await legacy(p, deps, asOf).catch(() => null);
    if (!hit && !cue) throw e;
  }
  if (hit) return hit;

  let t;
  try { t = await deps.resolveToken(bare, { requireVerified: true, nativeOnly: true }); }
  catch (e) {
    if (e.code === 'unknown_token' || e.code === 'unsupported_chain' || e.code === 'bad_input') throw fail('not_found', `DefiLlama lists no protocol, chain or category named "${p.entity.slice(0, 60)}", and no verified Solana token has that symbol. Send the protocol name as DefiLlama spells it, a chain, or a Solana mint address.`);
    throw e;
  }
  return tokenLiquidity(t, raw, deps);
}
