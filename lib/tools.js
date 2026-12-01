// The tool list agents see: the same capabilities as the miners and the intelligence modules, described once and used by the hosted
// MCP server (api/mcp.js), the local stdio server (mcp/server.mjs) and the OpenAPI file (scripts/build-openapi.mjs).
import { CAPABILITIES } from '../web/js/catalog.js';
import { MODULES } from './miners/index.js';
import { INTEL } from './intel/index.js';

const TYPES = { validator_index: 'integer', limit: 'integer', recipients: 'integer', amount: 'number', max_commission: 'number', max_skip_rate: 'number', max_stake_share: 'number', jito: 'boolean' };

const schema = (params) => ({
  type: 'object',
  properties: Object.fromEntries(params.map((p) => [p.name, { type: TYPES[p.name] || 'string', description: p.hint }])),
  required: params.filter((p) => p.required).map((p) => p.name),
  additionalProperties: false,
});

const MINER_TOOLS = {
  liquidity: 'pool_liquidity', balance: 'wallet_balance', tx: 'transaction_lookup', supply: 'token_supply', market: 'market_data',
  'token-liquidity': 'token_liquidity', price: 'token_price', gas: 'gas_price', 'onchain-metric': 'balance_at_block', validator: 'ethereum_validator',
};

/** Tools that call a miner module. A Solana-only miner is called with chain solana. */
const minerTools = CAPABILITIES.map((c) => ({
  name: MINER_TOOLS[c.name], title: c.title, description: `${c.blurb} Telegraph intent ${c.intent}. ${c.use}`, kind: 'miner', capability: c.name, path: `/api/miner${c.path}`, intent: c.intent,
  // The chain is optional for an agent: Solana when the address says so, Ethereum otherwise. It is only left out for the Solana-only miners.
  inputSchema: schema(c.params.filter((p) => p.name !== 'chain' || c.chains !== 'solana').map((p) => ({ ...p, required: p.required && p.name !== 'chain' }))),
  fixed: c.chains === 'solana' && c.params.some((p) => p.name === 'chain') ? { chain: 'solana' } : {},
  run: (args) => MODULES[c.name].answer({ ...(c.chains === 'solana' && c.params.some((p) => p.name === 'chain') ? { chain: 'solana' } : {}), ...args }),
  readOnly: true,
}));

const intelTool = (name, tool, title, description, fixed, params) => ({
  name: tool, title, description, kind: 'intel', module: name, path: `/api/intel/${name}`, inputSchema: schema(params), fixed,
  run: (args) => INTEL[name].run({ ...fixed, ...args }), readOnly: true,
});
const P = (module, ...names) => INTEL[module].params.filter((p) => names.includes(p.name));

const intelTools = [
  intelTool('stable', 'stablecoin_watch', 'Stablecoin watch', `${INTEL.stable.blurb} Pass an asset for one token, nothing for the board.`, {}, INTEL.stable.params),
  intelTool('staking', 'solana_validators', 'Solana validators', 'Solana validators ranked for a delegation by Stakewiz score, filtered by commission, skip rate and share of all stake. Pass validator to look one up by name, vote account or identity.', { kind: 'solana' }, P('staking', 'validator', 'max_commission', 'max_skip_rate', 'max_stake_share', 'jito', 'limit')),
  intelTool('staking', 'liquid_staking_rates', 'Liquid staking rates', 'JitoSOL APY on Solana and Lido stETH APR on Ethereum.', { kind: 'pools' }, []),
  intelTool('infra', 'url_health', 'URL health', 'Is a public URL up, how fast is the first byte, when does its certificate expire and which security headers it sends. One GET from the Paydate server. Private addresses are refused.', {}, P('infra', 'url').map((p) => ({ ...p, required: true }))),
  intelTool('infra', 'rpc_health', 'RPC node health', 'Which public RPC nodes Paydate reads are reachable, on the right chain and level with the head, for one chain.', {}, P('infra', 'rpc').map((p) => ({ ...p, required: true }))),
  intelTool('rails', 'payment_rails', 'Payment rails', INTEL.rails.blurb, {}, INTEL.rails.params),
];

export const TOOLS = [...minerTools, ...intelTools];
export const toolByName = Object.fromEntries(TOOLS.map((t) => [t.name, t]));

/** Run a tool. Returns {ok, result} or {ok:false, error:{error, message}}. Never throws. */
export async function callTool(name, args = {}) {
  const t = toolByName[name];
  if (!t) return { ok: false, status: 404, error: { error: 'unknown_tool', message: `No tool called ${String(name).slice(0, 40)}.`, tools: TOOLS.map((x) => x.name) } };
  const clean = {};
  for (const [k, v] of Object.entries(args && typeof args === 'object' ? args : {})) if (v != null && typeof v !== 'object') clean[k] = String(v).slice(0, 256);
  try {
    return { ok: true, result: await Promise.race([t.run(clean), new Promise((_, rej) => setTimeout(() => rej(Object.assign(new Error('A data source took too long.'), { code: 'upstream_error' })), 24_000))]) };
  } catch (e) {
    const code = e?.code;
    const known = ['bad_input', 'not_found', 'unknown_token', 'unsupported_chain', 'unpriced', 'no_route', 'no_pools', 'sources_disagree', 'too_many_accounts', 'unsupported_venue', 'upstream_error'].includes(code);
    return { ok: false, status: known ? 400 : 502, error: { error: known ? code : 'upstream_error', message: known ? e.message : 'Could not read the chain just now. Try again in a moment.', ...(e?.supported_chains ? { supported_chains: e.supported_chains } : {}) } };
  }
}
