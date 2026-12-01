import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { PROGRAMS, decodePool, pickOwnedVaults, toBase58, fromBase58 } from '../lib/pools.js';
import { tokenQuery, resolveToken, _clearTokenMemo } from '../lib/tokens.js';
import { poolQuery } from '../lib/resolve.js';
import * as balance from '../lib/miners/balance.js';
import * as tx from '../lib/miners/tx.js';
import * as supply from '../lib/miners/supply.js';
import * as market from '../lib/miners/market.js';
import * as tvl from '../lib/miners/tvl.js';
import * as price from '../lib/miners/price.js';
import * as liquidity from '../lib/miners/liquidity.js';
import { failureBody, readQuery, refusal, serve, MODULES } from '../lib/miners/index.js';
import { fail } from '../lib/miners/common.js';
import { getTx } from '../web/js/api.js';
import { CAPABILITIES, byName } from '../web/js/catalog.js';
import * as evm from '../lib/evm.js';
import { summarizePairs } from '../lib/dexscreener.js';

const key = (n) => { const b = Buffer.alloc(32); b.fill(n); return b; };
const addr = (n) => toBase58(key(n));
const USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
const JUP = 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN';
const jupRecord = (over = {}) => ({ id: JUP, symbol: 'JUP', name: 'Jupiter', decimals: 6, isVerified: true, liquidity: 3_900_000, usdPrice: 0.24, mcap: 800_000_000, fdv: 1_650_000_000, circSupply: 3_300_000_000, totalSupply: 6_861_485_608.794996, holderCount: 835_000, stats24h: { buyVolume: 3_000_000, sellVolume: 3_100_000, buyOrganicVolume: 400_000, sellOrganicVolume: 430_000 }, ...over });

test('the new pool layouts are listed with distinct offsets and decode at them', () => {
  for (const v of ['Raydium AMM v4', 'Raydium CPMM', 'PumpSwap', 'Meteora DAMM v2', 'Orca legacy pool']) assert.ok(Object.values(PROGRAMS).some((p) => p.venue === v), v);
  const [program] = Object.entries(PROGRAMS).find(([, p]) => p.venue === 'Raydium AMM v4');
  const data = Buffer.alloc(752);
  key(1).copy(data, 400); key(2).copy(data, 336); key(3).copy(data, 432); key(4).copy(data, 368);
  const d = decodePool(program, data);
  assert.deepEqual([d.mintA, d.vaultA, d.mintB, d.vaultB], [addr(1), addr(2), addr(3), addr(4)]);
});

test('base58 decode is the inverse of encode for public keys', () => {
  for (let i = 0; i < 20; i++) { const b = randomBytes(32); assert.deepEqual(fromBase58(toBase58(b)), b); }
  assert.deepEqual(fromBase58('11111111111111111111111111111111'), Buffer.alloc(32));
  assert.throws(() => fromBase58('0OIl'));
});

test('a pool that owns its vaults is read from the two funded accounts its data points at', () => {
  const data = Buffer.concat([Buffer.alloc(8), key(10), key(11), Buffer.alloc(16)]);
  const accounts = [
    { pubkey: addr(10), mint: USDC, raw: 2_700_000_000_000n, amount: 2_700_000, decimals: 6 },
    { pubkey: addr(11), mint: 'So11111111111111111111111111111111111111112', raw: 20_000_000_000_000n, amount: 20_000, decimals: 9 },
    { pubkey: addr(12), mint: 'Spam111111111111111111111111111111111111111', raw: 10n, amount: 10, decimals: 0 }, // an airdrop, not referenced
  ];
  const [a, b] = pickOwnedVaults(data, accounts);
  assert.deepEqual([a.pubkey, b.pubkey].sort(), [addr(10), addr(11)].sort());
  assert.throws(() => pickOwnedVaults(data, accounts.slice(0, 1)), (e) => e.code === 'unsupported_venue');
  assert.throws(() => pickOwnedVaults(Buffer.alloc(64), accounts), (e) => e.code === 'unsupported_venue');
});

