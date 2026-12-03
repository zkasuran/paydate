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
import * as llama from '../lib/llama.js';
import * as cex from '../lib/cex.js';
import * as coins from '../lib/coins.js';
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

// A small DefiLlama directory: Aave is a family of two versions, Kamino one protocol, "THORChain DEX" a protocol whose name holds a cue word.
const llamaRows = [
  { name: 'Aave V3', slug: 'aave-v3', tvl: 15e9, category: 'Lending', chainTvls: { Ethereum: 9e9, Base: 3e9, Arbitrum: 3e9, 'Ethereum-borrowed': 5e9 }, change_1d: -0.4, change_7d: 2, parentProtocol: 'parent#aave', chains: ['Ethereum', 'Base', 'Arbitrum'] },
  { name: 'Aave V2', slug: 'aave-v2', tvl: 1e9, category: 'Lending', chainTvls: { Ethereum: 1e9 }, change_1d: 1, change_7d: 1, parentProtocol: 'parent#aave', chains: ['Ethereum'] },
  { name: 'Kamino Lend', slug: 'kamino-lend', tvl: 1.17e9, category: 'Lending', chainTvls: { Solana: 1.17e9 }, change_1d: 0.5, change_7d: -1, chains: ['Solana'] },
  { name: 'Defi Saver Asset Management', slug: 'defi-saver-asset-management', tvl: 233e6, category: 'CDP Manager', chainTvls: { Ethereum: 233e6 }, change_1d: -0.7, change_7d: 0, chains: ['Ethereum'] },
  { name: 'THORChain DEX', slug: 'thorchain-dex', tvl: 55e6, category: 'Dexs', chainTvls: { Thorchain: 29e6, Bitcoin: 15e6, Ethereum: 11e6 }, change_1d: 0, change_7d: 3, chains: ['Thorchain', 'Bitcoin', 'Ethereum'] },
  { name: 'Curve DEX', slug: 'curve-dex', tvl: 999e6, category: 'Dexs', chainTvls: { Ethereum: 900e6, Arbitrum: 99e6 }, change_1d: -0.5, change_7d: 1, parentProtocol: 'parent#curve-finance', chains: ['Ethereum', 'Arbitrum'] },
  { name: 'Fluid Lending', slug: 'fluid-lending', tvl: 673e6, category: 'Lending', chainTvls: { Ethereum: 600e6, Base: 73e6 }, change_1d: 1, change_7d: 2, parentProtocol: 'parent#fluid', chains: ['Ethereum', 'Base'] },
];
const llamaLite = { parentProtocols: [{ id: 'parent#aave', name: 'Aave' }, { id: 'parent#curve-finance', name: 'Curve Finance' }, { id: 'parent#fluid', name: 'Fluid', description: 'A DeFi protocol by Instadapp' }] };
const llamaDeps = () => ({
  ...llama, directory: async () => llama.buildDirectory(llamaRows, llamaLite),
  chainTvl: async (n) => ({ solana: { name: 'Solana', tvlUsd: 9e9 }, ethereum: { name: 'Ethereum', tvlUsd: 37e9 } })[String(n).toLowerCase()] ?? null,
  totalTvl: async () => ({ tvlUsd: 120e9, change1d: 0.5, date: '2026-12-03' }),
});

test('token liquidity: a token sums its pools and re-reads the deepest ones', async () => {
  const pairs = [
    { pool: addr(41), base: JUP, quote: USDC, priceUsd: 0.24, liquidityUsd: 1_000_000, venue: 'Meteora DLMM', baseSymbol: 'JUP', quoteSymbol: 'USDC' },
    { pool: addr(42), base: 'So11111111111111111111111111111111111111112', quote: JUP, priceUsd: 70, liquidityUsd: 500_000, venue: 'Orca Whirlpool', baseSymbol: 'SOL', quoteSymbol: 'JUP' },
  ];
  const deps = {
    sol: { ADDRESS: /^[1-9A-HJ-NP-Za-km-z]{32,44}$/, parsedAccounts: async () => [{ data: { parsed: { type: 'mint' } } }] }, resolveToken: async () => ({ mint: JUP, symbol: 'JUP', liquidityUsd: 1_400_000 }),
    dex: { tokenPairs: async () => pairs }, llama: llamaDeps(),
    measurePool: async (p) => ({ liquidity_usd: p === addr(41) ? 1_010_000 : 498_000, venue: 'x', method: 'layout', sides: [], slot: 1 }),
  };
  const t = await tvl.answer({ protocol: 'JUP token' }, deps);
  assert.equal(t.kind, 'token');
  assert.equal(t.tvl_usd, 1_500_000);
  assert.equal(t.chain_checks.filter((c) => c.difference_bps <= 500).length, 2);
  assert.match(t.answer, /JUP has about \$1\.5/);
  const byMint = await tvl.answer({ protocol: JUP }, deps);
  assert.equal(byMint.kind, 'token');
  const cued = await tvl.answer({ protocol: '$JUP' }, deps);
  assert.equal(cued.kind, 'token', 'a $ sign means the token even when a protocol could carry the name');
});

