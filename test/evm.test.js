import test from 'node:test';
import assert from 'node:assert/strict';
import * as evm from '../lib/evm.js';
import * as balance from '../lib/miners/balance.js';
import * as supply from '../lib/miners/supply.js';
import * as tx from '../lib/miners/tx.js';
import * as gas from '../lib/miners/gas.js';
import * as metric from '../lib/miners/onchain-metric.js';
import * as validator from '../lib/miners/validator.js';
import { judgeIntent } from '../web/js/score.js';
import { lookup, isNative, resolveSymbol, sameSymbol, loadTokenList } from '../lib/evm-tokens.js';
import { clearMemo } from '../lib/intel/memo.js';

const USDC_ETH = '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48';
const VITALIK = '0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045';

test('chains are found by name, alias and chain id', () => {
  assert.equal(evm.resolveChain('ETH'), 'ethereum');
  assert.equal(evm.resolveChain('8453'), 'base');
  assert.equal(evm.resolveChain('Arbitrum One'), 'arbitrum');
  assert.equal(evm.resolveChain('', { fallback: 'ethereum' }), 'ethereum');
  assert.throws(() => evm.resolveChain(''), (e) => e.code === 'bad_input');
  assert.throws(() => evm.resolveChain('cosmos'), (e) => e.code === 'unsupported_chain' && e.supported_chains.includes('base'));
});

test('units and ABI strings decode without float noise', () => {
  assert.equal(evm.formatUnits(1_500_000n, 6), '1.5');
  assert.equal(evm.formatUnits(123n, 6), '0.000123');
  assert.equal(evm.formatUnits(-5_000_000n, 6), '-5');
  assert.equal(evm.formatUnits(1_000_000_000_000_000_000n, 18), '1');
  const dyn = `0x${'20'.padStart(64, '0')}${'4'.padStart(64, '0')}${Buffer.from('USDC').toString('hex').padEnd(64, '0')}`;
  assert.equal(evm.decodeString(dyn), 'USDC');
  assert.equal(evm.decodeString(`0x${Buffer.from('MKR').toString('hex').padEnd(64, '0')}`), 'MKR'); // old tokens return bytes32
  assert.equal(evm.decodeString('0x'), null);
});

/** Replace fetch with a table of JSON-RPC nodes: host -> (method, params) => result or {error}. */
function nodes(table, calls = []) {
  const real = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    const body = JSON.parse(init.body);
    const fn = table[new URL(url).host];
    calls.push(`${new URL(url).host} ${body.method}`);
    if (!fn) return new Response('down', { status: 503 });
    const out = fn(body.method, body.params);
    return new Response(JSON.stringify(out && out.error ? { jsonrpc: '2.0', id: 1, error: out.error } : { jsonrpc: '2.0', id: 1, result: out }), { status: 200 });
  };
  return () => { globalThis.fetch = real; };
}
const withEnv = async (urls, fn) => {
  process.env.EVM_RPC_ETHEREUM = urls;
  try { return await fn(); } finally { delete process.env.EVM_RPC_ETHEREUM; }
};

test('snapshot: the two freshest nodes are compared and the higher block wins', async () => {
  const restore = nodes({
    'a.test': (m) => (m === 'eth_blockNumber' ? '0x64' : '0xaa'), // block 100, lagging
    'b.test': (m) => (m === 'eth_blockNumber' ? '0x65' : '0xbb'), // block 101
  });
  try {
    const r = await withEnv('https://a.test,https://b.test', () => evm.snapshot('ethereum', (url, bh) => evm.call(url, 'eth_getBalance', ['0x0', bh])));
    assert.equal(r.block, 101);
    assert.equal(r.value, '0xbb');
  } finally { restore(); }
});

test('snapshot: a node that refuses archive or is rate limited is skipped, a revert is an answer', async () => {
  let restore = nodes({ 'a.test': () => ({ error: { code: -32000, message: 'Archive requests require a personal token.' } }), 'b.test': (m) => (m === 'eth_blockNumber' ? '0x10' : '0x1') });
  try {
    const r = await withEnv('https://a.test,https://b.test', () => evm.snapshot('ethereum', (url) => evm.call(url, 'eth_getBalance', ['0x0', 'latest'])));
    assert.equal(r.block, 16);
  } finally { restore(); }
  restore = nodes({ 'a.test': (m) => (m === 'eth_blockNumber' ? '0x10' : { error: { code: 3, message: 'execution reverted' } }), 'b.test': (m) => (m === 'eth_blockNumber' ? '0x10' : { error: { code: 3, message: 'execution reverted' } }) });
  try {
    await assert.rejects(withEnv('https://a.test,https://b.test', () => evm.snapshot('ethereum', (url) => evm.call(url, 'eth_call', [{}, 'latest']))), (e) => e.code === 'rpc_error' && !e.soft);
  } finally { restore(); }
});

