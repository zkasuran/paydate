// Register Paydate as an ERC-8004 agent on the Identity Registry (Ethereum Sepolia). Dry run unless --send.
//   node scripts/erc8004-register.mjs            checks the hosted registration file, simulates register(agentURI)
//   node scripts/erc8004-register.mjs --send     sends it from the wallet in the env file and records evidence/erc8004-registration.json
// The key is read from the wallet env file inside this process (MINER_ENV_FILE, default ~/.telegraph-miner-wallet.env). It is never
// printed, never on a command line and never written. The receipt holds addresses and the transaction hash only.
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { createPublicClient, createWalletClient, http, parseAbi, decodeEventLog } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { sepolia } from 'viem/chains';
import { REGISTRY, AGENT_REGISTRY, AGENT_URI, TYPE } from '../lib/erc8004.js';

const SEND = process.argv.includes('--send');
const FORCE = process.argv.includes('--force');
const RECEIPT = new URL('../evidence/erc8004-registration.json', import.meta.url);
const RPC = 'https://ethereum-sepolia-rpc.publicnode.com';
const abi = parseAbi([
  'function register(string agentURI) returns (uint256 agentId)',
  'function tokenURI(uint256 tokenId) view returns (string)',
  'function ownerOf(uint256 tokenId) view returns (address)',
  'function getAgentWallet(uint256 agentId) view returns (address)',
  'function balanceOf(address owner) view returns (uint256)',
  'event Registered(uint256 indexed agentId, string agentURI, address indexed owner)',
]);

if (existsSync(RECEIPT) && !FORCE) { console.error('already registered, see evidence/erc8004-registration.json (use --force to register another agent)'); process.exit(2); }

const envFile = process.env.MINER_ENV_FILE || `${homedir()}/.telegraph-miner-wallet.env`;
const line = readFileSync(envFile, 'utf8').split('\n').find((l) => l.startsWith('TELEGRAPH_PRIVATE_KEY='));
const key = line?.split('=', 2)[1]?.trim();
if (!/^0x[0-9a-fA-F]{64}$/.test(key || '')) { console.error('no wallet key in the env file'); process.exit(2); }
const account = privateKeyToAccount(key);
const pub = createPublicClient({ chain: sepolia, transport: http(RPC) });
const wallet = createWalletClient({ account, chain: sepolia, transport: http(RPC) });

const code = await pub.getCode({ address: REGISTRY.identity });
if (!code || code === '0x') { console.error('no contract at the Identity Registry address'); process.exit(2); }
console.log('wallet  ', account.address);
console.log('registry', AGENT_REGISTRY);
console.log('ETH     ', Number(await pub.getBalance({ address: account.address })) / 1e18);

// The URI must resolve to a registration file before it goes on chain.
const res = await fetch(AGENT_URI, { signal: AbortSignal.timeout(20_000) });
const file = res.ok ? await res.json().catch(() => null) : null;
if (!file || file.type !== TYPE || !file.name || !Array.isArray(file.services) || !file.services.length) { console.error(`the file at ${AGENT_URI} is not a registration file (HTTP ${res.status})`); process.exit(2); }
console.log('uri     ', AGENT_URI, `(HTTP ${res.status}, ${file.services.length} services: ${file.services.map((s) => s.name).join(', ')})`);

const sim = await pub.simulateContract({ account, address: REGISTRY.identity, abi, functionName: 'register', args: [AGENT_URI] });
console.log('register(agentURI) simulates ok, would return agentId', sim.result.toString());
if (!SEND) { console.log('\ndry run only. Nothing was sent. Add --send to go ahead.'); process.exit(0); }

const hash = await wallet.writeContract(sim.request);
console.log('register tx', hash);
const rc = await pub.waitForTransactionReceipt({ hash });
if (rc.status !== 'success') { console.error('transaction reverted'); process.exit(1); }
let agentId = null;
for (const log of rc.logs) {
  if (log.address.toLowerCase() !== REGISTRY.identity.toLowerCase()) continue;
  try { const ev = decodeEventLog({ abi, data: log.data, topics: log.topics }); if (ev.eventName === 'Registered') agentId = ev.args.agentId; } catch { /* another event */ }
}
if (agentId == null) { console.error('no Registered event in the receipt'); process.exit(1); }
const [uri, owner, agentWallet] = await Promise.all([
  pub.readContract({ address: REGISTRY.identity, abi, functionName: 'tokenURI', args: [agentId] }),
  pub.readContract({ address: REGISTRY.identity, abi, functionName: 'ownerOf', args: [agentId] }),
  pub.readContract({ address: REGISTRY.identity, abi, functionName: 'getAgentWallet', args: [agentId] }).catch(() => null),
]);
const record = { at: new Date().toISOString(), network: REGISTRY.network, chainId: REGISTRY.chainId, identityRegistry: REGISTRY.identity, agentRegistry: AGENT_REGISTRY, agentId: agentId.toString(), agentURI: uri, owner, agentWallet, transaction: hash, block: rc.blockNumber.toString() };
writeFileSync(RECEIPT, `${JSON.stringify(record, null, 2)}\n`);
console.log('registered as agentId', agentId.toString(), '| tokenURI matches:', uri === AGENT_URI, '| owner is this wallet:', owner.toLowerCase() === account.address.toLowerCase());
console.log('saved evidence/erc8004-registration.json');
