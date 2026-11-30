// Register or update a Paydate miner descriptor on the current Telegraph Diamond (Ethereum Sepolia testnet).
//   node scripts/chain-register.mjs                                   dry run for web/miner/paydate-solana-pool-depth.yaml
//   node scripts/chain-register.mjs --yaml paydate-solana-treasury.yaml --update 6207           dry run of the update
//   node scripts/chain-register.mjs --yaml paydate-solana-treasury.yaml --update 6207 --send    send it
// --update <registrationId> replaces a registration with updateMiner (it gets a new id). An update of a live miner from
// the same wallet with the same slug goes live at once; a new registration waits for miner validation.
// The intents come from the descriptor's semantics.supported_intents. The hosted file must be byte-identical to the
// local one, because the registration commits to its SHA-256.
// The key is read from the wallet env file inside this process. It is never on a command line or in the environment,
// never printed and never written. Output is a receipt file with addresses and transaction hashes only.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { homedir } from 'node:os';
import { createPublicClient, createWalletClient, http, parseAbi } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { sepolia } from 'viem/chains';
import { load as yamlLoad } from 'js-yaml';

const arg = (name, d = null) => (process.argv.includes(name) ? process.argv[process.argv.indexOf(name) + 1] : d);
const SEND = process.argv.includes('--send');
const UPDATE = arg('--update') ? BigInt(arg('--update')) : null;
const FILE = arg('--yaml', 'paydate-solana-pool-depth.yaml');
const BASE = arg('--base', 'https://paydate.vercel.app');
if (!/^[a-z0-9-]+\.yaml$/.test(FILE) || !/^https:\/\/[a-z0-9.-]+$/.test(BASE)) { console.error('usage: --yaml <file>.yaml [--base https://host] [--update id] [--send]'); process.exit(2); }
const DIAMOND = '0x72a70e949362670Bf8bceAd24eFC5b8f950aa08b';
const USDC = '0xcc194e1a843B658526D0D5C431f670028582Ae17';
const RPC = 'https://ethereum-sepolia-rpc.publicnode.com';
const YAML_URL = `${BASE}/miner/${FILE}`;
const MIN_PRICE = 10000n; // 0.01 USDC, the minimum
const CEILING = 10_000_000n; // never mint or approve more than ten test USDC

const localBytes = readFileSync(new URL(`../web/miner/${FILE}`, import.meta.url));
const descriptor = yamlLoad(localBytes.toString('utf8'));
const INTENTS = descriptor.semantics?.supported_intents || [];
if (!INTENTS.length) { console.error('the descriptor declares no supported_intents'); process.exit(2); }

// The miner wallet's env file holds TELEGRAPH_PRIVATE_KEY. Point MINER_ENV_FILE at it.
const envFile = process.env.MINER_ENV_FILE || `${homedir()}/.telegraph-miner-wallet.env`;
const line = readFileSync(envFile, 'utf8').split('\n').find((l) => l.startsWith('TELEGRAPH_PRIVATE_KEY='));
const key = line?.split('=', 2)[1]?.trim();
if (!/^0x[0-9a-fA-F]{64}$/.test(key || '')) { console.error('no usable key in the wallet env file'); process.exit(2); }
const account = privateKeyToAccount(key);

const hosted = Buffer.from(await (await fetch(YAML_URL)).arrayBuffer());
const yamlHash = `0x${createHash('sha256').update(hosted).digest('hex')}`;
const local = `0x${createHash('sha256').update(localBytes).digest('hex')}`;
if (yamlHash !== local) { console.error(`the hosted descriptor (${yamlHash}) is not the local one (${local}). Deploy first.`); process.exit(2); }

const pub = createPublicClient({ chain: sepolia, transport: http(RPC) });
const wallet = createWalletClient({ account, chain: sepolia, transport: http(RPC) });
const erc20 = parseAbi(['function balanceOf(address) view returns (uint256)', 'function allowance(address,address) view returns (uint256)', 'function approve(address,uint256) returns (bool)', 'function mint(address,uint256)']);
const diamond = parseAbi([
  'function registerMiner(string,bytes32,address,uint256,string[]) returns (uint256)',
  'function updateMiner(uint256,string,bytes32,address,uint256,string[]) returns (uint256)',
  'function isCanonicalIntent(string) view returns (bool)',
  'function minerBondOf(address) view returns (uint256,uint256,uint256)',
  'function quoteMinerBond(uint256) view returns (uint256,uint256)',
]);