test('snapshot: when no node answers the miner says so with a typed failure', async () => {
  const restore = nodes({});
  try {
    await assert.rejects(withEnv('https://a.test', () => evm.snapshot('ethereum', () => '0x')), (e) => e.code === 'upstream_error');
  } finally { restore(); }
});

test('pinned: history is read from an archive node first, and every refusal ends in a typed upstream error', async () => {
  const calls = [];
  const restore = nodes({
    'eth.drpc.org': (m) => (m === 'eth_getBalance' ? '0x10' : '0x1'),
    'a.test': () => ({ error: { code: -32000, message: 'Archive requests require a personal token.' } }),
  }, calls);
  try {
    const r = await withEnv('https://a.test', () => evm.pinned('ethereum', 1000, (url, bh) => evm.call(url, 'eth_getBalance', ['0x0', bh])));
    assert.equal(r.value, '0x10');
    assert.equal(calls[0].split(' ')[0], 'eth.drpc.org'); // the archive list goes first
  } finally { restore(); }
  const refuse = nodes(Object.fromEntries([...evm.CHAINS.ethereum.rpcs, 'https://a.test'].map((u) => [new URL(u).host, () => ({ error: { code: -32000, message: 'Archive requests require a personal token.' } })])));
  try {
    await assert.rejects(withEnv('https://a.test', () => evm.pinned('ethereum', 5, (url) => evm.call(url, 'eth_getBalance', ['0x0', '0x5']))), (e) => e.code === 'upstream_error' && e.reason === 'archive_unavailable');
  } finally { refuse(); }
});

test('token list: symbols resolve per chain and a 0x address is matched back to its symbol', () => {
  assert.equal(lookup('ethereum', 'usdc').address, USDC_ETH);
  assert.equal(lookup('base', 'USDC').decimals, 6);
  assert.equal(lookup('bsc', 'USDT').decimals, 18); // BNB Chain's USDT has 18 decimals
  assert.equal(lookup('ethereum', USDC_ETH.toLowerCase()).symbol, 'USDC');
  assert.equal(lookup('ethereum', '0x1111111111111111111111111111111111111111').listed, false);
  assert.equal(lookup('ethereum', 'NOPE'), null);
  assert.equal(isNative('', 'ETH'), true);
  assert.equal(isNative('eth', 'ETH'), true);
  assert.equal(isNative('WETH', 'ETH'), false);
});

const fakeEvm = (over = {}) => ({
  ...evm,
  account: async () => ({ wei: 1_500_000_000_000_000_000n, nonce: 7, isContract: false, block: 100, url: 'x' }),
  erc20Balance: async () => ({ raw: 2_500_000n, decimals: 6, symbol: 'USDC', block: 101 }),
  erc20Info: async () => ({ symbol: 'USDC', name: 'USD Coin', decimals: 6, supply: 4_230_918_650_070_975n, block: 55 }),
  head: async () => 1000,
  ...over,
});

test('balance: an EVM address answers for the native coin and for a token by symbol or address', async () => {
  const native = await balance.answer({ address: VITALIK, chain: 'ethereum' }, { evm: fakeEvm() });
  assert.equal(native.balance, 1.5);
  assert.equal(native.token_symbol, 'ETH');
  assert.equal(native.block_number, 100);
  const usdc = await balance.answer({ address: VITALIK, chain: 'base', token: 'USDC' }, { evm: fakeEvm() });
  assert.equal(usdc.balance, 2.5);
  assert.equal(usdc.token_address, lookup('base', 'USDC').address);
  const byAddr = await balance.answer({ address: VITALIK, chain: 'ethereum', token: USDC_ETH }, { evm: fakeEvm() });
  assert.equal(byAddr.confidence, 0.98);
  await assert.rejects(balance.answer({ address: VITALIK, chain: 'ethereum', token: 'JUP' }, { evm: fakeEvm(), resolveSymbol: async () => null }), (e) => e.code === 'unknown_token');
});

