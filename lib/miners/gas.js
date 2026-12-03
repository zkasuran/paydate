// GAS_PRICE_GENERAL for eighteen EVM chains: the gas price in gwei (median of up to three public nodes), the newest block's base fee, size and tip,
// what a plain transfer, an ERC-20 transfer and a swap cost in the native coin and in dollars, and one block's base fee, gas limit and burn when a
// block is named. The chain may come as a name, an alias, a chain id or inside a sentence. A chain this miner does not read is refused by name
// (never answered with Ethereum), and a request that names no chain at all is about Ethereum mainnet.
import * as evm from '../evm.js';
import { fail, round } from './common.js';

export const intent = 'GAS_PRICE_GENERAL';
export const TRANSFER_GAS = 21_000;
/** What a caller most often wants priced, with the gas each one uses on a busy mainnet. */
export const OPERATIONS = [
  { key: 'transfer', label: 'a plain native transfer', short: 'plain transfer', gas: 21_000 },
  { key: 'erc20_transfer', label: 'an ERC-20 transfer', short: 'ERC-20 transfer', gas: 65_000 },
  { key: 'swap', label: 'a Uniswap swap', short: 'Uniswap swap', gas: 150_000 },
];

const sig = (x, d = 6) => (x == null || !Number.isFinite(x) ? null : Number(x.toPrecision(d)));

/** A number without exponent notation: 0.000000126, 277.4269, 15,823. Significant digits d. */
export function plain(x, d = 6) {
  if (x == null || !Number.isFinite(x)) return 'n/a';
  if (x === 0) return '0';
  const e = Math.floor(Math.log10(Math.abs(x)));
  const decimals = Math.max(0, Math.min(20, d - 1 - e));
  return Number(x.toFixed(decimals)).toLocaleString('en-US', { maximumFractionDigits: decimals, useGrouping: Math.abs(x) >= 1000 });
}
const dollars = (x) => (x == null || !Number.isFinite(x) ? 'n/a' : x >= 1 ? `$${x.toFixed(2)}` : x >= 0.01 ? `$${x.toFixed(3)}` : `$${plain(x, 2)}`);
const commas = (n) => (n == null ? 'n/a' : Number(n).toLocaleString('en-US'));
const count = (n, word) => `${commas(n)} ${word}${Number(n) === 1 ? '' : 's'}`;

/** Fee level by the dollar cost of a plain transfer, so the word means the same on every chain. */
export function feeLevel(feeUsd) {
  if (feeUsd == null || !Number.isFinite(feeUsd)) return null;
  return feeUsd < 0.01 ? 'very low' : feeUsd < 0.1 ? 'low' : feeUsd < 1 ? 'moderate' : feeUsd < 5 ? 'high' : 'very high';
}

