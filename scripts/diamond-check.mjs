import { createPublicClient, http, parseAbi } from 'viem';
import { sepolia } from 'viem/chains';
const c = createPublicClient({ chain: sepolia, transport: http('https://ethereum-sepolia-rpc.publicnode.com') });
const buyer = '0xD4f365Ff841D5A1A5B86b3AC3Cd887aB34689F57';
const abi = parseAbi(['function effectiveBalance(address) view returns (uint256)', 'function escrowBalance(address) view returns (uint256)', 'function agentDebt(address) view returns (uint256)']);
console.log('buyer ETH (Sepolia):', Number(await c.getBalance({ address: buyer })) / 1e18);
for (const d of ['0x72a70e949362670bf8bcead24efc5b8f950aa08b', '0x3624EB012B5E998BB57B6bE6C9Cfc9c4bc5eb99b']) {
  try { const code = await c.getCode({ address: d }); const eff = await c.readContract({ address: d, abi, functionName: 'effectiveBalance', args: [buyer] }); console.log(d, 'code bytes', (code.length - 2) / 2, 'effectiveBalance(buyer)', eff.toString()); }
  catch (e) { console.log(d, 'read failed:', e.shortMessage || e.message.slice(0, 100)); }
}