test('supply: an EVM token is read on its chain, and a symbol with no Solana token falls back to Ethereum', async () => {
  const base = await supply.answer({ token: 'USDC', chain: 'base' }, { evm: fakeEvm() });
  assert.equal(base.total_supply, 4_230_918_650.070975);
  assert.equal(base.chain, 'base');
  const uni = await supply.answer({ token: 'UNI' }, { evm: fakeEvm(), resolveToken: async () => { throw Object.assign(new Error('x'), { code: 'unknown_token' }); }, sol: {} });
  assert.equal(uni.chain, 'ethereum');
  await assert.rejects(supply.answer({ token: 'NOPEZ' }, { evm: fakeEvm(), resolveSymbol: async () => null, resolveToken: async () => { throw Object.assign(new Error('x'), { code: 'unknown_token' }); }, sol: {} }), (e) => e.code === 'unknown_token');
  await assert.rejects(supply.answer({ token: 'USDC', chain: 'cosmos' }, { evm: fakeEvm() }), (e) => e.code === 'unsupported_chain' && e.supported_chains[0] === 'solana');
});

const TRANSFER = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';
const topicOf = (a) => `0x${a.toLowerCase().replace(/^0x/, '').padStart(64, '0')}`;
const receipt = (status = '0x1') => ({
  status, blockNumber: '0x64', gasUsed: '0xea60', effectiveGasPrice: '0x3b9aca00', from: VITALIK, to: USDC_ETH,
  logs: [{ address: USDC_ETH, topics: [TRANSFER, topicOf(VITALIK), topicOf('0x000000000000000000000000000000000000dEaD')], data: `0x${(35_500_000n).toString(16).padStart(64, '0')}` }],
});

test('tx: an EVM transaction is decoded into status, fee and the token transfers a treasury checks', async () => {
  const found = { tx: { from: VITALIK, to: USDC_ETH, value: '0x0', input: '0xa9059cbb0000', nonce: '0x5', gasPrice: '0x3b9aca00' }, receipt: receipt(), head: 110, timestamp: 1796061114 };
  const a = await tx.answer({ tx_hash: `0x${'ab'.repeat(32)}`, chain: 'ethereum' }, { evm: fakeEvm({ transaction: async () => found }) });
  assert.equal(a.status, 'confirmed');
  assert.equal(a.block_number, 100);
  assert.equal(a.confirmations, 11);
  assert.equal(a.to_label, 'USDC');
  assert.equal(a.gas_used, 60000);
  assert.equal(a.fee_native, 0.00006); // 60000 gas at 1 gwei
  assert.equal(a.method_selector, '0xa9059cbb');
  assert.deepEqual(a.token_transfers[0].amount, 35.5);
  assert.equal(a.token_changes.find((x) => x.owner.toLowerCase() === VITALIK.toLowerCase()).change, -35.5);
  const bad = await tx.answer({ tx_hash: `0x${'ab'.repeat(32)}`, chain: 'ethereum' }, { evm: fakeEvm({ transaction: async () => ({ ...found, receipt: receipt('0x0') }) }) });
  assert.equal(bad.status, 'reverted');
  const none = await tx.answer({ tx_hash: `0x${'cd'.repeat(32)}`, chain: 'base' }, { evm: fakeEvm({ transaction: async () => null }) });
  assert.equal(none.status, 'not_found');
  // No chain named: every chain is searched and the one that has it answers.
  const where = await tx.answer({ tx_hash: `0x${'ab'.repeat(32)}` }, { evm: fakeEvm({ transaction: async (c) => (c === 'base' ? found : null) }) });
  assert.equal(where.chain, 'base');
  // An outage on every chain is an error, not "not found".
  await assert.rejects(tx.answer({ tx_hash: `0x${'ab'.repeat(32)}`, chain: 'base' }, { evm: fakeEvm({ transaction: async () => { throw evm.CHAINS && Object.assign(new Error('down'), { code: 'upstream_error' }); } }) }), (e) => e.code === 'upstream_error');
});

