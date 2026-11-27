import test from 'node:test';
import assert from 'node:assert/strict';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { verifyMessage } from 'viem';
import { decodePool, toBase58, PROGRAMS } from '../lib/pools.js';
import { relTolScore, judge, trusted, toFixed } from '../web/js/score.js';
import { escrowPayment } from '../lib/telegraph.js';
import { depthFor, _clearDepthCache } from '../lib/depth.js';
import { parseTransaction } from '../lib/draft.js';
import { loadTreasury } from '../lib/treasury.js';

const key = (n) => { const b = Buffer.alloc(32); b.fill(n); return b; };

test('pool layouts decode the mints and vaults at the documented offsets', () => {
  for (const [program, layout] of Object.entries(PROGRAMS)) {
    const data = Buffer.alloc(layout.size);
    key(1).copy(data, layout.mintA); key(2).copy(data, layout.vaultA); key(3).copy(data, layout.mintB); key(4).copy(data, layout.vaultB);
    const d = decodePool(program, data);
    assert.equal(d.venue, layout.venue);
    assert.equal(d.mintA, toBase58(key(1)));
    assert.equal(d.vaultA, toBase58(key(2)));
    assert.equal(d.mintB, toBase58(key(3)));
    assert.equal(d.vaultB, toBase58(key(4)));
  }
});

test('an unknown program or a short account is refused with a code', () => {
  assert.throws(() => decodePool('11111111111111111111111111111111', Buffer.alloc(900)), (e) => e.code === 'unsupported_venue');
  const [program] = Object.keys(PROGRAMS);
  assert.throws(() => decodePool(program, Buffer.alloc(40)), (e) => e.code === 'bad_account');
});

test('relTol score follows the network rule', () => {
  const t = toFixed(1_000_000);
  assert.equal(relTolScore(t, t, 500n), 10000n);
  assert.equal(relTolScore(t, toFixed(1_050_000), 500n), 5000n); // error 500 bps, tolerance 500: half the window
  assert.equal(relTolScore(t, toFixed(1_100_000), 500n), 0n); // error 1000 bps = 2 x tolerance
  assert.equal(relTolScore(t, toFixed(900_000), 500n), 0n);
  assert.equal(relTolScore(t, t, 0n), 10000n);
  assert.equal(relTolScore(t, t + 1n, 0n), 0n);
  assert.throws(() => relTolScore(0n, 1n, 100n));
});

test('judge separates a good answer from the constant 36 million', () => {
  assert.equal(judge({ answerUsd: 17_970_000, measuredUsd: 17_960_000 }).verdict, 'agrees');
  assert.equal(judge({ answerUsd: 36_000_000, measuredUsd: 550_000 }).verdict, 'disagrees');
  assert.equal(judge({ answerUsd: 0, measuredUsd: 5 }).verdict, 'unusable');
  assert.equal(trusted({ answerUsd: 36_000_000, measuredUsd: 550_000 }), 550_000);
  assert.equal(trusted({ answerUsd: 500, measuredUsd: 0 }), 500);
});

const challenge = { accepts: [
  { scheme: 'exact', network: 'eip155:84532', amount: '10000', payTo: '0xC0A3' },
  { scheme: 'escrow', network: 'eip155:11155111', amount: '10000', payTo: '0x72a70e949362670bf8bceead24efc5b8f950aa08b',
    extra: { message: 'Telegraph Escrow Payment\n\nWallet: {from}\nPay To: 0x72a70e949362670bf8bceead24efc5b8f950aa08b\nNetwork: eip155:11155111\nAmount: 10000 uUSDC\nResource: /v1/ask\nNonce: {nonce}\nValid After: {validAfter}\nValid Before: {validBefore}' } },
] };

test('escrow payment signs the lowercase-wallet template and the signature verifies', async () => {
  const account = privateKeyToAccount(generatePrivateKey());
  const p = await escrowPayment({ challenge, account, now: () => 1_800_000_000, nonce: () => 'abc123' });
  const env = JSON.parse(Buffer.from(p.header, 'base64').toString());
  assert.equal(env.scheme, 'escrow');
  assert.equal(env.payload.authorization.from, account.address.toLowerCase());
  assert.equal(env.payload.authorization.value, '10000');
  assert.equal(Number(env.payload.authorization.validBefore) - Number(env.payload.authorization.validAfter), 105 - 0);
  const message = challenge.accepts[1].extra.message.replace('{from}', account.address.toLowerCase()).replace('{nonce}', 'abc123').replace('{validAfter}', env.payload.authorization.validAfter).replace('{validBefore}', env.payload.authorization.validBefore);
  assert.equal(await verifyMessage({ address: account.address, message, signature: env.payload.signature }), true);
});

