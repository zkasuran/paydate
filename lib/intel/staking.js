// Staking desk: pick a Solana validator to delegate to, read the liquid staking rates and check an Ethereum validator.
// Solana validators come from Stakewiz's public list (no key), pools from Jito's public stats and Lido's public API.
import { getJson } from '../http.js';
import * as validatorMiner from '../miners/validator.js';
import { fail } from '../miners/common.js';
import { memo, intParam, numParam, boolParam } from './memo.js';

const SW = 'https://api.stakewiz.com/validators';
const JITO = 'https://kobe.mainnet.jito.network/api/v1/stake_pool_stats';
const LIDO = 'https://eth-api.lido.fi/v1/protocol/steth/apr/sma';
const round = (x, d = 2) => (x == null || !Number.isFinite(Number(x)) ? null : Math.round(Number(x) * 10 ** d) / 10 ** d);

export const loadValidators = (deps = {}) => memo('stake:sw', 120_000, async () => {
  const list = await (deps.getJson || getJson)(SW, { timeoutMs: 15000, retries: 1, maxBytes: 20_000_000 });
  if (!Array.isArray(list) || list.length < 50) throw fail('upstream_error', 'The validator list came back empty.');
  return list;
});

/** How concentrated stake is: validators needed for a third of it (the halt threshold), the top ten's share and the count. Pure. */
export function concentration(list) {
  const live = list.filter((v) => !v.delinquent);
  const total = live.reduce((s, v) => s + v.activated_stake, 0);
  const sorted = [...live].sort((a, b) => b.activated_stake - a.activated_stake);
  let cum = 0;
  let nakamoto = 0;
  for (const v of sorted) { cum += v.activated_stake; nakamoto++; if (cum > total / 3) break; }
  const top10 = sorted.slice(0, 10).reduce((s, v) => s + v.activated_stake, 0);
  return { validators: live.length, total_stake_sol: Math.round(total), nakamoto_coefficient: nakamoto, top10_share_pct: round((top10 / total) * 100), superminority: new Set(sorted.slice(0, nakamoto).map((v) => v.vote_identity)) };
}

const shape = (v, c, rank) => ({
  rank, name: v.name || `${v.vote_identity.slice(0, 6)}…`, vote_identity: v.vote_identity, identity: v.identity, commission_pct: v.commission, skip_rate_pct: round(v.skip_rate),
  delinquent: !!v.delinquent, stake_sol: Math.round(v.activated_stake), stake_share_pct: round(v.stake_weight, 3), apy_pct: round(v.total_apy ?? v.staking_apy), jito: !!v.is_jito, mev_commission_pct: v.jito_commission_bps == null ? null : v.jito_commission_bps / 100,
  version: v.version, country: v.ip_country || null, data_center: v.ip_org || null, wiz_score: round(v.wiz_score), in_superminority: c.superminority.has(v.vote_identity), website: v.website || null, explorer: `https://solscan.io/account/${v.vote_identity}`,
});