test('gas: price in gwei, transfer cost in dollars and the OP Stack data fee', async () => {
  const e = fakeEvm({ gasPrice: async () => ({ wei: 50_000_000n, nodes: 3, baseFeeWei: 40_000_000n, block: 9, gasUsedPct: 41.2 }), nativePrice: async () => 2000, l1DataFee: async (c) => (c === 'base' ? 600_000_000n : null) });
  const eth = await gas.answer({ chain: 'ethereum' }, { evm: e });
  assert.equal(eth.gas_price_gwei, 0.05);
  assert.equal(eth.transfer_fee_usd, 0.0021);
  assert.equal(eth.l1_data_fee_usd, null);
  assert.equal(eth.confidence, 0.97);
  const base = await gas.answer({ chain: 'base' }, { evm: e });
  assert.ok(base.l1_data_fee_usd > 0);
  const polygon = await gas.answer({ chain: 'matic' }, { evm: e });
  assert.equal(polygon.native_symbol, 'POL');
  const noPrice = await gas.answer({ chain: 'bsc' }, { evm: { ...e, nativePrice: async () => { throw new Error('x'); } } });
  assert.equal(noPrice.transfer_fee_usd, null);
  assert.equal(noPrice.gas_price_gwei, 0.05); // the scored field never depends on the price feed
  await assert.rejects(gas.answer({ chain: 'solana' }, { evm: e }), (x) => x.code === 'unsupported_chain');
});

test('onchain metric: balance in gwei and transaction count at a block, with the block validated', async () => {
  const e = fakeEvm();
  const a = await metric.answer({ address: VITALIK, chain: 'ethereum', block: '500' }, { evm: e });
  assert.equal(a.balance_gwei, 1_500_000_000);
  assert.equal(a.tx_count, 7);
  assert.equal(a.block, 100);
  assert.equal(a.block_requested, 500);
  assert.equal((await metric.answer({ address: VITALIK, block: 'latest' }, { evm: e })).block_requested, 'latest');
  await assert.rejects(metric.answer({ address: VITALIK, chain: 'ethereum', block: '5000' }, { evm: e }), (x) => x.code === 'bad_input' && /future/.test(x.message));
  await assert.rejects(metric.answer({ address: 'vitalik' }, { evm: e }), (x) => x.code === 'bad_input');
  await assert.rejects(metric.answer({ address: VITALIK, block: '-1' }, { evm: e }), (x) => x.code === 'bad_input');
  await assert.rejects(metric.answer({ address: VITALIK, metric: 'holders' }, { evm: e }), (x) => x.code === 'bad_input');
});

const beaconFake = (over = {}) => ({
  validator: async () => ({ index: '400000', balance: '32000203420', status: 'active_ongoing', validator: { pubkey: '0x' + 'b7'.repeat(48), withdrawal_credentials: '0x01' + '0'.repeat(62), effective_balance: '32000000000', slashed: false, activation_epoch: '124653', exit_epoch: '18446744073709551615' } }),
  finalizedEpoch: async () => 1000,
  attestationRewards: async (epoch) => ({ epoch, parts: { head: 2111, target: 3930, source: 2116, inactivity: 0 }, actual: 8157 - 100, ideal: [{ effective_balance: '32000000000', head: '2111', target: '3930', source: '2116', inactivity: '0' }], sum: (o) => Number(o.head) + Number(o.target) + Number(o.source) + Number(o.inactivity ?? 0) }),
  epochOrNull: (v) => (String(v) === '18446744073709551615' ? null : Number(v)),
  credentialType: (wc) => (wc.startsWith('0x01') ? 'execution' : 'bls'),
  ...over,
});

test('validator: effective balance in gwei, status and attestation efficiency against a perfect validator', async () => {
  const a = await validator.answer({ validator_index: '400000' }, { beacon: beaconFake() });
  assert.equal(a.effective_balance, 32_000_000_000);
  assert.equal(a.status, 'active_ongoing');
  assert.equal(a.exit_epoch, null);
  assert.equal(a.attestation_epoch, 999);
  assert.equal(a.attestation_efficiency_pct, 98.77);
  assert.equal(a.withdrawal_credentials_type, 'execution');
  const exited = await validator.answer({ validator_index: '1000' }, { beacon: beaconFake({ validator: async () => ({ index: '1000', balance: '0', status: 'withdrawal_done', validator: { pubkey: '0x' + '11'.repeat(48), withdrawal_credentials: '0x01' + '0'.repeat(62), effective_balance: '0', slashed: false, activation_epoch: '0', exit_epoch: '200316' } }) }) });
  assert.equal(exited.effective_balance, 0);
  assert.equal(exited.attestation_efficiency_pct, null); // an exited validator has no duties to grade
  await assert.rejects(validator.answer({ validator_index: 'abc' }, { beacon: beaconFake() }), (e) => e.code === 'bad_input');
  await assert.rejects(validator.answer({ validator_index: '5', chain: 'base' }, { beacon: beaconFake() }), (e) => e.code === 'unsupported_chain');
});

