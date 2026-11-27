// Create a dedicated Paydate buyer wallet on Ethereum Sepolia and load it with test funds.
//   node scripts/provision-buyer.mjs                dry run: shows what it would do
//   node scripts/provision-buyer.mjs --send         creates the key file (once), sends gas, mints test USDC, deposits into the escrow
// The new private key is written only to .env.buyer (mode 600, git-ignored). It is never printed. The gas comes from the
// wallet whose key is in the env file named by FUNDER_ENV_FILE (default .env.funder). Output holds addresses and transaction hashes only.
import { readFileSync, writeFileSync, existsSync, chmodSync, mkdirSync } from 'node:fs';
import { createPublicClient, createWalletClient, http, parseAbi, parseEther, formatEther } from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { sepolia } from 'viem/chains';

const SEND = process.argv.includes('--send');
const DIAMOND = '0x72a70e949362670Bf8bceAd24eFC5b8f950aa08b';
const USDC = '0xcc194e1a843B658526D0D5C431f670028582Ae17';
const RPC = 'https://ethereum-sepolia-rpc.publicnode.com';
const GAS_ETH = parseEther('0.004');
const DEPOSIT = 1_000_000n; // 1 test USDC, under a five USDC ceiling
const here = (p) => new URL(p, import.meta.url);
const keyFile = here('../.env.buyer');
const funderFile = process.env.FUNDER_ENV_FILE ? new URL(`file://${process.env.FUNDER_ENV_FILE}`) : here('../.env.funder');

const readKey = (file, name) => {
  const line = readFileSync(file, 'utf8').split('\n').find((l) => l.startsWith(`${name}=`));
  const v = line?.slice(name.length + 1).trim();
  return /^0x[0-9a-fA-F]{64}$/.test(v || '') ? v : null;
};

let key = existsSync(keyFile) ? readKey(keyFile, 'EVM_PRIVATE_KEY') : null;
const isNew = !key;
if (isNew && SEND) {
  key = generatePrivateKey();
  writeFileSync(keyFile, `EVM_PRIVATE_KEY=${key}\n`, { mode: 0o600 });
  chmodSync(keyFile, 0o600);
}
const account = key ? privateKeyToAccount(key) : null;
const funder = privateKeyToAccount(readKey(funderFile, 'EVM_PRIVATE_KEY'));

const pub = createPublicClient({ chain: sepolia, transport: http(RPC) });
const erc20 = parseAbi(['function balanceOf(address) view returns (uint256)', 'function allowance(address,address) view returns (uint256)', 'function approve(address,uint256) returns (bool)', 'function mint(address,uint256)']);
const ledger = parseAbi(['function depositUSDC(uint256)']);
const out = { buyer: account?.address ?? '(created on --send)', funder: funder.address, tx: {} };

if (!SEND) { console.log(JSON.stringify({ ...out, plan: ['send 0.004 ETH gas', 'mint 1 test USDC', 'approve the escrow', 'deposit 1 test USDC'] }, null, 2)); process.exit(0); }

const wFunder = createWalletClient({ account: funder, chain: sepolia, transport: http(RPC) });
const wBuyer = createWalletClient({ account, chain: sepolia, transport: http(RPC) });
const step = async (name, hash) => { const rc = await pub.waitForTransactionReceipt({ hash }); if (rc.status !== 'success') throw new Error(`${name} failed`); out.tx[name] = hash; return rc; };

if ((await pub.getBalance({ address: account.address })) < GAS_ETH) {
  await step('gas', await wFunder.sendTransaction({ to: account.address, value: GAS_ETH }));
}
const usdc = await pub.readContract({ address: USDC, abi: erc20, functionName: 'balanceOf', args: [account.address] });
if (usdc < DEPOSIT) await step('mint', await wBuyer.writeContract((await pub.simulateContract({ account, address: USDC, abi: erc20, functionName: 'mint', args: [account.address, DEPOSIT - usdc] })).request));
await step('approve', await wBuyer.writeContract((await pub.simulateContract({ account, address: USDC, abi: erc20, functionName: 'approve', args: [DIAMOND, DEPOSIT] })).request));
const rc = await step('deposit', await wBuyer.writeContract((await pub.simulateContract({ account, address: DIAMOND, abi: ledger, functionName: 'depositUSDC', args: [DEPOSIT] })).request));

out.depositBlock = rc.blockNumber.toString();
out.ethAfter = formatEther(await pub.getBalance({ address: account.address }));
out.usdcAfter = Number(await pub.readContract({ address: USDC, abi: erc20, functionName: 'balanceOf', args: [account.address] })) / 1e6;
mkdirSync(here('../evidence/'), { recursive: true });
writeFileSync(here('../evidence/provision-buyer.json'), JSON.stringify({ at: new Date().toISOString(), ...out }, null, 2) + '\n');
console.log(JSON.stringify(out, null, 2));