export async function solana(q, deps = {}) {
  const list = await loadValidators(deps);
  const c = concentration(list);
  const net = { validators: c.validators, total_stake_sol: c.total_stake_sol, nakamoto_coefficient: c.nakamoto_coefficient, top10_share_pct: c.top10_share_pct };
  const asOf = new Date().toISOString();
  const one = String(q.validator ?? '').trim();
  if (one) {
    const t = one.toLowerCase();
    const v = list.find((x) => x.vote_identity === one || x.identity === one) || list.find((x) => String(x.name).toLowerCase() === t) || list.find((x) => String(x.name).toLowerCase().includes(t));
    if (!v) throw fail('not_found', `No Solana validator matches ${one.slice(0, 40)}. Send its vote account, identity or name.`);
    const s = shape(v, c, v.rank);
    const flags = [];
    if (v.delinquent) flags.push('Delinquent: it is not voting.');
    if (s.skip_rate_pct > 5) flags.push(`Skips ${s.skip_rate_pct}% of its leader slots.`);
    if (s.commission_pct > 10) flags.push(`Keeps ${s.commission_pct}% commission.`);
    if (s.in_superminority) flags.push('Part of the superminority: it is one of the validators that together hold a third of the stake.');
    return { kind: 'solana-validator', validator: s, flags, network: net, as_of: asOf, source: 'Stakewiz validator list', summary: `${s.name} has ${s.stake_sol.toLocaleString('en-US')} SOL staked, ${s.commission_pct}% commission and a ${s.skip_rate_pct}% skip rate.` };
  }
  const f = { max_commission: numParam(q.max_commission, 0, 100, 10), max_skip_rate: numParam(q.max_skip_rate, 0, 100, 5), max_stake_share: numParam(q.max_stake_share, 0, 100, 1.5), jito: q.jito == null ? null : boolParam(q.jito), limit: intParam(q.limit, 1, 50, 10) };
  const pick = list.filter((v) => !v.delinquent && v.commission <= f.max_commission && (v.skip_rate ?? 0) <= f.max_skip_rate && (v.stake_weight ?? 0) <= f.max_stake_share && v.version_valid !== false && (f.jito == null || !!v.is_jito === f.jito))
    .sort((a, b) => (b.wiz_score ?? 0) - (a.wiz_score ?? 0) || a.activated_stake - b.activated_stake);
  const rows = pick.slice(0, f.limit).map((v, i) => shape(v, c, i + 1));
  return {
    kind: 'solana-validators', criteria: f, matches: pick.length, validators: rows, network: net, as_of: asOf, source: 'Stakewiz validator list (public)',
    note: 'Ranked by Stakewiz\'s public score (skip rate, vote success, commission, uptime, concentration). Validators above the stake share limit are left out so a delegation does not add to concentration.',
    summary: `${pick.length} validators pass. The best by score is ${rows[0]?.name ?? 'n/a'}. A third of Solana stake sits on ${net.nakamoto_coefficient} validators.`,
  };
}

export async function pools(deps = {}) {
  const gj = deps.getJson || getJson;
  const [jito, lido] = await Promise.allSettled([memo('stake:jito', 120_000, () => gj(JITO, { timeoutMs: 12000, retries: 1 })), memo('stake:lido', 300_000, () => gj(LIDO, { timeoutMs: 12000, retries: 1 }))]);
  const last = (a) => (Array.isArray(a) && a.length ? a[a.length - 1].data : null);
  const out = { jitosol: null, lido_steth: null };
  if (jito.status === 'fulfilled') out.jitosol = { chain: 'solana', apy_pct: round(last(jito.value.apy) * 100, 2), tvl_sol: Math.round(last(jito.value.tvl) / 1e9), validators: last(jito.value.num_validators), source: 'Jito stake pool stats' };
  if (lido.status === 'fulfilled') out.lido_steth = { chain: 'ethereum', apr_pct_7d: round(lido.value?.data?.smaApr, 2), source: 'Lido protocol API, seven day average' };
  if (!out.jitosol && !out.lido_steth) throw fail('upstream_error', 'No liquid staking rate source answered.');
  return { kind: 'pools', pools: out, as_of: new Date().toISOString(), summary: `JitoSOL ${out.jitosol ? `${out.jitosol.apy_pct}%` : 'n/a'} APY on Solana. stETH ${out.lido_steth ? `${out.lido_steth.apr_pct_7d}%` : 'n/a'} APR on Ethereum.` };
}

export async function ethereum(q, deps = {}) {
  const v = await (deps.validatorMiner || validatorMiner).answer({ validator_index: q.validator ?? q.validator_index });
  return { kind: 'ethereum-validator', validator: v, as_of: v.as_of, source: v.source, summary: v.summary };
}

export async function answer(q, deps = {}) {
  const kind = String(q.kind ?? 'solana').toLowerCase();
  if (kind === 'solana') return solana(q, deps);
  if (kind === 'pools') return pools(deps);
  if (kind === 'ethereum') return ethereum(q, deps);
  throw fail('bad_input', 'kind is solana, ethereum or pools.');
}
