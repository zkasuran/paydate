// Payment rails: what it costs right now to pay a team in USDC on each chain Paydate reads. Gas price, the coin's price and, on OP Stack
// chains, the data fee for posting to Ethereum are read live. The gas used by a USDC transfer is a fixed typical figure, said so in the answer.
import * as evm from '../evm.js';
import { TOKENS } from '../evm-tokens.js';
import { fail } from '../miners/common.js';
import { memo, intParam, numParam } from './memo.js';

/** Gas a USDC transfer uses when the recipient already holds some (a fresh recipient costs about 20,000 more on EVM chains). */
export const ERC20_TRANSFER_GAS = 65_000;
const SOL_SIGNATURE_LAMPORTS = 5000;
const SOL_ATA_RENT_SOL = 0.00203928;
// Seconds between blocks, from each chain's own parameters. Finality is longer: this is not a settlement-time claim.
const NOTES = {
  ethereum: 'Base layer. Highest cost, widest custody support.',
  base: 'OP Stack rollup. Pays a data fee to Ethereum, included below.',
  arbitrum: 'Arbitrum Nitro rollup. The posting cost to Ethereum is not included in this figure.',
  optimism: 'OP Stack rollup. Pays a data fee to Ethereum, included below.',
  polygon: 'Polygon PoS. Pays gas in POL, which the recipient does not need to hold.',
  avalanche: 'Avalanche C-Chain.',
  bsc: 'BNB Smart Chain. USDC and USDT here use 18 decimals.',
  solana: 'Fee is a flat 5,000 lamports. A recipient with no USDC account costs one rent deposit more.',
};

async function evmRow(chain, deps) {
  const e = deps.evm || evm;
  const c = e.CHAINS[chain];
  const [g, price, l1] = await Promise.all([e.gasPrice(chain), e.nativePrice(chain), e.l1DataFee(chain).catch(() => null)]);
  const exec = (Number(g.wei) * ERC20_TRANSFER_GAS) / 1e18 * price;
  const data = l1 == null ? 0 : (Number(l1) / 1e18) * price;
  return { chain, name: c.name, fee_usd: exec + data, execution_fee_usd: exec, data_fee_usd: l1 == null ? null : data, gas_price_gwei: e.weiToGwei(g.wei), native: c.native, native_price_usd: price, block_time_s: c.blockS, usdc: TOKENS[chain]?.USDC?.[0] ?? null, new_recipient_extra_usd: ((20_000 * Number(g.wei)) / 1e18) * price, note: NOTES[chain] };
}

async function solRow(deps) {
  const e = deps.evm || evm;
  const price = await e.coinPrice('coingecko:solana');
  const fee = (SOL_SIGNATURE_LAMPORTS / 1e9) * price;
  return { chain: 'solana', name: 'Solana', fee_usd: fee, execution_fee_usd: fee, data_fee_usd: null, gas_price_gwei: null, native: 'SOL', native_price_usd: price, block_time_s: 0.4, usdc: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', new_recipient_extra_usd: SOL_ATA_RENT_SOL * price, note: NOTES.solana };
}

export async function answer(q, deps = {}) {
  const amount = numParam(q.amount, 1, 1e9, 5000);
  const recipients = intParam(q.recipients, 1, 5000, 10);
  const e = deps.evm || evm;
  const names = String(q.chains ?? '').trim() ? String(q.chains).split(',').map((s) => s.trim().toLowerCase()).filter(Boolean) : [...e.CHAIN_NAMES, 'solana'];
  const want = [...new Set(names.map((n) => (n === 'solana' || n === 'sol' ? 'solana' : e.resolveChain(n))))].slice(0, 8);
  if (!want.length) throw fail('bad_input', 'Name at least one chain.');
  const settled = await memo(`rails:${want.join(',')}`, 12_000, () => Promise.allSettled(want.map((c) => (c === 'solana' ? solRow(deps) : evmRow(c, deps)))));
  const rows = settled.filter((s) => s.status === 'fulfilled').map((s) => s.value);
  if (!rows.length) throw fail('upstream_error', 'No chain could be priced just now. Try again in a moment.');
  const failed = want.filter((c) => !rows.some((r) => r.chain === c));
  const per = (r) => r.fee_usd;
  rows.sort((a, b) => per(a) - per(b));
  const out = rows.map((r) => ({
    ...r, fee_usd: Number(r.fee_usd.toPrecision(4)), execution_fee_usd: Number(r.execution_fee_usd.toPrecision(4)), data_fee_usd: r.data_fee_usd == null ? null : Number(r.data_fee_usd.toPrecision(3)),
    gas_price_gwei: r.gas_price_gwei == null ? null : Number(r.gas_price_gwei.toPrecision(4)), native_price_usd: Number(r.native_price_usd.toFixed(4)), new_recipient_extra_usd: Number(r.new_recipient_extra_usd.toPrecision(3)),
    fee_pct_of_payment: Number(((r.fee_usd / (amount / 1)) * 100).toPrecision(3)), batch_total_usd: Number((r.fee_usd * recipients).toPrecision(4)),
  }));
  const eth = out.find((r) => r.chain === 'ethereum');
  const best = out[0];
  return {
    kind: 'rails', amount_usd: amount, recipients, asset: 'USDC', transfer_gas: ERC20_TRANSFER_GAS, rails: out, cheapest: best.chain, unavailable: failed,
    saving_vs_ethereum_usd: eth && best.chain !== 'ethereum' ? Number(((eth.fee_usd - best.fee_usd) * recipients).toPrecision(4)) : null,
    as_of: new Date().toISOString(), source: 'EVM JSON-RPC gas prices, DefiLlama coin prices and the OP Stack gas price oracle',
    note: `Fees are for one USDC transfer to a recipient who already holds some, at ${ERC20_TRANSFER_GAS.toLocaleString('en-US')} gas. A recipient with no USDC on that chain costs the extra shown. Fees move every block.`,
    summary: `Paying ${recipients} ${recipients === 1 ? 'person' : 'people'} on ${best.name} costs about $${best.batch_total_usd} in fees${eth && best.chain !== 'ethereum' ? `, against $${eth.batch_total_usd} on Ethereum` : ''}.`,
  };
}