/** The block a request names, from a param or from words such as "block 26451769". Null when none. */
export function blockOf(q) {
  const direct = q.block ?? q.block_number ?? q.blockNumber ?? q.height;
  if (direct != null && String(direct).trim() !== '' && !/^(latest|current|now|pending)$/i.test(String(direct).trim())) {
    const n = Number(String(direct).trim().replace(/[,_\s]/g, ''));
    if (!Number.isSafeInteger(n) || n < 0) throw fail('bad_input', 'block must be a block number such as 26451769.');
    return n;
  }
  for (const text of [q.chain, q.query, q.question, q.q, q.text]) {
    const m = /\bblock\s*(?:number|no\.?|height|#)?\s*[:#]?\s*(\d[\d,_]{2,14})\b/i.exec(String(text ?? ''));
    if (m) return Number(m[1].replace(/[,_]/g, ''));
  }
  return null;
}

/** Which chain a request is about. Returns {chain, via}. */
export function pickChain(q, e) {
  const raw = String(q.chain ?? q.network ?? q.chain_id ?? q.chainId ?? q.blockchain ?? '').trim();
  const text = [q.query, q.question, q.q, q.text, q.prompt].filter(Boolean).join(' ');
  const names = e.GAS_CHAIN_NAMES || e.CHAIN_NAMES;
  if (raw) {
    const hit = e.chainOf(raw, { extras: true }) || e.chainFromText(raw);
    if (hit) return { chain: hit, via: 'chain' };
    if (/^(mainnet|main net|l1|layer ?1|gas|evm|ether|default)$/i.test(raw)) return { chain: 'ethereum', via: 'default' };
    throw fail('unsupported_chain', `This miner reads ${names.join(', ')} but not ${raw.slice(0, 40)}.`, { supported_chains: names });
  }
  const hit = text ? e.chainFromText(text) : null;
  return { chain: hit || 'ethereum', via: hit ? 'text' : 'default' };
}

async function costs(e, chain, g, usd, l1) {
  const c = e.CHAINS[chain];
  return OPERATIONS.map((op) => {
    const native = Number(g * BigInt(op.gas)) / 1e18;
    return { operation: op.label, gas: op.gas, fee_native: sig(native, 6), fee_usd: usd == null ? null : sig(native * usd, 6), native_symbol: c.native };
  });
}

async function atBlock(chain, block, deps) {
  const e = deps.evm;
  const c = e.CHAINS[chain];
  const b = await e.blockDetail(chain, block);
  if (!b) throw fail('not_found', `${c.name} has no block ${commas(block)} yet or any more.`);
  const base = b.baseFeeWei;
  const gwei = base == null ? null : e.weiToGwei(base);
  const burnNative = base == null ? null : Number(base * BigInt(b.gasUsed)) / 1e18;
  const usd = await e.nativePrice(chain).catch(() => null);
  const when = new Date(b.timestamp * 1000).toISOString();
  const pct = b.gasLimit ? Math.round((b.gasUsed / b.gasLimit) * 1000) / 10 : null;
  const text = base == null
    ? `${c.name} block ${commas(b.number)} (${when}) has no base fee: the chain prices gas without one. It used ${commas(b.gasUsed)} of its ${commas(b.gasLimit)} gas limit (${pct}%) and held ${count(b.txCount, 'transaction')}.`
    : `The base fee per gas in ${c.name} block ${commas(b.number)} was ${plain(gwei)} gwei (${base} wei). The block (${when}) used ${commas(b.gasUsed)} of its ${commas(b.gasLimit)} gas limit (${pct}% full), held ${count(b.txCount, 'transaction')} and burned about ${plain(burnNative, 4)} ${c.native} in base fees${usd == null ? '' : ` (${dollars(burnNative * usd)} at today's ${c.native} price)`}. The gas limit of the block was ${commas(b.gasLimit)}.`;
  return {
    chain, chain_name: c.name, chain_id: c.id, mode: 'block', block_number: b.number, block_time: when,
    gas_price_gwei: sig(gwei, 9), gas_price_wei: base == null ? null : String(base), base_fee_gwei: sig(gwei, 9), base_fee_wei: base == null ? null : String(base),
    gas_used: b.gasUsed, gas_limit: b.gasLimit, block_utilization_pct: pct, tx_count: b.txCount, burned_native: burnNative == null ? null : sig(burnNative, 6), native_symbol: c.native,
    as_of: new Date().toISOString(), confidence: 0.97, source: `${c.name} block header from public JSON-RPC nodes`, explorer: e.explorer(chain, 'block', b.number),
    note: 'For a named block the scored gas price is that block\'s base fee, the minimum price per gas every transaction in it paid.',
    answer: text, summary: text,
  };
}

export async function answer(q, deps = { evm }) {
  const e = deps.evm;
  const { chain, via } = pickChain(q, e);
  const c = e.CHAINS[chain];
  const block = blockOf(q);
  if (block != null) return atBlock(chain, block, deps);
  const [g, usd, l1] = await Promise.all([e.gasPrice(chain), e.nativePrice(chain).catch(() => null), e.l1DataFee(chain).catch(() => null)]);
  const gwei = e.weiToGwei(g.wei);
  const baseGwei = g.baseFeeWei == null ? null : e.weiToGwei(g.baseFeeWei);
  const tipWei = g.tipWei ?? (g.baseFeeWei != null && g.wei > g.baseFeeWei ? g.wei - g.baseFeeWei : null);
  const tipGwei = tipWei == null ? null : e.weiToGwei(tipWei);
  const feeNative = Number(g.wei * BigInt(TRANSFER_GAS)) / 1e18;
  const l1Native = l1 == null ? null : Number(l1) / 1e18;
  const feeUsd = usd == null ? null : feeNative * usd;
  const ops = await costs(e, chain, g.wei, usd, l1);
  const level = feeLevel(feeUsd);
  const asOf = new Date().toISOString();
  const money = (o) => (o.fee_usd == null ? `${plain(o.fee_native, 3)} ${c.native}` : `${plain(o.fee_native, 3)} ${c.native} (${dollars(o.fee_usd)})`);
  const text = [
    `${c.name} gas price is ${plain(gwei)} gwei (${g.wei} wei) at block ${commas(g.block)}${baseGwei != null ? `, with a base fee of ${plain(baseGwei)} gwei${tipGwei != null && tipGwei > 0 ? ` and a priority tip of about ${plain(tipGwei, 3)} gwei` : ''}` : ''}.`,
    g.gasUsedPct != null ? `The block is ${g.gasUsedPct}% full${g.txCount != null ? ` with ${count(g.txCount, 'transaction')}` : ''}.` : null,
    `${ops[0].operation[0].toUpperCase()}${ops[0].operation.slice(1)} (about ${commas(ops[0].gas)} gas) costs about ${money(ops[0])}, ${ops[1].operation} (about ${commas(ops[1].gas)} gas) about ${money(ops[1])} and ${ops[2].operation} (about ${commas(ops[2].gas)} gas) about ${money(ops[2])}.`,
    l1Native != null && usd != null ? `This OP Stack chain also charges a data fee of about ${dollars(l1Native * usd)} to post a transaction to Ethereum.` : null,
    level ? `Fee level: ${level}, judged by the dollar cost of a plain transfer.` : null,
    `${c.name} has chain ID ${c.id} and pays gas in ${c.native}. Median of ${g.nodes} public node${g.nodes === 1 ? '' : 's'}, read ${asOf}.`,
  ].filter(Boolean).join(' ');
  return {
    chain, chain_name: c.name, chain_id: c.id, mode: 'latest', gas_price_gwei: sig(gwei, 9), gas_price_wei: String(g.wei),
    base_fee_gwei: baseGwei == null ? null : sig(baseGwei, 9), base_fee_wei: g.baseFeeWei == null ? null : String(g.baseFeeWei), priority_fee_gwei: tipGwei == null ? null : sig(tipGwei, 6),
    transfer_gas: TRANSFER_GAS, transfer_fee_native: sig(feeNative, 6), native_symbol: c.native, native_price_usd: usd == null ? null : round(usd, 4),
    transfer_fee_usd: sig(feeUsd, 6), operations: ops, fee_level: level,
    l1_data_fee_usd: l1Native == null || usd == null ? null : sig(l1Native * usd, 4),
    block_number: g.block, block_utilization_pct: g.gasUsedPct, tx_count: g.txCount ?? null, gas_limit: g.gasLimit ?? null, gas_used: g.gasUsed ?? null,
    block_time: g.timestamp ? new Date(g.timestamp * 1000).toISOString() : null, nodes_polled: g.nodes,
    as_of: asOf, confidence: g.nodes >= 2 && usd != null ? 0.97 : 0.88,
    source: 'EVM JSON-RPC eth_gasPrice (median of public nodes) and DefiLlama coin price', explorer: c.explorer,
    note: `Costs are gas price times the gas an operation uses: ${OPERATIONS.map((o) => `${commas(o.gas)} for ${o.short}`).join(', ')}.${l1 != null ? ' An OP Stack chain also pays a data fee to post to Ethereum, shown as l1_data_fee_usd.' : ''}${via === 'default' ? ' No chain was named, so this is Ethereum mainnet.' : ''}`,
    answer: text, summary: text,
  };
}
