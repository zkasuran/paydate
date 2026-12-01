// Picks the Telegraph miners Paydate asks for a second opinion: for each intent the best-ranked miners that are NOT owned by Paydate's own
// miner wallet, so a second opinion is never a miner of ours agreeing with itself. Writes lib/intel/panels.json.
//   node scripts/build-panels.mjs [--wallet 0x...] [--size 3]
import { writeFileSync } from 'node:fs';
import { INTENTS, pickPanel } from '../lib/intel/second-opinion.js';

const arg = (k, d) => (process.argv.includes(k) ? process.argv[process.argv.indexOf(k) + 1] : d);
const OURS = String(arg('--wallet', '0x8b224783fe5b3c52b7db0cb9b1754f8812b75287')).toLowerCase();
const SIZE = Number(arg('--size', 3));
const NODE = process.env.TELEGRAPH_NODE || 'https://devnode.telegraphprotocol.com';
const get = async (p) => (await fetch(`${NODE}${p}`, { headers: { 'user-agent': 'curl/8.5.0' }, signal: AbortSignal.timeout(90_000) })).json();

// Miners that rank well but cannot answer what a check asks. Each entry says why. The reason is written into panels.json.
const SKIP = {
  GAS_PRICE_GENERAL: { 'gas-publicnode-rpc': 'Its endpoint is the Ethereum RPC node and ignores the chain parameter. The first run bought one answer from it for Optimism and got no figure.' },
};

const [board, reg] = await Promise.all([get('/leaderboard/miners'), get('/api/miners?limit=5000')]);
const miners = Array.isArray(reg) ? reg : reg.miners || reg.data || [];
const bySlug = new Map(miners.map((m) => [m.slug, m]));
const panels = {};
for (const intent of Object.values(INTENTS).map((i) => i.intent)) {
  const rows = board.intents?.[intent] || [];
  const picks = pickPanel(rows, bySlug, OURS, SIZE, Object.keys(SKIP[intent] || {}));
  panels[intent] = picks;
  console.log(intent.padEnd(40), picks.map((p) => `${p.slug}(${p.id}, rank ${p.rank})`).join('  ') || 'none');
}
writeFileSync(new URL('../lib/intel/panels.json', import.meta.url), `${JSON.stringify({ built_at: new Date().toISOString(), epoch: board.epoch, excluded_wallet: OURS, skipped: SKIP, panels }, null, 2)}\n`);
console.log('wrote lib/intel/panels.json for epoch', board.epoch);