test('tvl: a protocol, a family, a chain, a category and all of DeFi are answered from DefiLlama with a plain sentence first', async () => {
  const deps = { sol: { ADDRESS: /^[1-9A-HJ-NP-Za-km-z]{32,44}$/ }, llama: llamaDeps(), resolveToken: async () => { throw Object.assign(new Error('x'), { code: 'unknown_token' }); } };
  const kamino = await tvl.answer({ protocol: 'kamino' }, deps);
  assert.equal(kamino.kind, 'protocol');
  assert.equal(kamino.protocol_or_chain, 'Kamino Lend');
  assert.equal(kamino.tvl_usd, 1.17e9);
  assert.match(kamino.answer, /^Kamino Lend has about \$1\.17 billion locked/);
  assert.match(kamino.answer, /listed under Lending/);
  assert.equal(kamino.answer, kamino.summary);
  const aave = await tvl.answer({ protocol: 'Aave' }, deps);
  assert.equal(aave.listing, 'family');
  assert.equal(aave.tvl_usd, 16e9, 'the family is summed over its versions');
  assert.equal(aave.main_chain, 'Ethereum');
  assert.equal(aave.largest_chains[0].tvl_usd, 10e9, 'borrowed and staking entries are not chains');
  const curve = await tvl.answer({ protocol: 'Curve' }, deps);
  assert.equal(curve.protocol_or_chain, 'Curve Finance', 'a name that is only the start of a parent name finds the parent');
  const saver = await tvl.answer({ protocol: 'Defi Saver Asset Management' }, deps);
  assert.equal(saver.matched_by, 'exact', 'the word Defi is part of the name and stays');
  const thor = await tvl.answer({ protocol: 'THORChain DEX' }, deps);
  assert.equal(thor.protocol_or_chain, 'THORChain DEX', 'a word that could be a token cue does not turn a listed name into a token');
  const renamed = await tvl.answer({ protocol: 'What is the Total Value Locked (TVL) of Instadapp on Ethereum?' }, deps);
  assert.equal(renamed.protocol_or_chain, 'Fluid');
  assert.equal(renamed.chain_tvl_usd, 600e6, 'the chain named in the question picks the figure');
  assert.equal(renamed.protocol_total_tvl_usd, 673e6);
  assert.match(renamed.answer, /DefiLlama now lists this protocol as Fluid/);
  const multi = await tvl.answer({ protocol: 'Aave on Multi-chain' }, deps);
  assert.equal(multi.tvl_usd, 16e9);
  const none = await tvl.answer({ protocol: 'Uniswap on Polygon' }, { ...deps, llama: { ...deps.llama, directory: async () => llama.buildDirectory([{ ...llamaRows[0], name: 'Uniswap V3', slug: 'uniswap-v3', parentProtocol: null, chainTvls: { Ethereum: 1e9 }, chains: ['Ethereum', 'Polygon'] }], llamaLite) } });
  assert.match(none.answer, /lists no value locked for Uniswap V3 on Polygon/);
  const chain = await tvl.answer({ protocol: 'What is the TVL of Ethereum?' }, deps);
  assert.equal(chain.kind, 'chain');
  assert.equal(chain.tvl_usd, 37e9);
  const eth = await tvl.answer({ protocol: 'Ethereum chain' }, deps);
  assert.equal(eth.protocol_or_chain, 'Ethereum');
  const cat = await tvl.answer({ protocol: 'Lending' }, deps);
  assert.equal(cat.kind, 'category');
  assert.equal(cat.protocols_counted, 4);
  const all = await tvl.answer({ protocol: 'total DeFi' }, deps);
  assert.equal(all.kind, 'total');
  await assert.rejects(tvl.answer({ protocol: 'Zzyzx Finance Nonexistent' }, deps), (e) => e.code === 'not_found' && /DefiLlama lists no protocol/.test(e.message));
});

test('tvl: when the directory cannot be read the slug route still answers, and a hard failure is not hidden', async () => {
  const deps = { sol: { ADDRESS: /^[1-9A-HJ-NP-Za-km-z]{32,44}$/ }, resolveToken: async () => { throw Object.assign(new Error('x'), { code: 'unknown_token' }); },
    llama: { ...llamaDeps(), directory: async () => { throw new Error('down'); }, protocolTvl: async (s) => (s === 'kamino' ? 1.1e9 : null) } };
  const k = await tvl.answer({ protocol: 'kamino' }, deps);
  assert.equal(k.tvl_usd, 1.1e9);
  assert.equal(k.confidence, 0.85);
  await assert.rejects(tvl.answer({ protocol: 'nothing-here' }, deps), (e) => e.message === 'down');
});