test('scoring profiles: gas tolerates a quarter, a balance at a block and an effective balance must match', () => {
  assert.equal(judgeIntent('GAS_PRICE_GENERAL', 0.056, 0.056).verdict, 'agrees');
  assert.equal(judgeIntent('GAS_PRICE_GENERAL', 0.062, 0.056).verdict, 'agrees'); // 11% off still counts
  assert.equal(judgeIntent('GAS_PRICE_GENERAL', 0.07, 0.056).verdict, 'loose'); // 25% off earns half
  assert.equal(judgeIntent('GAS_PRICE_GENERAL', 0.2, 0.056).verdict, 'disagrees');
  assert.equal(judgeIntent('ONCHAIN_METRIC_VERIFY_GENERAL', 5_801_590_281.2, 5_801_590_281.2).score, 10000);
  assert.equal(judgeIntent('ONCHAIN_METRIC_VERIFY_GENERAL', 5_900_000_000, 5_801_590_281.2).verdict, 'disagrees');
  assert.equal(judgeIntent('VALIDATOR_PERFORMANCE_VERIFY_GENERAL', 32_000_000_000, 32_000_000_000).score, 10000);
  assert.equal(judgeIntent('VALIDATOR_PERFORMANCE_VERIFY_GENERAL', 0, 0).verdict, 'agrees');
});

test('evaluator rows for the three EVM intents pass the pool checks and never put the right answer on both sides', async () => {
  const { makers } = await import('../evaluator/build.mjs');
  const { rowProblems } = await import('../evaluator/quality.js');
  const gasA = { chain: 'base', native_symbol: 'ETH', gas_price_gwei: 0.006, transfer_fee_usd: 0.000214, native_price_usd: 1698.2, block_number: 64620248, as_of: '2026-12-01T09:00:00Z', explorer: 'https://basescan.org' };
  const metricA = { address: VITALIK, chain: 'ethereum', block: 18000000, balance_gwei: 3933801546759.39, balance_native: 3933.80154, tx_count: 1038, as_of: '2026-12-01T09:00:00Z', explorer: `https://etherscan.io/address/${VITALIK}` };
  const valA = { validator_index: 400000, status: 'active_ongoing', effective_balance: 32_000_000_000, balance_gwei: 32_000_203_420, as_of: '2026-12-01T09:00:00Z', explorer: 'https://beaconcha.in/validator/400000' };
  const exited = { ...valA, validator_index: 1000000, status: 'withdrawal_done', effective_balance: 0, balance_gwei: 0 };
  for (const [cap, a, q, intent] of [['gas', gasA, { chain: 'base' }, 'GAS_PRICE_GENERAL'], ['onchain-metric', metricA, { _label: 'vitalik.eth' }, 'ONCHAIN_METRIC_VERIFY_GENERAL'], ['validator', valA, {}, 'VALIDATOR_PERFORMANCE_VERIFY_GENERAL'], ['validator', exited, {}, 'VALIDATOR_PERFORMANCE_VERIFY_GENERAL']]) {
    for (let i = 0; i < 8; i++) {
      for (const r of await makers[cap].rows(a, q, i)) {
        const { _mode, ...rest } = r;
        assert.ok(_mode, `${cap} names the kind of wrong answer`);
        assert.deepEqual(rowProblems({ ...rest, intent_id: intent }, intent), [], `${cap} ${_mode}: ${r.rejected}`);
        assert.notEqual(r.chosen, r.rejected);
      }
    }
  }
  assert.equal((await makers.gas.cases()).length, 7);
  assert.ok((await makers['onchain-metric'].cases(40)).every((c) => /^\d+$/.test(c.block)));
});

test('chain names are understood the way people write them', () => {
  for (const [input, want] of [['Ethereum Mainnet', 'ethereum'], ['arbitrum-one', 'arbitrum'], ['BNB Smart Chain', 'bsc'], ['eth_mainnet', 'ethereum'], ['Polygon PoS', 'polygon'], ['OP Mainnet', 'optimism'], ['Avalanche C-Chain', 'avalanche'], ['8453', 'base'], ['MATIC', 'polygon']]) assert.equal(evm.chainOf(input), want, input);
  assert.equal(evm.chainOf('zksync'), null);
});