const eth = await pub.getBalance({ address: account.address });
const bal = await pub.readContract({ address: USDC, abi: erc20, functionName: 'balanceOf', args: [account.address] });
const allow = await pub.readContract({ address: USDC, abi: erc20, functionName: 'allowance', args: [account.address, DIAMOND] });
console.log(`wallet     ${account.address}`);
console.log(`ETH ${Number(eth) / 1e18}, test USDC ${Number(bal) / 1e6}, allowance to Diamond ${Number(allow) / 1e6}`);
console.log(`descriptor ${YAML_URL}`);
console.log(`sha256     ${yamlHash} (hosted bytes match the local file)`);
console.log(`slug ${descriptor.slug}, id ${descriptor.id}, ${INTENTS.length} intent(s)`);
for (const i of INTENTS) {
  const ok = await pub.readContract({ address: DIAMOND, abi: diamond, functionName: 'isCanonicalIntent', args: [i] });
  console.log(`  ${ok ? 'canonical' : 'NOT CANONICAL'}  ${i}`);
  if (!ok) { console.error('stop: every intent must be canonical'); process.exit(2); }
}

// What the bond needs: one bond per wallet, priced on all its intents. An update swaps the old list for the new one.
let need = 2_000_000n;
try {
  const [covered, coveredUsd] = await pub.readContract({ address: DIAMOND, abi: diamond, functionName: 'minerBondOf', args: [account.address] });
  const [quoteUsd] = await pub.readContract({ address: DIAMOND, abi: diamond, functionName: 'quoteMinerBond', args: [covered + BigInt(INTENTS.length)] });
  const short = quoteUsd > coveredUsd ? quoteUsd - coveredUsd : 0n;
  need = short + 500_000n; // half a test USDC of room, because an update first releases the old intents
  console.log(`bond covers ${covered} intent(s) for ${Number(coveredUsd) / 1e6} USD; ${covered + BigInt(INTENTS.length)} would cost ${Number(quoteUsd) / 1e6}. At most ${Number(short) / 1e6} more is taken.`);
} catch (e) { console.log('bond quote unavailable, approving 2 test USDC:', (e.shortMessage || e.message).split('\n')[0]); }
if (need > CEILING) { console.error(`stop: the bond would need ${Number(need) / 1e6} test USDC, above the ten USDC ceiling`); process.exit(2); }

const call = UPDATE === null
  ? { functionName: 'registerMiner', args: [YAML_URL, yamlHash, account.address, MIN_PRICE, INTENTS] }
  : { functionName: 'updateMiner', args: [UPDATE, YAML_URL, yamlHash, account.address, MIN_PRICE, INTENTS] };
const receipt = { at: new Date().toISOString(), network: 'Ethereum Sepolia (testnet)', diamond: DIAMOND, wallet: account.address, yamlUrl: YAML_URL, yamlHash, slug: descriptor.slug, intents: INTENTS, steps: [] };
const send = async (name, req) => {
  const hash = await wallet.writeContract(req);
  const rc = await pub.waitForTransactionReceipt({ hash });
  console.log(`${name}: ${hash} ${rc.status} block ${rc.blockNumber}`);
  receipt.steps.push({ name, hash, status: rc.status, block: Number(rc.blockNumber) });
  if (rc.status !== 'success') throw new Error(`${name} failed`);
};

if (!SEND) {
  try {
    const sim = await pub.simulateContract({ account, address: DIAMOND, abi: diamond, ...call });
    console.log(`${call.functionName} simulation ok, would return registration id ${sim.result}`);
  } catch (e) { console.log(`${call.functionName} simulation says:`, (e.shortMessage || e.message).split('\n')[0], allow < need ? `(allowance ${Number(allow) / 1e6} is below the ${Number(need) / 1e6} the bond may take; --send approves it first)` : ''); }
  console.log('\ndry run only. Nothing was sent. Add --send to go ahead.');
  process.exit(0);
}

if (bal < need) {
  const sim = await pub.simulateContract({ account, address: USDC, abi: erc20, functionName: 'mint', args: [account.address, need - bal] });
  await send('mint test USDC', sim.request);
}
if (allow < need) {
  const sim = await pub.simulateContract({ account, address: USDC, abi: erc20, functionName: 'approve', args: [DIAMOND, need] });
  await send('approve bond', sim.request);
}
const reg = await pub.simulateContract({ account, address: DIAMOND, abi: diamond, ...call });
console.log(`${call.functionName} simulates ok, would return registration id ${reg.result}`);
receipt.registrationId = String(reg.result);
await send(call.functionName, reg.request);
receipt.replaced = UPDATE === null ? null : String(UPDATE);
mkdirSync(new URL('../evidence/', import.meta.url), { recursive: true });
const out = `../evidence/chain-${call.functionName}-${FILE.replace(/\.yaml$/, '')}.json`;
writeFileSync(new URL(out, import.meta.url), JSON.stringify(receipt, null, 1));
console.log(`saved ${out.slice(3)}. The node loads the registration 10 to 15 minutes after the transaction: GET ${'https://devnode.telegraphprotocol.com'}/api/miners/${receipt.registrationId}/validation`);