test('tvl: a question is read down to the name, and a chain after on or in is split off', () => {
  const chains = new Set(['ethereum', 'arbitrum', 'solana']);
  const ent = (q) => tvl.parseSubject(q, chains);
  assert.equal(ent('What is the total value locked in SUNSwap V2 right now?').entity, 'SUNSwap V2');
  assert.equal(ent('Give me the current TVL for the protocol Pendle V2.').entity, 'Pendle V2');
  assert.equal(ent('Morpho Blue: how much value is locked, and in which category is it listed?').entity, 'Morpho Blue');
  assert.equal(ent('What chain is FAssets mainly on and what is its TVL?').entity, 'FAssets');
  assert.equal(ent('How much TVL does Kraken Bitcoin have today, according to DeFiLlama?').entity, 'Kraken Bitcoin');
  assert.equal(ent('Need this for an audit. How big is Armitage by Wintermute in deposits right now? Mention when you read it.').entity, 'Armitage by Wintermute');
  assert.equal(ent('For the weekly report, how much capital sits in THORChain DEX contracts at the moment? Round sensibly.').entity, 'THORChain DEX');
  assert.equal(ent('Our dashboard looks wrong. Is Lido still a large protocol by TVL? Give the number.').entity, 'Lido');
  assert.deepEqual(ent('Uniswap V3 on Arbitrum'), { entity: 'Uniswap V3', chain: 'Arbitrum', multi: false });
  assert.deepEqual(ent('Balancer on Multi-chain'), { entity: 'Balancer', chain: null, multi: true });
  assert.equal(ent('kamino').entity, 'kamino');
  assert.equal(ent('$JUP').entity, 'JUP');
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

test('price: a large coin is the median of exchange quotes, a feed far off is dropped and named, one source is enough, none falls back to Solana', async () => {
  const feed = (list) => async () => list.map(([source, label, p]) => ({ source, label, price: p }));
  const noToken = async () => { throw Object.assign(new Error('x'), { code: 'unknown_token' }); };
  const deps = (list) => ({ resolveToken: noToken, jup: {}, dex: {}, cex: { ...cex, quotes: feed(list) } });
  const a = await price.answer({ symbol: 'BTC' }, deps([['coinbase', 'Coinbase', 59000], ['kraken', 'Kraken', 59020], ['okx', 'OKX', 59100], ['gate', 'Gate', 59050]]));
  assert.equal(a.price_usd, 59035);
  assert.equal(a.source_count, 4);
  assert.equal(a.spread_bps, 17);
  assert.equal(a.confidence, 0.98);
  assert.equal(a.token_mint, null);
  assert.match(a.answer, /^Bitcoin \(BTC\) is trading at about \$59,035\.00, the median of 4 public spot prices \(Coinbase \$59,000\.00, Kraken \$59,020\.00, OKX \$59,100\.00, Gate \$59,050\.00\); they agree within 0\.17%\./);
  assert.equal(a.answer, a.summary);
  const off = await price.answer({ symbol: 'ETH' }, deps([['coinbase', 'Coinbase', 1660], ['kraken', 'Kraken', 1661], ['bitstamp', 'Bitstamp', 1659], ['llama', 'DefiLlama', 1800]]));
  assert.equal(off.price_usd, 1660);
  assert.deepEqual(off.dropped_sources, ['llama']);
  assert.match(off.answer, /DefiLlama was left out for being more than 2% from the median/);
  const one = await price.answer({ symbol: 'bitcoin' }, deps([['coinbase', 'Coinbase', 59000]]));
  assert.equal(one.confidence, 0.75);
  assert.match(one.answer, /only one source answered/);
  for (const [input, sym] of [['Ethereum (ETH)', 'ETH'], ['$SOL', 'SOL'], ['price of XRP', 'XRP'], ['BNB Chain', 'BNB']]) assert.equal(cex.majorOf(input), sym, input);
  assert.equal(cex.majorOf('JUP'), null);
  // No exchange answers (and no recent answer to repeat): the Solana route prices XRP through its bridged token and says so.
  const wxrp = { mint: '6UpQcMAb5xMzxc7ZfPaVMgx3KqsvKZdT5U718BzD5We2', symbol: 'wXRP', via: 'Wrapped XRP' };
  const fb = await price.answer({ symbol: 'XRP' }, { resolveToken: async () => wxrp, jup: { prices: async () => new Map([[wxrp.mint, { usd: 0.93 }]]) }, dex: { tokenPairs: async () => [{ base: wxrp.mint, quote: USDC, priceUsd: 0.9305, liquidityUsd: 1e6 }] }, cex: { ...cex, quotes: async () => { throw new Error('all down'); } } });
  assert.equal(fb.priced_through, 'Wrapped XRP');
  assert.match(fb.answer, /XRP \(through Wrapped XRP\) is \$0\.93 on Solana markets/);
  // A recent answer is repeated for a short while when the exchanges go quiet, with lower confidence.
  const stale = await price.answer({ symbol: 'BTC' }, { resolveToken: noToken, jup: {}, dex: {}, cex: { ...cex, quotes: async () => [] } });
  assert.equal(stale.price_usd, 59000);
  assert.ok(stale.confidence <= 0.7 && stale.stale_seconds >= 0);
  await assert.rejects(price.answer({ symbol: 'NOPE' }, deps([])), (e) => e.code === 'unknown_token');
  const c = cex.consensus([{ price: 100 }, { price: 100.5 }, { price: 99.8 }, { price: 130 }]);
  assert.equal(c.kept.length, 3);
  assert.equal(c.dropped.length, 1);
  assert.equal(cex.consensus([]), null);
});

test('market: a coin the indexes list is answered from them with both views, a busy index is never replaced by a Solana look-alike', async () => {
  coins._reset();
  const geckoRow = (over = {}) => ({ id: 'dogecoin', symbol: 'doge', current_price: 0.058, market_cap: 9.1e9, total_volume: 3.2e8, market_cap_rank: 12, price_change_percentage_24h: -1.5, fully_diluted_valuation: 9.1e9, circulating_supply: 1.5e11, ...over });
  const paprika = { rank: 12, circulating_supply: 1.7e11, quotes: { USD: { price: 0.0579, market_cap: 9.93e9, volume_24h: 2.4e8, percent_change_24h: -1.29 } } };
  const fetchJson = (fail) => async (url) => {
    if (url.includes('/search')) return { coins: [{ id: 'usds', symbol: 'USDS', name: 'USDS', market_cap_rank: 16 }, { id: 'fake-usds', symbol: 'USDS', name: 'Fake', market_cap_rank: null }] };
    if (fail === 'both') throw new Error('429');
    if (url.includes('coingecko') || url.includes('/coins/markets')) { if (fail === 'gecko') throw new Error('429'); return [geckoRow({ id: url.includes('usds') ? 'usds' : 'dogecoin' })]; }
    if (fail === 'paprika') throw new Error('down');
    return paprika;
  };
  const dep = (fail) => ({ coins: { find: (i) => coins.find(i, { fetchJson: fetchJson(fail) }), market: (c) => coins.market(c, { fetchJson: fetchJson(fail) }) }, resolveToken: async () => { throw new Error('the Solana route must not be used'); }, dex: {} });
  const both = await market.answer({ asset: 'Dogecoin' }, dep());
  assert.equal(both.symbol, 'DOGE');
  assert.equal(both.market_cap_usd, 9.1e9);
  assert.equal(both.volume_24h_usd, 3.2e8);
  assert.equal(both.rank, 12);
  assert.equal(both.sources.length, 2);
  assert.equal(both.cross_check.market_cap_difference_bps, 912);
  assert.match(both.answer, /^Dogecoin \(DOGE\) has a market cap of about \$9\.10 billion and traded about \$320\.00 million in the last 24 hours, according to CoinGecko \(rank 12, price \$0\.058, -1\.50% over 24 hours\)\. CoinPaprika reports a market cap of \$9\.93 billion, 9% higher/);
  assert.equal(both.answer, both.summary);
  coins._reset();
  const onlyPaprika = await market.answer({ asset: 'DOGE' }, dep('gecko'));
  assert.equal(onlyPaprika.market_cap_usd, 9.93e9);
  assert.match(onlyPaprika.source, /^CoinPaprika market data/);
  coins._reset();
  const found = await coins.find('USDS', { fetchJson: fetchJson() });
  assert.equal(found.geckoId, 'usds', 'a look-alike with no market cap rank is never picked');
  assert.equal(found.paprikaId, 'usds-usds');
  coins._reset();
  await assert.rejects(market.answer({ asset: 'Dogecoin' }, dep('both')), (e) => e.code === 'upstream_busy');
  const mint = { resolveToken: async () => ({ ...(await import('../lib/jupiter.js')).profile(jupRecord()), listed: true }), dex: { tokenPairs: async () => [] }, coins: { find: async () => { throw new Error('a mint must not be searched'); } } };
  assert.equal((await market.answer({ asset: JUP }, mint)).chain, 'solana');
});
