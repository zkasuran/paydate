// Register or update the Paydate Solana depth miner on the current Telegraph Diamond (Ethereum Sepolia testnet).
//   Add --update <registrationId> to replace a rejected or old registration with updateMiner (it gets a new id).
//   node scripts/chain-register.mjs            dry run: reads state, simulates, sends nothing
//   node scripts/chain-register.mjs --send     mints test USDC if needed, approves the bond, registers
// The key is read from the wallet env file inside this process. It is never on a command line or in the environment,
// never printed and never written. Output is a receipt file with addresses and transaction hashes only.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { homedir } from 'node:os';
import { createPublicClient, createWalletClient, http, parseAbi } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { sepolia } from 'viem/chains';

const SEND = process.argv.includes('--send');
const UPDATE = process.argv.includes('--update') ? BigInt(process.argv[process.argv.indexOf('--update') + 1]) : null;
const DIAMOND = '0x72a70e949362670Bf8bceAd24eFC5b8f950aa08b';
const USDC = '0xcc194e1a843B658526D0D5C431f670028582Ae17';
const RPC = 'https://ethereum-sepolia-rpc.publicnode.com';
const YAML_URL = 'https://paydate.vercel.app/miner/paydate-solana-pool-depth.yaml';
const INTENTS = ['LIQUIDITY_DEPTH_VERIFY_GENERAL'];
const MIN_PRICE = 10000n; // 0.01 USDC, the minimum
const MAX_MINT = 5_000_000n; // a ceiling of five test USDC

// The miner wallet's env file holds TELEGRAPH_PRIVATE_KEY. Point MINER_ENV_FILE at it.
const envFile = process.env.MINER_ENV_FILE || `${homedir()}/.telegraph-miner-wallet.env`;
const line = readFileSync(envFile, 'utf8').split('\n').find((l) => l.startsWith('TELEGRAPH_PRIVATE_KEY='));
const key = line?.split('=', 2)[1]?.trim();
if (!/^0x[0-9a-fA-F]{64}$/.test(key || '')) { console.error('no usable key in the wallet env file'); process.exit(2); }
const account = privateKeyToAccount(key);

const yamlBytes = await (await fetch(YAML_URL)).arrayBuffer();
const yamlHash = `0x${createHash('sha256').update(Buffer.from(yamlBytes)).digest('hex')}`;
const local = `0x${createHash('sha256').update(readFileSync(new URL('../web/miner/paydate-solana-pool-depth.yaml', import.meta.url))).digest('hex')}`;
if (yamlHash !== local) { console.error(`the hosted descriptor (${yamlHash}) is not the local one (${local}). Redeploy first.`); process.exit(2); }

const pub = createPublicClient({ chain: sepolia, transport: http(RPC) });
const wallet = createWalletClient({ account, chain: sepolia, transport: http(RPC) });
const erc20 = parseAbi(['function balanceOf(address) view returns (uint256)', 'function allowance(address,address) view returns (uint256)', 'function approve(address,uint256) returns (bool)', 'function mint(address,uint256)']);
const diamond = parseAbi(['function registerMiner(string,bytes32,address,uint256,string[]) returns (uint256)', 'function updateMiner(uint256,string,bytes32,address,uint256,string[]) returns (uint256)', 'function isCanonicalIntent(string) view returns (bool)']);

const eth = await pub.getBalance({ address: account.address });
const bal = await pub.readContract({ address: USDC, abi: erc20, functionName: 'balanceOf', args: [account.address] });
const allow = await pub.readContract({ address: USDC, abi: erc20, functionName: 'allowance', args: [account.address, DIAMOND] });
console.log(`wallet ${account.address}`);
console.log(`ETH ${Number(eth) / 1e18}, test USDC ${Number(bal) / 1e6}, allowance to Diamond ${Number(allow) / 1e6}`);
console.log(`descriptor ${YAML_URL}`);
console.log(`sha256     ${yamlHash} (hosted bytes match the local file)`);
console.log(`intent canonical: ${await pub.readContract({ address: DIAMOND, abi: diamond, functionName: 'isCanonicalIntent', args: [INTENTS[0]] })}`);

const receipt = { at: new Date().toISOString(), network: 'Ethereum Sepolia (testnet)', diamond: DIAMOND, wallet: account.address, yamlUrl: YAML_URL, yamlHash, intents: INTENTS, steps: [] };
const send = async (name, req) => {
  const hash = await wallet.writeContract(req);
  const rc = await pub.waitForTransactionReceipt({ hash });
  console.log(`${name}: ${hash} ${rc.status} block ${rc.blockNumber}`);
  receipt.steps.push({ name, hash, status: rc.status, block: Number(rc.blockNumber) });
  if (rc.status !== 'success') throw new Error(`${name} failed`);
};

if (!SEND) {
  try {
    const sim = await pub.simulateContract({ account, address: DIAMOND, abi: diamond, ...(UPDATE === null ? { functionName: 'registerMiner', args: [YAML_URL, yamlHash, account.address, MIN_PRICE, INTENTS] } : { functionName: 'updateMiner', args: [UPDATE, YAML_URL, yamlHash, account.address, MIN_PRICE, INTENTS] }) });
    console.log(`contract simulation ok, would return id ${sim.result}`);
  } catch (e) { console.log('contract simulation says:', (e.shortMessage || e.message).split('\n')[0]); }
  console.log('\ndry run only. Nothing was sent. Add --send to go ahead.');
  process.exit(0);
}

const TARGET = 2_000_000n; // two test USDC covers the bond for one intent with room
if (bal < TARGET) {
  const need = TARGET - bal;
  if (need > MAX_MINT) throw new Error('mint above the five USDC ceiling');
  const sim = await pub.simulateContract({ account, address: USDC, abi: erc20, functionName: 'mint', args: [account.address, need] });
  await send('mint test USDC', sim.request);
}
if (allow < TARGET) {
  const sim = await pub.simulateContract({ account, address: USDC, abi: erc20, functionName: 'approve', args: [DIAMOND, TARGET] });
  await send('approve bond', sim.request);
}
const call = UPDATE === null
  ? { functionName: 'registerMiner', args: [YAML_URL, yamlHash, account.address, MIN_PRICE, INTENTS] }
  : { functionName: 'updateMiner', args: [UPDATE, YAML_URL, yamlHash, account.address, MIN_PRICE, INTENTS] };
const reg = await pub.simulateContract({ account, address: DIAMOND, abi: diamond, ...call });
console.log(`${call.functionName} simulates ok, would return registration id ${reg.result}`);
receipt.registrationId = String(reg.result);
await send(call.functionName, reg.request);
receipt.replaced = UPDATE === null ? null : String(UPDATE);
mkdirSync(new URL('../evidence/', import.meta.url), { recursive: true });
writeFileSync(new URL(`../evidence/chain-${call.functionName}.json`, import.meta.url), JSON.stringify(receipt, null, 1));
console.log(`saved evidence/chain-${call.functionName}.json`);
