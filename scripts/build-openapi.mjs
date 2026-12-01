// Builds web/openapi.json and web/agent-card.json from the same tool list the MCP servers use, so the three never drift apart.
//   node scripts/build-openapi.mjs            write both files
//   node scripts/build-openapi.mjs --check     fail when a file is out of date (used by npm run verify)
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { TOOLS } from '../lib/tools.js';
import { INTEL } from '../lib/intel/index.js';
import { registrationFile, recorded, AGENT_REGISTRY, REGISTRY } from '../lib/erc8004.js';

const BASE = process.env.PAYDATE_BASE || 'https://paydate.vercel.app';
const check = process.argv.includes('--check');

const param = (name, p, required) => ({ name, in: 'query', required: !!required, description: p.description, schema: { type: p.type === 'integer' ? 'integer' : p.type === 'number' ? 'number' : p.type === 'boolean' ? 'boolean' : 'string' } });

const TYPES = { validator_index: 'integer', limit: 'integer', recipients: 'integer', amount: 'number', max_commission: 'number', max_skip_rate: 'number', max_stake_share: 'number', jito: 'boolean' };
const ok = (extra = '') => ({ description: `The answer.${extra}`, content: { 'application/json': { schema: { type: 'object', additionalProperties: true } } } });
const paths = {};
for (const t of TOOLS.filter((x) => x.kind === 'miner')) {
  paths[t.path] = { get: {
    operationId: t.name, summary: t.title, description: `${t.description}`, tags: ['Miners'],
    parameters: Object.entries(t.inputSchema.properties).map(([k, p]) => param(k, p, t.inputSchema.required.includes(k))),
    responses: { 200: ok(' A miner that cannot answer still returns HTTP 200, with verified false, confidence 0 and the reason.'), 429: { description: 'Too many requests from one address.' } },
  } };
}
for (const m of Object.values(INTEL)) {
  const tools = TOOLS.filter((x) => x.module === m.name).map((x) => x.name);
  paths[`/api/intel/${m.name}`] = { get: {
    operationId: `intel_${m.name}`, summary: m.title, description: `${m.blurb} ${m.use}${tools.length ? ` MCP tools: ${tools.join(', ')}.` : ''}`, tags: ['Intelligence'],
    parameters: [...m.params.map((p) => param(p.name, { description: p.hint, type: TYPES[p.name] || 'string' }, false)), ...(m.second ? [param('second_opinion', { description: 'Set to 1 to buy one independent answer from Telegraph (a miner that is not Paydate\'s own, $0.01 of test USDC) and score it against this answer. The reply gains a telegraph object. The MCP tools never do this.', type: 'string' }, false)] : [])],
    responses: { 200: ok(), 400: { description: 'The input was refused. The body has error and message.', content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } } }, 429: { description: 'Too many requests from one address.' } },
  } };
}

const spec = {
  openapi: '3.1.0',
  info: {
    title: 'Paydate treasury intelligence', version: '1.0.0', license: { name: 'Apache-2.0', url: 'https://www.apache.org/licenses/LICENSE-2.0' },
    description: 'Read-only answers a DAO treasury needs before it sells tokens or pays a team: Solana pool depth, balances, transactions, supply, prices, gas, validators, stablecoin health, staking and payment rails. No keys. Every answer says when and at which block it was read. Also available as an MCP server at /api/mcp.',
  },
  servers: [{ url: BASE }],
  tags: [{ name: 'Miners', description: 'The same answers Paydate serves to the Telegraph network as miner intents.' }, { name: 'Intelligence', description: 'Checks around a payroll that are not Telegraph intents.' }],
  paths,
  components: { schemas: { Error: { type: 'object', required: ['error', 'message'], properties: { error: { type: 'string' }, message: { type: 'string' }, supported_chains: { type: 'array', items: { type: 'string' } } } } } },
};

const card = {
  schemaVersion: '1.0',
  name: 'Paydate treasury intelligence',
  description: 'Read-only treasury intelligence for DAOs that pay contributors in USDC: pool depth, balances, transactions, supply, prices and gas across Solana and seven EVM chains, stablecoin health, staking choices, payment rail costs and endpoint health. It drafts, it never signs or sends.',
  url: BASE,
  version: '1.0.0',
  provider: { organization: 'zkasuran', url: 'https://github.com/zkasuran/paydate' },
  documentationUrl: `${BASE}/agents`,
  capabilities: { streaming: false, pushNotifications: false, readOnly: true },
  interfaces: [
    { type: 'mcp', transport: 'streamable-http', url: `${BASE}/api/mcp` },
    { type: 'openapi', url: `${BASE}/openapi.json` },
  ],
  authentication: { schemes: [], note: 'None. Every endpoint is public and rate limited per address.' },
  defaultInputModes: ['application/json'],
  defaultOutputModes: ['application/json'],
  skills: TOOLS.map((t) => ({ id: t.name, name: t.title, description: t.description, tags: [t.kind === 'miner' ? 'telegraph-miner' : 'intelligence', ...(t.intent ? [t.intent] : [])], inputSchema: t.inputSchema })),
  registrations: {
    erc8004: recorded()
      ? { status: 'registered', network: REGISTRY.network, agentRegistry: AGENT_REGISTRY, agentId: Number(recorded().agentId), transaction: recorded().transaction, registrationFile: `${BASE}/.well-known/agent-registration.json` }
      : { status: 'not registered', note: 'The registration file is published. No agentId has been minted yet.' },
    telegraph: { miner_registration: 6301, network: 'Telegraph devnode on Sepolia' },
  },
};

const out = [['web/openapi.json', spec], ['web/agent-card.json', card], ['web/agent-registration.json', registrationFile()]];
let stale = false;
for (const [file, obj] of out) {
  const text = `${JSON.stringify(obj, null, 2)}\n`;
  const url = new URL(`../${file}`, import.meta.url);
  const now = existsSync(url) ? readFileSync(url, 'utf8') : '';
  if (check) { if (now !== text) { stale = true; console.log(`out of date: ${file}`); } continue; }
  writeFileSync(url, text);
  console.log(`${now === text ? 'unchanged' : 'wrote    '} ${file} (${text.length} bytes)`);
}
if (check) { console.log(stale ? 'run: node scripts/build-openapi.mjs' : 'openapi and agent card are current'); process.exit(stale ? 1 : 0); }
