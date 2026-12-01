import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { quote, makeKit, ALLOWED_INTENTS } from '../lib/buyer-kit.js';
import { LIMITS } from '../lib/telegraph.js';

const challenge = (uusdc) => ({ accepts: [{ scheme: 'exact', network: 'x' }, { scheme: 'escrow', network: 'eip155:11155111', payTo: '0xabc', extra: { message: `Pay\nAmount: ${uusdc} uUSDC\nNonce: {nonce}` } }] });
const node402 = (uusdc) => async () => new Response(JSON.stringify(challenge(uusdc)), { status: 402 });

test('a quote reads the price from the 402 challenge and signs nothing', async () => {
  const q = await quote('GAS_PRICE_GENERAL', { chain: 'base' }, { fetchImpl: node402(20000) });
  assert.deepEqual({ priced: q.priced, price_usd: q.price_usd, scheme: q.scheme }, { priced: true, price_usd: 0.02, scheme: 'escrow' });
  const free = await quote('GAS_PRICE_GENERAL', {}, { fetchImpl: async () => new Response(JSON.stringify({ message: 'no such miner' }), { status: 404 }) });
  assert.equal(free.priced, false);
  const none = await quote('GAS_PRICE_GENERAL', {}, { fetchImpl: async () => new Response(JSON.stringify({ accepts: [{ scheme: 'exact' }] }), { status: 402 }) });
  assert.equal(none.priced, false);
  await assert.rejects(quote('SOMETHING_ELSE', {}, { fetchImpl: node402(1) }), (e) => e.code === 'intent_not_allowed');
  assert.equal(ALLOWED_INTENTS.size, 10);
});

const fakeBuyer = (calls) => ({ spentUsd: 0, async ask(intent, params) { calls.push([intent, params]); this.spentUsd += 0.02; return { ok: true, status: 200, body: { result: { gas_price_gwei: 0.05 }, signal_hash: `0x${'1'.repeat(64)}`, cost_usd: 0.02 } }; } });

test('buying: allowed intent, price inside the limit, confirmed price and a receipt on disk', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'kit-'));
  const file = join(dir, 'r.jsonl');
  const calls = [];
  try {
    const kit = makeKit({ receiptsPath: file, deps: { buyer: fakeBuyer(calls), quote: async () => ({ priced: true, price_usd: 0.02 }), verify: async () => ({ verified: true }) } });
    const r = await kit.buy('GAS_PRICE_GENERAL', { chain: 'base' }, { confirmPrice: 0.02 });
    assert.equal(r.ok, true);
    assert.equal(r.signal_verified, true);
    assert.equal(r.spent_usd, 0.02);
    assert.equal(calls.length, 1);
    const line = JSON.parse(readFileSync(file, 'utf8').trim());
    assert.equal(line.outcome, 'bought');
    assert.equal(line.signal_verified, true);
    assert.equal(line.price_usd, 0.02);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('buying is refused before anything is signed when the price is over the limit, changed or the intent is not allowed', async () => {
  const calls = [];
  const kit = makeKit({ deps: { buyer: fakeBuyer(calls), quote: async (i) => ({ priced: true, price_usd: i === 'CRYPTO_PRICE_USD' ? 0.5 : 0.03 }) } });
  await assert.rejects(kit.buy('CRYPTO_PRICE_USD', { symbol: 'SOL' }, { confirmPrice: 0.5 }), (e) => e.code === 'over_limit');
  await assert.rejects(kit.buy('GAS_PRICE_GENERAL', { chain: 'base' }, { confirmPrice: 0.01 }), (e) => e.code === 'price_changed');
  assert.equal(calls.length, 0);
  const real = makeKit({ deps: { buyer: fakeBuyer(calls) } });
  await assert.rejects(real.buy('NOT_AN_INTENT', {}), (e) => e.code === 'intent_not_allowed');
  const unpriced = makeKit({ deps: { buyer: fakeBuyer(calls), quote: async () => ({ priced: false, message: 'free' }) } });
  await assert.rejects(unpriced.buy('GAS_PRICE_GENERAL', {}), (e) => e.code === 'not_priced');
  assert.equal(calls.length, 0);
});

test('the policy can lower the hard limits but never raise them, and no key means no buying', async () => {
  const kit = makeKit({ policy: { maxPerCallUsd: 5, budgetUsd: 100 }, deps: { buyer: fakeBuyer([]) } });
  assert.deepEqual(kit.limits, { maxPerCallUsd: LIMITS.maxPerCallUsd, budgetUsd: LIMITS.budgetUsd });
  assert.equal(makeKit({ policy: { maxPerCallUsd: 0.01 }, deps: { buyer: fakeBuyer([]) } }).limits.maxPerCallUsd, 0.01);
  const saved = process.env.EVM_PRIVATE_KEY;
  delete process.env.EVM_PRIVATE_KEY;
  try {
    const none = makeKit();
    assert.equal(none.ready, false);
    await assert.rejects(none.buy('GAS_PRICE_GENERAL', {}), (e) => e.code === 'no_buyer');
  } finally { if (saved) process.env.EVM_PRIVATE_KEY = saved; }
  assert.equal(existsSync('/definitely/not/here'), false);
});
