// ONCHAIN_METRIC_VERIFY_GENERAL for seven EVM chains: an address's native balance in gwei (the scored field) and its transaction count,
// both read at one block. The block can be any past block when a node keeps that history, otherwise the answer says so.
import * as evm from '../evm.js';
import { fail, units } from './common.js';

export const intent = 'ONCHAIN_METRIC_VERIFY_GENERAL';

export async function answer(q, deps = { evm }) {
  let address = String(q.address ?? '').trim();
  let ensName = null;
  if (deps.evm.isEnsName(address)) { const ens = await deps.evm.resolveEns(address); ensName = ens.name; address = ens.address; }
  if (!deps.evm.isAddress(address)) throw fail('bad_input', 'Send an EVM address (0x followed by 40 hex characters) or an ENS name.');
  const chain = deps.evm.resolveChain(q.chain, { fallback: 'ethereum' });
  const metric = String(q.metric ?? 'balance').trim().toLowerCase() || 'balance';
  if (!['balance', 'tx_count'].includes(metric)) throw fail('bad_input', 'metric is balance or tx_count.');
  let block;
  const rawBlock = String(q.block ?? '').trim();
  if (rawBlock && rawBlock.toLowerCase() !== 'latest') {
    if (!/^\d{1,12}$/.test(rawBlock)) throw fail('bad_input', 'block is a whole number or latest.');
    block = Number(rawBlock);
    const top = await deps.evm.head(chain);
    if (block > top) throw fail('bad_input', `Block ${block} is in the future: ${deps.evm.CHAINS[chain].name} is at ${top}.`);
  }
  const a = await deps.evm.account(chain, address, { block });
  const c = deps.evm.CHAINS[chain];
  const balanceGwei = Number(a.wei) / 1e9;
  return {
    address, ens_name: ensName, chain, chain_id: c.id, metric, balance_gwei: balanceGwei, balance_wei: String(a.wei), balance_native: Number(deps.evm.formatUnits(a.wei, 18)), native_symbol: c.native,
    tx_count: a.nonce, is_contract: a.isContract, block: a.block, block_requested: block ?? 'latest',
    as_of: new Date().toISOString(), confidence: block == null ? 0.97 : 0.98,
    source: `EVM JSON-RPC eth_getBalance and eth_getTransactionCount at block ${a.block}`, explorer: deps.evm.explorer(chain, 'address', address),
    note: 'tx_count is the account nonce: the number of transactions an externally owned account has sent. For a contract it counts contracts it created.',
    summary: `${address.slice(0, 8)}… held ${units(Number(deps.evm.formatUnits(a.wei, 18)))} ${c.native} (${units(balanceGwei)} gwei) and had sent ${a.nonce} transactions at ${c.name} block ${a.block}.`,
  };
}