test('a chain written after the token is split off, and only when it is a known chain', () => {
  assert.deepEqual(evm.splitChainSuffix('USDC on Base'), { token: 'USDC', chain: 'base' });
  assert.deepEqual(evm.splitChainSuffix('WETH (Arbitrum)'), { token: 'WETH', chain: 'arbitrum' });
  assert.deepEqual(evm.splitChainSuffix('wrapped ether on arbitrum one'), { token: 'wrapped ether', chain: 'arbitrum' });
  assert.deepEqual(evm.splitChainSuffix(`${USDC_ETH} Ethereum`), { token: USDC_ETH, chain: 'ethereum' });
  assert.deepEqual(evm.splitChainSuffix('USDC solana'), { token: 'USDC', chain: 'solana' });
  assert.equal(evm.splitChainSuffix('OP'), null); // a symbol that is also a chain alias stays a symbol
  assert.equal(evm.splitChainSuffix('UNI'), null);
});

test('supply: the chain may come inside the token text, as the intent describes it', async () => {
  const a = await supply.answer({ token: 'USDC on Base' }, { evm: fakeEvm() });
  assert.equal(a.chain, 'base');
  assert.equal(a.token_address, lookup('base', 'USDC').address);
  const sol = await supply.answer({ token: 'JUP on Solana' }, {
    evm: fakeEvm(), resolveToken: async (t) => { assert.equal(t, 'JUP'); return { mint: 'M', symbol: 'JUP', totalSupply: 5, verified: true }; },
    sol: { tokenSupply: async () => ({ raw: 5n, decimals: 0, ui: 5, slot: 1 }), mintInfo: async () => new Map([['M', { mintAuthority: null }]]) },
  });
  assert.equal(sol.chain, 'solana');
});

test('balance: an ENS name is resolved on Ethereum and its balance read on the chain asked for', async () => {
  const e = fakeEvm({ resolveEns: async (n) => ({ address: VITALIK, name: n }) });
  const a = await balance.answer({ address: 'vitalik.eth', chain: 'base' }, { evm: e });
  assert.equal(a.address, VITALIK);
  assert.equal(a.ens_name, 'vitalik.eth');
  assert.equal(a.chain, 'base');
  const m = await metric.answer({ address: 'vitalik.eth', block: 'latest' }, { evm: e });
  assert.equal(m.ens_name, 'vitalik.eth');
  await assert.rejects(balance.answer({ address: 'nobody.eth', chain: 'ethereum' }, { evm: fakeEvm({ resolveEns: async () => { throw Object.assign(new Error('no resolver'), { code: 'not_found' }); } }) }), (x) => x.code === 'not_found');
});

test('the wider token list answers for symbols the verified list lacks, and a contract that calls itself something else is refused', async () => {
  clearMemo();
  const list = { getJson: async () => ({ tokens: [{ chainId: 1, address: '0x6982508145454Ce325dDbE47a25d4ec3d2311933', symbol: 'PEPE', decimals: 18 }, { chainId: 1, address: '0x6982508145454Ce325dDbE47a25d4ec3d2311933', symbol: 'DUPE', decimals: 18 }, { chainId: 999, address: '0x0000000000000000000000000000000000000001', symbol: 'X', decimals: 1 }] }) };
  assert.equal((await resolveSymbol('ethereum', 'USDC', list)).listed, true); // the verified list first
  const pepe = await resolveSymbol('ethereum', 'pepe', list);
  assert.deepEqual({ symbol: pepe.symbol, listed: pepe.listed, from: pepe.from }, { symbol: 'PEPE', listed: false, from: 'token list' });
  assert.equal(await resolveSymbol('base', 'PEPE', list), null);
  assert.equal(await resolveSymbol('ethereum', 'bad symbol!', list), null);
  assert.equal(sameSymbol('USDC', 'usdc'), true);
  assert.equal(sameSymbol('USDC.e', 'USDC'), false);
  clearMemo();
  // An unlisted token whose contract calls itself something else is not read as the token that was asked for.
  const e = fakeEvm({ erc20Balance: async () => ({ raw: 1n, decimals: 18, symbol: 'SCAM', block: 5 }) });
  await assert.rejects(balance.answer({ address: VITALIK, chain: 'ethereum', token: 'PEPE' }, { evm: e, resolveSymbol: (c, s) => resolveSymbol(c, s, list) }), (x) => x.code === 'unknown_token' && /calls itself SCAM/.test(x.message));
  clearMemo();
  const ok = fakeEvm({ erc20Balance: async () => ({ raw: 5_000_000_000_000_000_000n, decimals: 18, symbol: 'PEPE', block: 5 }) });
  const r = await balance.answer({ address: VITALIK, chain: 'ethereum', token: 'PEPE' }, { evm: ok, resolveSymbol: (c, s) => resolveSymbol(c, s, list) });
  assert.equal(r.balance, 5);
  assert.equal(r.confidence, 0.93);
  assert.ok(typeof loadTokenList === 'function');
});