test('escrow refuses a price above the limit and a node without escrow', async () => {
  const account = privateKeyToAccount(generatePrivateKey());
  await assert.rejects(escrowPayment({ challenge, account, maxPerCallUsd: 0.005 }), (e) => e.code === 'over_limit');
  await assert.rejects(escrowPayment({ challenge: { accepts: [challenge.accepts[0]] }, account }), (e) => e.code === 'no_escrow');
});

test('depth: a good answer is cross-checked, a constant is rejected, the lower figure wins', async () => {
  _clearDepthCache();
  const deps = { measurePool: async () => ({ liquidity_usd: 1_000_000, venue: 'Orca', slot: 1, as_of: 'x', balance_skew: 0.5 }), verifySignal: async () => ({ verified: true }) };
  const answers = { good: 1_010_000, constant: 36_000_000 };
  const buyer = { ask: async (_i, _p, { minerId }) => ({ ok: true, status: 200, ms: 5, body: { cost_usd: 0.01, miner_name: minerId, result: { liquidity_usd: minerId === 'good' ? answers.good : answers.constant }, signal_hash: '0x' + '1'.repeat(64) } }) };
  const d = await depthFor('POOL', { buyer, panel: ['good', 'constant'], deps });
  assert.equal(d.coverage, 'cross-checked');
  assert.equal(d.trustedUsd, 1_000_000);
  assert.equal(d.purchases.find((p) => p.minerId === 'constant').judgement.verdict, 'disagrees');
  assert.match(d.notes.join(' '), /disagreed/);
});

test('depth: no figure from anywhere is reported plainly', async () => {
  _clearDepthCache();
  const deps = { measurePool: async () => { throw Object.assign(new Error('x'), { code: 'unsupported_venue' }); }, verifySignal: async () => ({ verified: true }) };
  const buyer = { ask: async () => ({ ok: false, status: 500, ms: 1, body: { reason: 'pool_not_found' } }) };
  const d = await depthFor('PROP', { buyer, panel: ['a'], deps });
  assert.equal(d.coverage, 'none');
  assert.equal(d.trustedUsd, null);
});

test('depth: chain-only works without a buyer', async () => {
  _clearDepthCache();
  const deps = { measurePool: async () => ({ liquidity_usd: 500_000, venue: 'Orca', slot: 1, as_of: 'x', balance_skew: 1 }), verifySignal: async () => ({}) };
  const d = await depthFor('P2', { buyer: null, deps });
  assert.equal(d.coverage, 'chain only');
  assert.equal(d.trustedUsd, 500_000);
});

test('a versioned transaction message is split out and its fee payer read', () => {
  const payer = key(7);
  const msg = Buffer.concat([Buffer.from([0x80, 1, 0, 1]), Buffer.from([2]), payer, key(9), Buffer.alloc(32), Buffer.from([0, 0])]);
  const tx = Buffer.concat([Buffer.from([1]), Buffer.alloc(64), msg]).toString('base64');
  const p = parseTransaction(tx);
  assert.equal(p.version, 0);
  assert.equal(p.feePayer, toBase58(payer));
  assert.equal(p.signedAccounts, 1);
  assert.equal(p.message.length, msg.length);
});

test('treasury: participation cap is the pool depth share times the participation rate', async () => {
  _clearDepthCache();
  const mint = 'MintAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';
  const deps = {
    sol: { WSOL: 'So11111111111111111111111111111111111111112', solBalance: async () => 0, tokenHoldings: async () => new Map([[mint, { mint, decimals: 6, ui: 1000 }], ['EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', { mint: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', decimals: 6, ui: 250_000 }]]) },
    jup: { USDC: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', prices: async () => new Map([[mint, { usd: 100 }], ['EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', { usd: 1 }]]), metadata: async () => new Map([[mint, { symbol: 'AAA', name: 'A' }]]) },
    ladder: async () => ({ routable: true, points: [{ usd: 100, cost: 0 }, { usd: 10_000, cost: 0.001 }, { usd: 50_000, cost: 0.004 }] }),
    routePools: async () => [{ pool: 'P1', venue: 'Orca', share: 0.8 }, { pool: 'P2', venue: 'Meteora', share: 0.2 }],
    depthFor: async (pool) => ({ trustedUsd: pool === 'P1' ? 2_000_000 : 500_000, source: 'x', coverage: 'cross-checked' }),
  };
  const t = await loadTreasury('VAULT', { needUsd: 20_000, participation: 0.1 }, deps);
  assert.equal(Math.round(t.usdcUsd), 250_000);
  const a = t.assets[0];
  assert.equal(a.symbol, 'AAA');
  // P1 holds 80% of the sale: 2,000,000 * 0.1 / 0.8 = 250,000. P2 holds 20%: 500,000 * 0.1 / 0.2 = 250,000.
  assert.equal(Math.round(a.participationCapUsd), 250_000);
});
