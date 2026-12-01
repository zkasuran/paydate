import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { INTENTS, secondOpinion, pickPanel, panelFor, _reset, spentUsd } from '../lib/intel/second-opinion.js';
import { INTEL, serve } from '../lib/intel/index.js';
import { callTool } from '../lib/tools.js';
import { judgeIntent, trustedFor } from '../web/js/score.js';

test.beforeEach(() => { _reset(); delete process.env.PAYDATE_SECOND_BUDGET_USD; });

const HASH = `0x${'ab'.repeat(32)}`;
const panel = [{ id: '11', slug: 'first', rank: 1 }, { id: '22', slug: 'second', rank: 2 }, { id: '33', slug: 'third', rank: 3 }];
/** A buyer that answers from a table: miner id -> result object. A failed purchase maps to null. */
const buyer = (table, calls = []) => ({
  spentUsd: 0,
  async ask(intent, params, { minerId } = {}) {
    calls.push({ intent, params, minerId });
    const result = table[minerId];
    if (result === null) return { ok: false, status: 503, ms: 4, body: { error: 'miner unavailable' } };
    this.spentUsd += 0.01;
    return { ok: true, status: 200, ms: 4, body: { cost_usd: 0.01, miner_name: `Miner ${minerId}`, miner_id: minerId, signal_hash: HASH, result } };
  },
});
const deps = (table, calls) => ({ buyer: buyer(table, calls), panel, verifySignal: async () => ({ verified: true }) });
const asset = { kind: 'asset', symbol: 'USDC', price_usd: 0.9998 };

test('what each check is compared on: the token price, the cheapest EVM gas price, the validator balance and the certificate', () => {
  assert.deepEqual(INTENTS.stable.plan(asset), { params: { symbol: 'USDC' }, measured: 0.9998 });
  assert.equal(INTENTS.stable.plan({ kind: 'board' }), null);
  const rails = { rails: [{ chain: 'solana', gas_price_gwei: null }, { chain: 'base', gas_price_gwei: 0.006 }, { chain: 'ethereum', gas_price_gwei: 0.05 }] };
  assert.deepEqual(INTENTS.rails.plan(rails), { params: { chain: 'base' }, measured: 0.006 });
  assert.equal(INTENTS.rails.plan({ rails: [{ chain: 'solana' }] }), null);
  assert.deepEqual(INTENTS.staking.plan({ kind: 'ethereum-validator', validator: { validator_index: 400000, effective_balance: 32_000_000_000 } }), { params: { validator_index: '400000' }, measured: 32_000_000_000 });
  assert.equal(INTENTS.staking.plan({ kind: 'solana-validators' }), null);
  assert.deepEqual(INTENTS.infra.plan({ kind: 'url', url: 'https://example.com/', final_url: 'https://www.example.com/x', tls: { valid: true } }), { params: { host: 'www.example.com' }, measured: true });
  assert.equal(INTENTS.infra.plan({ kind: 'url', url: 'http://example.com/', tls: null }), null);
});

test('a purchase that agrees is reported with the miner, the price and the node receipt', async () => {
  const calls = [];
  const t = await secondOpinion('stable', asset, deps({ 11: { price_usd: 0.99985 } }, calls));
  assert.equal(t.status, 'agrees');
  assert.equal(t.answer, 0.99985);
  assert.equal(t.score, 1);
  assert.deepEqual({ id: t.miner.id, slug: t.miner.slug, rank: t.miner.rank }, { id: '11', slug: 'first', rank: 1 });
  assert.equal(t.cost_usd, 0.01);
  assert.equal(t.signal_verified, true);
  assert.match(t.receipt_url, /\/engine\/v1\/signal\/0xabab/);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].minerId, '11'); // asked for by id, never routed to whoever ranks first
  assert.equal(spentUsd(), 0.01);
});

test('a purchase that disagrees is flagged and a loose one is called close', async () => {
  assert.equal((await secondOpinion('stable', asset, deps({ 11: { price_usd: 0.9 } }))).status, 'disagrees');
  _reset();
  assert.equal((await secondOpinion('stable', asset, deps({ 11: { price_usd: 1.012 } }))).status, 'loose'); // 1.3% off a 1% tolerance
});

test('a miner that answers without the figure is skipped for the next one and both purchases are counted', async () => {
  const calls = [];
  const t = await secondOpinion('stable', asset, deps({ 11: {}, 22: { price_usd: 1 } }, calls));
  assert.equal(t.miner.slug, 'second');
  assert.equal(calls.length, 2);
  assert.deepEqual(t.tried.map((x) => [x.miner, x.bought, x.answered]), [['first', true, false], ['second', true, true]]);
  assert.equal(spentUsd(), 0.02);
});

test('when no miner answers there is no verdict, nothing is cached and at most two purchases are tried', async () => {
  const calls = [];
  const t = await secondOpinion('stable', asset, deps({ 11: null, 22: null, 33: { price_usd: 1 } }, calls));
  assert.equal(t.status, 'no_answer');
  assert.equal(calls.length, 2); // the third miner is never asked
  const again = await secondOpinion('stable', asset, deps({ 11: { price_usd: 1 } }));
  assert.equal(again.status, 'agrees'); // a failure was not remembered
});

test('the same question inside ten minutes is answered from memory and buys nothing', async () => {
  const calls = [];
  const d = deps({ 11: { price_usd: 1 } }, calls);
  await secondOpinion('stable', asset, d);
  const again = await secondOpinion('stable', asset, d);
  assert.equal(again.cached, true);
  assert.equal(calls.length, 1);
  const later = await secondOpinion('stable', asset, { ...d, now: () => Date.now() + 11 * 60_000 });
  assert.equal(later.cached, undefined);
  assert.equal(calls.length, 2);
});