test('the benchmark has cases for every capability it can buy, and each case carries the required parameters', async () => {
  const { readFileSync, existsSync } = await import('node:fs');
  const { CAPABILITIES } = await import('../web/js/catalog.js');
  for (const c of CAPABILITIES.filter((x) => x.name !== 'liquidity')) {
    const file = new URL(`../agent/cases/${c.name}.json`, import.meta.url);
    assert.ok(existsSync(file), `agent/cases/${c.name}.json`);
    const cases = JSON.parse(readFileSync(file, 'utf8'));
    assert.ok(cases.length >= 2, c.name);
    for (const k of cases) for (const p of c.params.filter((x) => x.required && x.name !== 'chain')) assert.ok(k.params[p.name], `${c.name} case "${k.name}" misses ${p.name}`);
  }
});

test('chains: seven everywhere, eighteen for gas; a sentence names its chain only where the word clearly means one', () => {
  assert.equal(evm.CHAIN_NAMES.length, 7);
  assert.equal(evm.GAS_CHAIN_NAMES.length, 18);
  assert.equal(evm.chainOf('mantle'), null, 'the other miners never see the extra chains');
  assert.equal(evm.chainOf('Mantle L2', { extras: true }), 'mantle');
  assert.equal(evm.chainOf('zkSync Era', { extras: true }), 'zksync');
  assert.equal(evm.chainOf('59144', { extras: true }), 'linea');
  assert.throws(() => evm.resolveChain('gnosis'), (e) => e.code === 'unsupported_chain');
  assert.equal(evm.resolveChain('gnosis', { extras: true }), 'gnosis');
  const at = (t) => evm.chainFromText(t);
  assert.equal(at('What is the gas price on Base right now?'), 'base');
  assert.equal(at('Price out a Uniswap swap on Base at the current gas price'), 'base');
  assert.equal(at('what is the base fee'), null, 'base fee is not the chain');
  assert.equal(at('base fee of mainnet block 26451769'), null);
  assert.equal(at('Fee estimate for an ERC-20 transfer on Polygon PoS'), 'polygon');
  assert.equal(at('Mantle L2 standard MNT transfer'), 'mantle');
  assert.equal(at('Audit Linea zkEVM dynamic fee manager'), 'linea');
  assert.equal(at('gas on op mainnet'), 'optimism');
  assert.equal(at('a sonic boom'), null);
  assert.equal(at('Sui native transfer'), null);
  assert.equal(at('BNB Smart Chain'), 'bsc');
});

test('gas: a chain comes from a name, a sentence or a chain id; one this miner does not read is refused by name, never answered as Ethereum', async () => {
  const e = fakeEvm({ gasPrice: async () => ({ wei: 6_000_000n, nodes: 2, baseFeeWei: 5_000_000n, tipWei: 1_000_000n, block: 65_000_000, gasUsedPct: 17.7, txCount: 33, gasLimit: 40_000_000, gasUsed: 7_080_000 }), nativePrice: async () => 2000, l1DataFee: async () => null });
  const via = async (q) => (await gas.answer(q, { evm: e })).chain;
  assert.equal(await via({ chain: 'Base' }), 'base');
  assert.equal(await via({ chain: 'Mantle L2' }), 'mantle');
  assert.equal(await via({ chain: 'gnosis' }), 'gnosis');
  assert.equal(await via({ chain: '324' }), 'zksync');
  assert.equal(await via({ query: 'What is the gas price on Polygon PoS right now?' }), 'polygon');
  assert.equal(await via({ question: 'Price out a Uniswap swap on Base' }), 'base');
  assert.equal(await via({ network: 'arbitrum' }), 'arbitrum');
  assert.equal(await via({ chain: 'mainnet' }), 'ethereum');
  assert.equal(await via({}), 'ethereum', 'no chain named means Ethereum mainnet');
  assert.equal(await via({ query: 'how does eth_estimateGas fail' }), 'ethereum');
  for (const bad of ['sui', 'solana', 'cosmos']) await assert.rejects(gas.answer({ chain: bad }, { evm: e }), (x) => x.code === 'unsupported_chain' && x.supported_chains.includes('gnosis'));
});