test('token text is cleaned to a symbol or a mint and other chains are refused', () => {
  assert.deepEqual(tokenQuery('$JUP'), { kind: 'symbol', value: 'JUP' });
  assert.deepEqual(tokenQuery('JUP on Solana'), { kind: 'symbol', value: 'JUP' });
  assert.deepEqual(tokenQuery('Jupiter (JUP)'), { kind: 'symbol', value: 'JUP' });
  assert.deepEqual(tokenQuery('the BONK token'), { kind: 'symbol', value: 'BONK' });
  assert.deepEqual(tokenQuery(`supply of ${JUP}`), { kind: 'mint', value: JUP });
  assert.throws(() => tokenQuery('0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913'), (e) => e.code === 'unsupported_chain');
  assert.throws(() => tokenQuery('USDC on base'), (e) => e.code === 'unsupported_chain');
  assert.throws(() => tokenQuery(''), (e) => e.code === 'bad_input');
});

test('a symbol resolves to the verified token, never to a deeper scam copy', async () => {
  _clearTokenMemo();
  const scam = jupRecord({ id: addr(50), isVerified: false, liquidity: 50_000_000 });
  const deps = { tokenSearch: async () => [scam, jupRecord()], now: () => 1 };
  const t = await resolveToken('JUP', { deps });
  assert.equal(t.mint, JUP);
  assert.equal(t.sameSymbol, 1);
  _clearTokenMemo();
  await assert.rejects(resolveToken('JUP', { requireVerified: true, deps: { tokenSearch: async () => [scam], now: () => 1 } }), (e) => e.code === 'unknown_token');
});

test('BTC is priced through its bridged token but refused for supply and market questions', async () => {
  _clearTokenMemo();
  const wbtc = { id: '3NZ9JMVBmGAqocybic2c7LQCJScmgsAZ6vQqTDzcqmJh', symbol: 'WBTC', name: 'Wrapped BTC (Portal)', decimals: 8, isVerified: true, liquidity: 28e6, usdPrice: 59000 };
  const junk = { id: addr(60), symbol: 'BTC', name: 'Not Bitcoin', decimals: 6, isVerified: false, liquidity: 800_000 };
  const deps = { tokenSearch: async (q) => (q === wbtc.id ? [wbtc] : [junk]), now: () => 1 };
  const t = await resolveToken('BTC', { requireVerified: true, allowAlias: true, deps });
  assert.equal(t.mint, wbtc.id);
  assert.equal(t.via, 'Wrapped BTC (Portal)');
  await assert.rejects(resolveToken('BTC', { nativeOnly: true, deps }), (e) => e.code === 'unsupported_chain');
});

const solDeps = (over = {}) => ({
  ADDRESS: /^[1-9A-HJ-NP-Za-km-z]{32,44}$/, WSOL: 'So11111111111111111111111111111111111111112',
  parsedAccounts: async () => [{ owner: '11111111111111111111111111111111', data: ['', 'base64'] }],
  nativeBalance: async () => ({ lamports: 34_599_243_844n, sol: 34.599243844, slot: 100 }),
  tokenBalance: async () => ({ raw: 3_000_000n, decimals: 6, ui: 3, accounts: [{ address: addr(20), amount: 1 }, { address: addr(21), amount: 2 }], slot: 101 }),
  ...over,
});
const resolveJup = async () => ({ mint: JUP, symbol: 'JUP', decimals: 6, verified: true, matchedBy: 'symbol', listed: true });