test('the spending limit of an instance stops purchases and a server with no buyer says so', async () => {
  process.env.PAYDATE_SECOND_BUDGET_USD = '0.01';
  const calls = [];
  await secondOpinion('stable', asset, deps({ 11: { price_usd: 1 } }, calls));
  const t = await secondOpinion('stable', { ...asset, symbol: 'USDT' }, deps({ 11: { price_usd: 1 } }, calls));
  assert.equal(t.status, 'unavailable');
  assert.match(t.reason, /spending limit/);
  assert.equal(calls.length, 1);
  const saved = process.env.EVM_PRIVATE_KEY;
  delete process.env.EVM_PRIVATE_KEY;
  try { assert.equal((await secondOpinion('stable', asset, {})).status, 'off'); } finally { if (saved) process.env.EVM_PRIVATE_KEY = saved; }
});

test('an answer with nothing to check buys nothing', async () => {
  const calls = [];
  const t = await secondOpinion('stable', { kind: 'board' }, deps({ 11: { price_usd: 1 } }, calls));
  assert.equal(t.status, 'not_applicable');
  assert.equal(calls.length, 0);
  assert.equal((await secondOpinion('nope', asset, {})).status, 'not_applicable');
});

test('the certificate check compares a yes or no, for a miner that answers with a boolean or a word', async () => {
  const url = { kind: 'url', url: 'https://example.com/', tls: { valid: true } };
  assert.equal((await secondOpinion('infra', url, deps({ 11: { certificate_valid: true } }))).status, 'agrees');
  _reset();
  assert.equal((await secondOpinion('infra', url, deps({ 11: { certificate_valid: false } }))).status, 'disagrees');
  assert.equal(judgeIntent('SSL_VERIFICATION_CERT', { certificate_valid: 'yes' }, true).verdict, 'agrees');
  assert.equal(judgeIntent('SSL_VERIFICATION_CERT', 'maybe', true).verdict, 'unusable');
  assert.equal(trustedFor('SSL_VERIFICATION_CERT', true, [false]), true); // the reading settles it
});

test('the panel never contains a miner of ours', () => {
  const rows = [{ miner_slug: 'ours-1', rank: 1, score: 0.9 }, { miner_slug: 'idle', rank: 2, score: 0.8 }, { miner_slug: 'good-1', rank: 3, score: 0.7 }, { miner_slug: 'good-2', rank: 4, score: 0.6 }, { miner_slug: 'unknown', rank: 5, score: 0.5 }];
  const bySlug = new Map([['ours-1', { id: 1, slug: 'ours-1', wallet_address: '0xAAA', activation_status: 'active' }], ['idle', { id: 2, slug: 'idle', wallet_address: '0xBBB', activation_status: 'inactive' }],
    ['good-1', { id: 3, slug: 'good-1', wallet_address: '0xCCC', activation_status: 'active' }], ['good-2', { id: 4, slug: 'good-2', wallet_address: '0xDDD', activation_status: 'active' }]]);
  assert.deepEqual(pickPanel(rows, bySlug, '0xaaa', 3).map((m) => m.slug), ['good-1', 'good-2']);
  assert.deepEqual(pickPanel(rows, bySlug, '0xaaa', 3, ['good-1']).map((m) => m.slug), ['good-2'], 'a skipped miner is left out');
  const file = JSON.parse(readFileSync(new URL('../lib/intel/panels.json', import.meta.url), 'utf8'));
  assert.equal(file.excluded_wallet, '0x8b224783fe5b3c52b7db0cb9b1754f8812b75287');
  for (const spec of Object.values(INTENTS)) assert.ok(panelFor(spec.intent).length >= 2, `${spec.intent} has two independent miners`);
});

const reply = () => ({ headers: {}, setHeader(k, v) { this.headers[k] = v; }, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } });
const guard = (over) => ({ limited: () => false, clientIp: () => '9.9.9.9', cached: (_k, _t, f) => f(), ...over });

test('only the HTTP route buys when asked and six a minute is the limit', async () => {
  const saved = INTEL.stable.run;
  INTEL.stable.run = async () => asset;
  try {
    const calls = [];
    const g = guard({ secondDeps: deps({ 11: { price_usd: 0.9999 } }, calls) });
    let res = reply();
    await serve('stable', { method: 'GET', query: { asset: 'USDC' } }, res, g);
    assert.equal(res.body.telegraph, undefined);
    assert.equal(calls.length, 0); // a plain call never spends
    res = reply();
    await serve('stable', { method: 'GET', query: { asset: 'USDC', second_opinion: '1' } }, res, g);
    assert.equal(res.code, 200);
    assert.equal(res.body.price_usd, 0.9998);
    assert.equal(res.body.telegraph.status, 'agrees');
    assert.equal(calls.length, 1);
    res = reply();
    await serve('stable', { method: 'GET', query: { asset: 'USDC', second_opinion: '1' } }, res, guard({ secondDeps: g.secondDeps, limited: (k) => /second$/.test(k) }));
    assert.equal(res.code, 200);
    assert.equal(res.body.telegraph.status, 'unavailable');
    assert.equal(res.body.price_usd, 0.9998); // the check itself still answers
    // The MCP tools call run() and have no way to buy.
    const viaMcp = await callTool('stablecoin_watch', { asset: 'USDC', second_opinion: '1' });
    assert.equal(viaMcp.ok, true);
    assert.equal(viaMcp.result.telegraph, undefined);
    assert.equal(calls.length, 1);
  } finally { INTEL.stable.run = saved; }
});
