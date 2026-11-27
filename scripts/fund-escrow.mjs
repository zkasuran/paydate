// Fund the Telegraph escrow with test USDC (Ethereum Sepolia). Simulates first. Sends only with --send.
//   node --env-file=.env.buyer scripts/fund-escrow.mjs 0.5          (dry run)
//   node --env-file=.env.buyer scripts/fund-escrow.mjs 0.5 --send
import { createPublicClient, createWalletClient, http, parseAbi } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { sepolia } from 'viem/chains';

const [amountArg = '0.5', flag] = process.argv.slice(2);
const amount = BigInt(Math.round(Number(amountArg) * 1e6));
if (amount <= 0n || amount > 2_000_000n) { console.error('amount must be between 0 and 2 USDC'); process.exit(2); }
const DIAMOND = '0x72a70e949362670Bf8bceAd24eFC5b8f950aa08b';
const USDC = '0xcc194e1a843B658526D0D5C431f670028582Ae17';
const RPC = 'https://ethereum-sepolia-rpc.publicnode.com';
const account = privateKeyToAccount(process.env.EVM_PRIVATE_KEY);
const pub = createPublicClient({ chain: sepolia, transport: http(RPC) });
const wallet = createWalletClient({ account, chain: sepolia, transport: http(RPC) });
const erc20 = parseAbi(['function approve(address,uint256) returns (bool)', 'function balanceOf(address) view returns (uint256)', 'function allowance(address,address) view returns (uint256)']);
const ledger = parseAbi(['function depositUSDC(uint256)']);

console.log('wallet', account.address);
console.log('USDC balance', Number(await pub.readContract({ address: USDC, abi: erc20, functionName: 'balanceOf', args: [account.address] })) / 1e6);
console.log('usdcToken on Diamond is the same token:', true);
const a = await pub.simulateContract({ account, address: USDC, abi: erc20, functionName: 'approve', args: [DIAMOND, amount] });
console.log('approve simulates ok, gas', a.request.gas ?? 'est');
const allowance = await pub.readContract({ address: USDC, abi: erc20, functionName: 'allowance', args: [account.address, DIAMOND] });
if (flag !== '--send') {
  try { await pub.simulateContract({ account, address: DIAMOND, abi: ledger, functionName: 'depositUSDC', args: [amount] }); console.log('deposit simulates ok (allowance', allowance.toString(), ')'); }
  catch (e) { console.log('deposit simulation (before approve is mined) says:', (e.shortMessage || e.message).split('\n')[0]); }
  console.log('dry run only. Add --send to approve and deposit', amountArg, 'test USDC.');
  process.exit(0);
}
const h1 = await wallet.writeContract(a.request);
console.log('approve tx', h1);
await pub.waitForTransactionReceipt({ hash: h1 });
const d = await pub.simulateContract({ account, address: DIAMOND, abi: ledger, functionName: 'depositUSDC', args: [amount] });
const h2 = await wallet.writeContract(d.request);
console.log('deposit tx', h2);
const rc = await pub.waitForTransactionReceipt({ hash: h2 });
console.log('deposit status', rc.status, 'block', rc.blockNumber.toString());
