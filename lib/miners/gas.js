// GAS_PRICE_GENERAL for seven EVM chains: the gas price in gwei (median of up to three public nodes) and what a plain transfer costs in dollars.
import * as evm from '../evm.js';
import { round } from './common.js';

export const intent = 'GAS_PRICE_GENERAL';
export const TRANSFER_GAS = 21_000;

const sig = (x, d = 6) => (x == null || !Number.isFinite(x) ? null : Number(x.toPrecision(d)));

export async function answer(q, deps = { evm }) {
  const chain = deps.evm.resolveChain(q.chain, { fallback: 'ethereum' });
  const c = deps.evm.CHAINS[chain];
  const [g, usd, l1] = await Promise.all([deps.evm.gasPrice(chain), deps.evm.nativePrice(chain).catch(() => null), deps.evm.l1DataFee(chain).catch(() => null)]);
  const gwei = deps.evm.weiToGwei(g.wei);
  const feeNative = Number(g.wei * BigInt(TRANSFER_GAS)) / 1e18;
  const l1Native = l1 == null ? null : Number(l1) / 1e18;
  const feeUsd = usd == null ? null : feeNative * usd;
  return {
    chain, chain_id: c.id, gas_price_gwei: sig(gwei, 9), gas_price_wei: String(g.wei),
    base_fee_gwei: g.baseFeeWei == null ? null : sig(deps.evm.weiToGwei(g.baseFeeWei), 9),
    transfer_gas: TRANSFER_GAS, transfer_fee_native: sig(feeNative, 6), native_symbol: c.native, native_price_usd: usd == null ? null : round(usd, 4),
    transfer_fee_usd: sig(feeUsd, 6),
    l1_data_fee_usd: l1Native == null || usd == null ? null : sig(l1Native * usd, 4),
    block_number: g.block, block_utilization_pct: g.gasUsedPct, nodes_polled: g.nodes,
    as_of: new Date().toISOString(), confidence: g.nodes >= 2 && usd != null ? 0.97 : 0.88,
    source: 'EVM JSON-RPC eth_gasPrice (median of public nodes) and DefiLlama coin price', explorer: c.explorer,
    note: `Transfer fee is gas price times ${TRANSFER_GAS} gas for a plain ${c.native} transfer.${l1 != null ? ' An OP Stack chain also pays a data fee to post to Ethereum, shown as l1_data_fee_usd.' : ''}`,
    summary: `${c.name} gas is ${sig(gwei, 4)} gwei at block ${g.block ?? 'n/a'}. A plain transfer costs about ${feeUsd == null ? 'n/a' : `$${sig(feeUsd, 3)}`}.`,
  };
}