test('balance: native SOL, a token summed over accounts and a token account read from itself', async () => {
  const native = await balance.answer({ address: addr(5), chain: 'solana' }, { sol: solDeps(), resolveToken: resolveJup });
  assert.equal(native.balance, 34.599243844);
  assert.equal(native.token_symbol, 'SOL');
  assert.equal(native.raw_amount, '34599243844');
  const tok = await balance.answer({ address: addr(5), chain: 'Solana', token: 'JUP' }, { sol: solDeps(), resolveToken: resolveJup });
  assert.equal(tok.balance, 3);
  assert.equal(tok.accounts, 2);
  const ta = await balance.answer({ address: addr(6), chain: 'solana' }, { resolveToken: resolveJup, sol: solDeps({ parsedAccounts: async () => [{ owner: 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA', data: { parsed: { type: 'account', info: { mint: JUP, owner: addr(7), tokenAmount: { amount: '1500000', decimals: 6, uiAmountString: '1.5' } } } } }] }) });
  assert.equal(ta.balance, 1.5);
  assert.equal(ta.account_kind, 'token account');
});

test('balance: EVM inputs, mints and huge owners are refused with codes', async () => {
  await assert.rejects(balance.answer({ address: 'nobody.eth', chain: 'ethereum' }, { evm: { ...evm, resolveEns: async () => { throw fail('not_found', 'no resolver'); } } }), (e) => e.code === 'not_found');
  await assert.rejects(balance.answer({ address: '0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045aa', chain: 'ethereum' }, { evm }), (e) => e.code === 'bad_input');
  await assert.rejects(balance.answer({ address: '0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045', chain: 'cosmos' }, { evm }), (e) => e.code === 'unsupported_chain');
  await assert.rejects(balance.answer({ address: addr(5), chain: 'base' }, { sol: solDeps(), resolveToken: resolveJup }), (e) => e.code === 'unsupported_chain');
  await assert.rejects(balance.answer({ address: addr(5), chain: 'solana' }, { resolveToken: resolveJup, sol: solDeps({ parsedAccounts: async () => [{ data: { parsed: { type: 'mint', info: {} } } }] }) }), (e) => e.code === 'bad_input');
  await assert.rejects(balance.answer({ address: addr(5), chain: 'solana', token: 'JUP' }, { resolveToken: resolveJup, sol: solDeps({ tokenBalance: async () => { throw Object.assign(new Error('response too large'), { code: 'too_large' }); } }) }), (e) => e.code === 'too_many_accounts');
});

const signature = toBase58(randomBytes(64));
const v1tx = (err = null) => ({
  slot: 475852833, blockTime: 1796061114, version: 1,
  transaction: { message: { accountKeys: [{ pubkey: addr(30), signer: true }, { pubkey: addr(31) }, { pubkey: 'JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4' }], instructions: [{ programId: 'ComputeBudget111111111111111111111111111111' }, { programId: 'JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4' }] } },
  meta: { err, fee: 5000, preBalances: [2_000_000_000, 0, 1], postBalances: [1_499_995_000, 0, 1], preTokenBalances: [{ owner: addr(30), mint: USDC, uiTokenAmount: { uiAmountString: '0' } }], postTokenBalances: [{ owner: addr(30), mint: USDC, uiTokenAmount: { uiAmountString: '35.5' } }], innerInstructions: [] },
});

test('tx: a version 1 swap is decoded into status, slot, fee payer, program and balance changes', async () => {
  const a = await tx.answer({ tx_hash: signature, chain: 'solana' }, { sol: { transaction: async () => v1tx(), signatureStatus: async () => ({ confirmationStatus: 'finalized', slot: 475852833 }) } });
  assert.equal(a.status, 'confirmed');
  assert.equal(a.block_number, 475852833);
  assert.equal(a.from, addr(30));
  assert.equal(a.to, 'JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4');
  assert.equal(a.value_sol, 0.5);
  assert.deepEqual(a.token_changes, [{ owner: addr(30), mint: USDC, change: 35.5 }]);
  assert.equal(a.sol_changes.find((c) => c.account === addr(30)).change, -0.500005);
});

test('tx: failed, unknown and EVM signatures', async () => {
  const failed = await tx.answer({ tx_hash: signature, chain: 'solana' }, { sol: { transaction: async () => v1tx({ InstructionError: [1, { Custom: 7 }] }), signatureStatus: async () => null } });
  assert.equal(failed.status, 'reverted');
  assert.equal(failed.value_sol, 0);
  assert.deepEqual(failed.token_changes, []);
  const none = await tx.answer({ tx_hash: signature, chain: 'solana' }, { sol: { transaction: async () => null, signatureStatus: async () => null } });
  assert.equal(none.status, 'not_found');
  const pending = await tx.answer({ tx_hash: signature, chain: 'solana' }, { sol: { transaction: async () => null, signatureStatus: async () => ({ confirmationStatus: 'processed', slot: 9 }) } });
  assert.equal(pending.status, 'pending');
  await assert.rejects(tx.answer({ tx_hash: `0x${'ab'.repeat(31)}`, chain: 'ethereum' }, { sol: {}, evm }), (e) => e.code === 'bad_input');
  await assert.rejects(tx.answer({ tx_hash: `0x${'ab'.repeat(32)}`, chain: 'cosmos' }, { sol: {}, evm }), (e) => e.code === 'unsupported_chain');
  await assert.rejects(tx.answer({ tx_hash: 'abc', chain: 'solana' }), (e) => e.code === 'bad_input');
  assert.equal(tx.validSignature(toBase58(randomBytes(64))), true);
  assert.equal(tx.validSignature(toBase58(randomBytes(32))), false);
});

test('supply: chain total with the mint authority and the Jupiter cross-check', async () => {
  const a = await supply.answer({ token: 'JUP' }, {
    resolveToken: async () => ({ mint: JUP, symbol: 'JUP', totalSupply: 6_861_485_608.794996, circSupply: 3_300_000_000, verified: true }),
    sol: { tokenSupply: async () => ({ raw: 6_861_485_608_794_996n, decimals: 6, ui: 6_861_485_608.794996, slot: 5 }), mintInfo: async () => new Map([[JUP, { mintAuthority: null, freezeAuthority: null, program: 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA' }]]) },
  });
  assert.equal(a.total_supply, 6_861_485_608.794996);
  assert.equal(a.supply_fixed, true);
  assert.equal(a.cross_check.difference_bps, 0);
});

test('market: market cap and volume from Jupiter, checked against DexScreener', async () => {
  const pairs = [{ pool: addr(40), base: JUP, quote: USDC, priceUsd: 0.2422, liquidityUsd: 1_600_000, volume24hUsd: 1_300_000, marketCapUsd: 806_000_000 }];
  const a = await market.answer({ asset: 'JUP' }, { resolveToken: async () => ({ ...(await import('../lib/jupiter.js')).profile(jupRecord()), listed: true }), dex: { tokenPairs: async () => pairs } });
  assert.equal(a.market_cap_usd, 800_000_000);
  assert.equal(a.volume_24h_usd, 6_100_000);
  assert.equal(a.organic_volume_24h_usd, 830_000);
  assert.equal(a.cross_check.market_cap_difference_bps, 75);
  assert.match(a.metrics, /organic share of 24h volume 13\.6%/);
});

test('token liquidity: a token sums its pools and re-reads the deepest ones; protocols go to DefiLlama', async () => {
  const pairs = [
    { pool: addr(41), base: JUP, quote: USDC, priceUsd: 0.24, liquidityUsd: 1_000_000, venue: 'Meteora DLMM', baseSymbol: 'JUP', quoteSymbol: 'USDC' },
    { pool: addr(42), base: 'So11111111111111111111111111111111111111112', quote: JUP, priceUsd: 70, liquidityUsd: 500_000, venue: 'Orca Whirlpool', baseSymbol: 'SOL', quoteSymbol: 'JUP' },
  ];
  const deps = {
    sol: { parsedAccounts: async () => [{ data: { parsed: { type: 'mint' } } }] }, resolveToken: async () => ({ mint: JUP, symbol: 'JUP', liquidityUsd: 1_400_000 }),
    dex: { tokenPairs: async () => pairs }, llama: {
      protocolTvl: async (s) => ({ kamino: 1_172_516_325.98, 'curve-finance': 1_072_000_000 })[s] ?? null,
      chainTvl: async (n) => ({ solana: { name: 'Solana', tvlUsd: 9e9 }, ethereum: { name: 'Ethereum', tvlUsd: 37e9 } })[String(n).toLowerCase()] ?? null,
      findProtocol: async (n) => (n === 'Curve' ? ['curve-dex-missing', 'curve-finance'] : []),
    },
    measurePool: async (p) => ({ liquidity_usd: p === addr(41) ? 1_010_000 : 498_000, venue: 'x', method: 'layout', sides: [], slot: 1 }),
  };
  const t = await tvl.answer({ protocol: 'JUP token' }, deps);
  assert.equal(t.kind, 'token');
  assert.equal(t.tvl_usd, 1_500_000);
  assert.equal(t.chain_checks.filter((c) => c.difference_bps <= 500).length, 2);
  const p = await tvl.answer({ protocol: 'kamino' }, deps);
  assert.equal(p.kind, 'protocol');
  assert.equal(p.tvl_usd, 1_172_516_325.98);
  const c = await tvl.answer({ protocol: 'solana' }, deps);
  assert.equal(c.kind, 'chain');
  const eth = await tvl.answer({ protocol: 'Ethereum chain' }, deps);
  assert.equal(eth.kind, 'chain');
  assert.equal(eth.protocol_or_chain, 'Ethereum');
  assert.equal(eth.tvl_usd, 37e9);
  const curve = await tvl.answer({ protocol: 'Curve' }, deps);
  assert.equal(curve.kind, 'protocol', 'a name that is not a DefiLlama slug is looked up and the first slug DefiLlama cannot price is passed over');
  assert.equal(curve.protocol, 'curve-finance');
  const byMint = await tvl.answer({ protocol: JUP }, deps);
  assert.equal(byMint.kind, 'token');
});

test('price: answers when Jupiter and DexScreener agree, refuses when they do not', async () => {
  const deps = (dexPrice) => ({ resolveToken: async () => ({ mint: JUP, symbol: 'JUP' }), jup: { prices: async () => new Map([[JUP, { usd: 0.2400 }]]) }, dex: { tokenPairs: async () => [{ base: JUP, quote: USDC, priceUsd: dexPrice, liquidityUsd: 100 }] } });
  const ok = await price.answer({ symbol: 'JUP' }, deps(0.2402));
  assert.equal(ok.price_usd, 0.24);
  assert.equal(ok.spread_bps, 8);
  assert.ok(ok.confidence >= 0.95);
  await assert.rejects(price.answer({ symbol: 'JUP' }, deps(0.30)), (e) => e.code === 'sources_disagree' && e.prices.jupiter === 0.24);
});

test('liquidity: skips pools it cannot read and names the venues it can', async () => {
  const deps = (measure) => ({ resolvePool: async () => ({ pool: 'A', candidates: [{ pool: 'A' }, { pool: 'B' }], how: 'pair' }), measurePool: measure, cached: (_k, _t, f) => f() });
  const ok = await liquidity.answer({ pool: 'SOL/USDC', chain: 'solana' }, deps(async (p) => { if (p === 'A') throw Object.assign(new Error('x'), { code: 'unsupported_venue' }); return { pool: p, venue: 'Raydium AMM v4', liquidity_usd: 10, sides: [{ mint: 'm', amount: 1, usd: 5 }, { mint: 'n', amount: 1, usd: 5 }], balance_skew: 1, slot: 1, as_of: 't', method: 'layout' }; }));
  assert.equal(ok.pool, 'B');
  assert.match(ok.pool_resolved_by, /skipping 1 pool/);
  await assert.rejects(liquidity.answer({ pool: 'A', chain: 'solana' }, deps(async () => { throw Object.assign(new Error('x'), { code: 'unsupported_venue' }); })), (e) => e.code === 'unsupported_venue' && e.supported_venues.includes('BisonFi'));
  await assert.rejects(liquidity.answer({ pool: 'A', chain: 'base' }, deps(async () => ({}))), (e) => e.code === 'unsupported_chain');
});

test('a pool can be named inside a sentence', () => {
  assert.deepEqual(poolQuery('Raydium JUP/SOL pool'), { kind: 'pair', value: ['JUP', 'SOL'] });
  assert.deepEqual(poolQuery('JitoSOL-SOL'), { kind: 'pair', value: ['JitoSOL', 'SOL'] });
  assert.deepEqual(poolQuery(`pool ${addr(9)} on solana`), { kind: 'address', value: addr(9) });
  assert.equal(poolQuery('how deep is it'), null);
});

test('failures map to status codes; the depth miner keeps its registered error names', () => {
  assert.deepEqual(failureBody('liquidity', Object.assign(new Error('x'), { code: 'not_found' })).body.error, 'pool_not_found');
  assert.equal(failureBody('balance', Object.assign(new Error('x'), { code: 'unsupported_chain', supported_chains: ['solana'] })).status, 422);
  assert.equal(failureBody('price', Object.assign(new Error('x'), { code: 'sources_disagree' })).status, 409);
  const hidden = failureBody('tx', new Error('secret upstream detail'));
  assert.equal(hidden.status, 502);
  assert.doesNotMatch(JSON.stringify(hidden.body), /secret/);
  assert.deepEqual(readQuery({ method: 'GET', query: { capability: 'tx', tx_hash: 'abc', nested: { a: 1 } } }), { tx_hash: 'abc' });
});

test('every catalog entry has a miner module, demos for its params and a unique path', async () => {
  assert.equal(new Set(CAPABILITIES.map((c) => c.path)).size, CAPABILITIES.length);
  for (const c of CAPABILITIES) {
    assert.ok(MODULES[c.name], c.name);
    assert.equal(MODULES[c.name].intent, c.intent);
    for (const [, params] of c.demos) for (const p of c.params.filter((x) => x.required && x.name !== 'chain')) assert.ok(params[p.name], `${c.name} demo misses ${p.name}`);
  }
  const res = { headers: {}, setHeader(k, v) { this.headers[k] = v; }, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } };
  const guard = { limited: () => false, clientIp: () => '1', cached: (_k, _t, f) => f() };
  await serve('nope', { method: 'GET', query: {} }, res, guard);
  assert.equal(res.code, 404);
  await serve('tx', { method: 'DELETE', query: {} }, res, guard);
  assert.equal(res.code, 405);
  await serve('tx', { method: 'GET', query: { tx_hash: '0x' + '1'.repeat(64), chain: 'cosmos' } }, res, guard);
  assert.equal(res.code, 200); // a refusal is an answer: see the refusal tests below
  assert.equal(res.body.http_status_original, 422);
  assert.equal(byName.tx.intent, 'ONCHAIN_TX_LOOKUP_GENERAL');
});

// Telegraph counts any reply that is not 2xx as no answer and two epochs in a row disqualify the miner for that intent.
const reply = () => ({ headers: {}, setHeader(k, v) { this.headers[k] = v; }, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } });
const ask = async (name, req, guard) => { const res = reply(); await serve(name, req, res, { limited: () => false, clientIp: () => '1', cached: (_k, _t, f) => f(), ...guard }); return res; };

test('refusal: keeps the failure fields, adds the answer shape and the status it stands for', () => {
  const r = refusal(422, { error: 'unsupported_chain', message: 'Solana only.', supported_chains: ['solana'] });
  assert.equal(r.status, 200);
  assert.equal(r.headers['x-original-status'], '422');
  assert.deepEqual(r.body, { error: 'unsupported_chain', message: 'Solana only.', supported_chains: ['solana'], status: 'unverified', verified: false, confidence: 0, http_status_original: 422 });
  for (const code of [429, 502, 503]) assert.equal(refusal(code, { error: 'x' }).body.status, 'unavailable', String(code));
  for (const code of [400, 404, 409, 422]) assert.equal(refusal(code, { error: 'x' }).body.status, 'unverified', String(code));
});

test('serve: every typed failure is answered with HTTP 200 and verified false, with the status it stands for', async () => {
  const cases = [
    ['bad_input', 400, 'unverified'], ['not_found', 404, 'unverified'], ['unknown_token', 404, 'unverified'], ['no_route', 404, 'unverified'], ['no_pools', 404, 'unverified'],
    ['sources_disagree', 409, 'unverified'], ['unsupported_chain', 422, 'unverified'], ['unsupported_venue', 422, 'unverified'], ['unpriced', 422, 'unverified'], ['too_many_accounts', 422, 'unverified'],
    ['rate_limited', 429, 'unavailable'], ['upstream_error', 503, 'unavailable'], ['upstream_busy', 503, 'unavailable'],
  ];
  for (const [code, original, status] of cases) {
    const res = await ask('price', { method: 'GET', query: { symbol: 'JUP' } }, { cached: () => Promise.reject(fail(code, `why ${code}`)) });
    assert.equal(res.code, 200, code);
    assert.equal(res.headers['x-original-status'], String(original), code);
    assert.equal(res.body.http_status_original, original, code);
    assert.equal(res.body.status, status, code);
    assert.equal(res.body.verified, false, code);
    assert.equal(res.body.confidence, 0, code);
    assert.ok(res.body.error && res.body.message, code);
  }
  for (const method of ['GET', 'POST']) { // the same for both ways a node can ask
    const res = await ask('balance', { method, query: { address: 'x', chain: 'ethereum' }, body: { address: 'x', chain: 'ethereum' } }, {});
    assert.equal(res.code, 200, method);
    assert.equal(res.body.verified, false, method);
  }
});

test('serve: an answer passes through untouched; unknown errors never leak; a slow source is cut off', async () => {
  const good = { price_usd: 0.24, confidence: 0.97, summary: 'JUP is $0.24.' };
  const ok = await ask('price', { method: 'GET', query: { symbol: 'JUP' } }, { cached: async () => good });
  assert.equal(ok.code, 200);
  assert.deepEqual(ok.body, good);
  assert.equal(ok.headers['x-original-status'], undefined);
  const leak = await ask('price', { method: 'GET', query: { symbol: 'JUP' } }, { cached: () => Promise.reject(new Error('secret upstream detail')) });
  assert.equal(leak.code, 200);
  assert.equal(leak.body.status, 'unavailable');
  assert.doesNotMatch(JSON.stringify(leak.body), /secret/);
  const t0 = Date.now();
  const slow = await ask('price', { method: 'GET', query: { symbol: 'JUP' } }, { cached: () => new Promise(() => {}), deadlineMs: 30 });
  assert.ok(Date.now() - t0 < 2000);
  assert.equal(slow.code, 200);
  assert.equal(slow.body.http_status_original, 503);
  assert.equal(slow.body.verified, false);
});

test('serve: the depth miner and the registered error names answer the same way', async () => {
  const res = await ask('liquidity', { method: 'GET', query: { pool: 'x', chain: 'base' } }, {});
  assert.equal(res.code, 200);
  assert.equal(res.body.error, 'unsupported_chain');
  assert.equal(res.body.http_status_original, 422);
  const missing = refusal(failureBody('liquidity', fail('not_found', 'x')).status, failureBody('liquidity', fail('not_found', 'x')).body);
  assert.equal(missing.body.error, 'pool_not_found');
});

test('serve: only our own rate limit, an unknown endpoint and a wrong method stay real errors', async () => {
  const limited = await ask('price', { method: 'GET', query: {} }, { limited: () => true });
  assert.equal(limited.code, 429);
  assert.equal(limited.headers['x-original-status'], undefined);
  assert.equal((await ask('nope', { method: 'GET', query: {} }, {})).code, 404);
  assert.equal((await ask('price', { method: 'DELETE', query: {} }, {})).code, 405);
});

test('DexScreener pairs: liquidity counts every pool with the token, price only where it is the base', () => {
  const s = summarizePairs(JUP, [
    { base: JUP, quote: USDC, priceUsd: 0.24, liquidityUsd: 300, volume24hUsd: 10, marketCapUsd: 800 },
    { base: 'SOL', quote: JUP, priceUsd: 70, liquidityUsd: 100, volume24hUsd: 5 },
    { base: 'X', quote: 'Y', priceUsd: 1, liquidityUsd: 1e9 },
  ]);
  assert.equal(s.liquidityUsd, 400);
  assert.equal(s.priceUsd, 0.24);
  assert.equal(s.pools, 2);
});

test('the browser reads a refusal as an error, not as a transaction', async () => {
  const real = globalThis.fetch;
  const sig = toBase58(randomBytes(64));
  const answer = (body) => async () => new Response(JSON.stringify(body), { status: 200 });
  try {
    globalThis.fetch = answer({ error: 'unsupported_chain', message: 'This miner answers for Solana only.', status: 'unverified', verified: false, confidence: 0, http_status_original: 422 });
    await assert.rejects(getTx(sig), /Solana only/);
    globalThis.fetch = answer({ status: 'confirmed', block_number: 5 });
    assert.equal((await getTx(sig)).status, 'confirmed');
  } finally { globalThis.fetch = real; }
});