test('gas: one plain sentence leads with the price, base fee, tip, fullness, three costs and a fee level, and the old fields stay', async () => {
  const e = fakeEvm({ gasPrice: async () => ({ wei: 6_004_177n, nodes: 3, baseFeeWei: 5_004_177n, tipWei: 1_000_000n, block: 65_371_753, gasUsedPct: 17.7, txCount: 33, gasLimit: 40_000_000, gasUsed: 7_080_000 }), nativePrice: async () => 1661.39, l1DataFee: async () => 600_000_000n });
  const a = await gas.answer({ chain: 'base' }, { evm: e });
  assert.match(a.answer, /^Base gas price is 0\.00600418 gwei \(6004177 wei\) at block 65,371,753, with a base fee of 0\.00500418 gwei and a priority tip of about 0\.001 gwei\./);
  assert.match(a.answer, /17\.7% full with 33 transactions/);
  assert.match(a.answer, /A plain native transfer \(about 21,000 gas\) costs about 0\.000000126 ETH \(\$0\.00021\), an ERC-20 transfer \(about 65,000 gas\) about/);
  assert.match(a.answer, /Fee level: very low/);
  assert.match(a.answer, /data fee/);
  assert.equal(a.answer, a.summary);
  assert.equal(a.chain, 'base');
  assert.equal(a.chain_name, 'Base');
  assert.equal(a.gas_price_gwei, 0.006004177);
  assert.equal(a.operations.length, 3);
  assert.equal(a.operations[2].gas, 150_000);
  assert.equal(a.fee_level, 'very low');
  assert.equal(gas.feeLevel(0.5), 'moderate');
  assert.equal(gas.feeLevel(12), 'very high');
  assert.equal(gas.feeLevel(null), null);
  const noTip = await gas.answer({ chain: 'bsc' }, { evm: fakeEvm({ gasPrice: async () => ({ wei: 50_000_000n, nodes: 1, baseFeeWei: null, block: 9, gasUsedPct: null }), nativePrice: async () => { throw new Error('x'); }, l1DataFee: async () => null }) });
  assert.doesNotMatch(noTip.answer, /priority tip|base fee/);
  assert.equal(noTip.transfer_fee_usd, null);
  assert.equal(noTip.fee_level, null);
  assert.equal(gas.plain(0.000000126), '0.000000126');
  assert.equal(gas.plain(277.426924), '277.427');
  assert.equal(gas.plain(15823), '15,823');
});

test('gas: a named block answers with its base fee, gas limit, fullness and burn, and refuses a block that does not exist', async () => {
  const blockDetail = async (c, n) => (n === 26451769 ? { number: n, timestamp: 1795123043, baseFeeWei: 357_239_551n, gasUsed: 21_576_389, gasLimit: 60_000_000, txCount: 198 } : null);
  const e = fakeEvm({ blockDetail, nativePrice: async () => 2000 });
  const a = await gas.answer({ chain: 'ethereum', block: '26451769' }, { evm: e });
  assert.equal(a.mode, 'block');
  assert.equal(a.gas_price_gwei, 0.357239551, 'for a named block the scored price is that block base fee');
  assert.equal(a.gas_limit, 60_000_000);
  assert.match(a.answer, /^The base fee per gas in Ethereum block 26,451,769 was 0\.35724 gwei \(357239551 wei\)/);
  assert.match(a.answer, /36% full\), held 198 transactions and burned about 0\.007708 ETH/);
  const viaText = await gas.answer({ query: 'Gas price check: base fee of Ethereum mainnet block 26,451,769 (gwei).' }, { evm: e });
  assert.equal(viaText.block_number, 26451769);
  assert.equal(gas.blockOf({ chain: 'ethereum mainnet block 26451769' }), 26451769);
  assert.equal(gas.blockOf({ block: 'latest' }), null);
  assert.throws(() => gas.blockOf({ block: 'soon' }), (x) => x.code === 'bad_input');
  await assert.rejects(gas.answer({ chain: 'ethereum', block: '99999999999' }, { evm: e }), (x) => x.code === 'not_found');
});
