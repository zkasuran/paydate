import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { load as yamlLoad } from 'js-yaml';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { verifyMessage } from 'viem';
import { PROFILES, judgeIntent, trustedFor, judge, asNumber } from '../web/js/score.js';
import { crossCheck, buying, panelFor } from '../lib/intel.js';
import { confirmSale, USDC, WSOL } from '../web/js/confirm.js';
import { rowProblems, curate, similarity } from '../evaluator/quality.js';
import { submissionMessage, signedUpload } from '../evaluator/upload.mjs';
import { makers } from '../evaluator/build.mjs';
import { checkDescriptor } from '../miner/check-yaml.mjs';
import { context } from '../lib/treasury.js';
import { byIntent } from '../web/js/catalog.js';

test('every served intent has a scoring profile on a field of its live response format', () => {
  const snap = JSON.parse(readFileSync(new URL('../miner/intents.snapshot.json', import.meta.url), 'utf8')).intents;
  for (const intent of Object.keys(byIntent)) {
    const p = PROFILES[intent];
    assert.ok(p, intent);
    assert.ok(snap[intent].response.fields.some((f) => f.name === p.field), `${intent}.${p.field}`);
  }
});

test('numeric scoring follows relative tolerance and stays precise for tiny prices', () => {
  assert.equal(judgeIntent('CRYPTO_PRICE_USD', 0.000002, 0.000002).score, 10000);
  assert.equal(judgeIntent('CRYPTO_PRICE_USD', 0.000002002, 0.000002).score, 9500); // 0.1% off, window 2%
  assert.equal(judgeIntent('CRYPTO_PRICE_USD', 0.0000021, 0.000002).verdict, 'disagrees'); // 5% off
  assert.equal(judgeIntent('LIQUIDITY_DEPTH_VERIFY_GENERAL', 36_000_000, 550_000).verdict, 'disagrees');
  assert.equal(judgeIntent('LIQUIDITY_DEPTH_VERIFY_GENERAL', 17_970_000, 17_960_000).score, judge({ answerUsd: 17_970_000, measuredUsd: 17_960_000 }).score);
  assert.equal(judgeIntent('TOKEN_TOTAL_SUPPLY_VERIFY_GENERAL', 6861485608794996, 6861485608.794996).verdict, 'disagrees'); // raw units
  assert.equal(judgeIntent('WALLET_BALANCE_CHECK_GENERAL', '3,232,682.36', 3232682.355002).verdict, 'agrees');
  assert.equal(judgeIntent('WALLET_BALANCE_CHECK_GENERAL', 0, 0).verdict, 'agrees');
  assert.equal(judgeIntent('WALLET_BALANCE_CHECK_GENERAL', 1, 0).verdict, 'disagrees');
  assert.equal(judgeIntent('FINANCIAL_DATA_GENERAL', { market_cap_usd: 1.66e9 }, 8.0e8).verdict, 'disagrees'); // FDV as market cap
  assert.equal(judgeIntent('FINANCIAL_DATA_GENERAL', 8.06e8, 8.0e8).verdict, 'agrees');
  assert.equal(judgeIntent('TVL_LOOKUP_GENERAL', 'n/a', 1).verdict, 'unusable');
  assert.equal(asNumber('$1,234.5'), 1234.5);
});

test('transaction scoring: the status must match, the slot earns the other half', () => {
  const ref = { status: 'reverted', block_number: 475852833 };
  assert.equal(judgeIntent('ONCHAIN_TX_LOOKUP_GENERAL', { status: 'confirmed', block_number: 475852833 }, ref).score, 0);
  assert.equal(judgeIntent('ONCHAIN_TX_LOOKUP_GENERAL', { status: 'reverted', block_number: 475852833 }, ref).score, 10000);
  assert.equal(judgeIntent('ONCHAIN_TX_LOOKUP_GENERAL', { status: 'reverted' }, ref).score, 5000);
  assert.equal(judgeIntent('ONCHAIN_TX_LOOKUP_GENERAL', 'not_found', { status: 'not_found' }).score, 10000);
  assert.equal(judgeIntent('ONCHAIN_TX_LOOKUP_GENERAL', 'success', ref).verdict, 'unusable');
});

test('the trusted figure: the lower one for depth-like answers, the chain for recorded facts', () => {
  assert.equal(trustedFor('LIQUIDITY_DEPTH_VERIFY_GENERAL', 1_000_000, [1_010_000]), 1_000_000);
  assert.equal(trustedFor('TVL_LOOKUP_GENERAL', 1_000_000, [900_000]), 900_000);
  assert.equal(trustedFor('WALLET_BALANCE_CHECK_GENERAL', 5, [6]), 5);
  assert.equal(trustedFor('CRYPTO_PRICE_USD', null, [1, 2, 3]), 2);
  assert.equal(trustedFor('LIQUIDITY_DEPTH_VERIFY_GENERAL', null, []), null);
});

test('cross-check: a bought answer that agrees is kept, one that disagrees is dropped', async () => {
  const buyer = { ask: async (_i, _p, { minerId }) => ({ ok: true, status: 200, ms: 3, body: { cost_usd: 0.01, miner_name: minerId || 'router', miner_id: 501, result: { price_usd: minerId === 'bad' ? 0.5 : 0.2401 }, signal_hash: `0x${'2'.repeat(64)}` } }) };
  const r = await crossCheck({ intent: 'CRYPTO_PRICE_USD', params: { symbol: 'JUP' }, measured: 0.24, buyer, panel: ['routed', 'bad'], deps: { verifySignal: async () => ({ verified: true }) } });
  assert.equal(r.coverage, 'cross-checked');
  assert.equal(r.trusted, 0.24);
  assert.equal(r.purchases.find((p) => p.minerId === 'bad').judgement.verdict, 'disagrees');
  assert.match(r.notes.join(' '), /disagreed/);
  const none = await crossCheck({ intent: 'CRYPTO_PRICE_USD', params: {}, measured: null });
  assert.equal(none.coverage, 'none');
  const txr = await crossCheck({ intent: 'ONCHAIN_TX_LOOKUP_GENERAL', params: {}, measured: { status: 'confirmed', block_number: 5 }, buyer: { ask: async () => ({ ok: true, status: 200, body: { result: { status: 'confirmed', block_number: 5 } } }) }, panel: ['routed'], deps: { verifySignal: async () => ({}) } });
  assert.equal(txr.purchases[0].judgement.score, 10000);
  assert.deepEqual([...buying({})], ['liquidity']);
  assert.deepEqual(panelFor('CRYPTO_PRICE_USD', { PAYDATE_PANEL_CRYPTO_PRICE_USD: '880401, routed' }), ['880401', 'routed']);
});

test('confirming a sale: the vault must sell the token and receive USDC in a transaction that succeeded', () => {
  const vault = 'VauLt1111111111111111111111111111111111111';
  const mint = 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN';
  const tx = { status: 'confirmed', slot: 9, token_changes: [{ owner: vault, mint, change: -1000 }, { owner: vault, mint: USDC, change: 240.5 }], sol_changes: [] };
  assert.deepEqual(confirmSale(tx, { vault, mint }), { ok: true, receivedUsdc: 240.5, soldTokens: 1000, slot: 9 });
  assert.equal(confirmSale({ ...tx, status: 'reverted' }, { vault, mint }).ok, false);
  assert.equal(confirmSale({ ...tx, status: 'not_found' }, { vault, mint }).ok, false);
  assert.match(confirmSale({ ...tx, token_changes: [] }, { vault, mint }).reason, /did not change the vault/);
  assert.match(confirmSale({ ...tx, token_changes: [{ owner: vault, mint, change: -5 }] }, { vault, mint }).reason, /No USDC/);
  const solSale = { status: 'confirmed', slot: 10, token_changes: [{ owner: vault, mint: USDC, change: 70 }], sol_changes: [{ account: vault, change: -1.000005 }] };
  assert.equal(confirmSale(solSale, { vault, mint: WSOL }).soldTokens, 1.000005);
});

test('row checks match the pool rules, and near-duplicate prompts are caught', () => {
  const good = { prompt: 'What is the total supply of JUP on Solana, in whole tokens?', chosen: 'JUP has 6,861,485,608.79 tokens in total supply.', rejected: 'The total supply of JUP is 6861485608794996 tokens.', label_kind: 'preference_pair' };
  assert.deepEqual(rowProblems(good, 'TOKEN_TOTAL_SUPPLY_VERIFY_GENERAL'), []);
  assert.ok(rowProblems({ ...good, rejected: good.chosen }, 'X').includes('identical_answers'));
  assert.ok(rowProblems({ ...good, prompt: 'short' }, 'X').includes('prompt too_short'));
  assert.ok(rowProblems({ ...good, chosen: 'no numbers here at all' }, 'X').some((p) => p.startsWith('schema_mismatch')));
  assert.ok(rowProblems({ ...good, intent_id: 'OTHER' }, 'X').includes('intent_id does not match'));
  const near = { ...good, prompt: 'What is the total supply of JUP on Solana, in whole tokens??' };
  const { kept, dropped } = curate([good, near], 'X');
  assert.equal(kept.length, 1);
  assert.match(dropped[0].reasons.join(), /near_duplicate|duplicate_case/);
  assert.ok(similarity('abc def ghi', 'abc def ghi') === 1);
});

test('the upload is signed over the exact five-line message the node rebuilds', async () => {
  assert.equal(submissionMessage({ intent: 'CODE_REVIEW_GENERAL', bodySha256: 'ab', nonce: 'n1' }), 'Telegraph eval-pool submission v1\nintent_id: CODE_REVIEW_GENERAL\nbody_sha256: ab\nnonce: n1\nchain_id: 11155111');
  const account = privateKeyToAccount(generatePrivateKey());
  const body = Buffer.from('{"prompt":"p"}\n');
  const up = await signedUpload({ intent: 'TVL_LOOKUP_GENERAL', body, account, nonce: 'nonce-123' });
  assert.match(up.url, new RegExp(`intent_id=TVL_LOOKUP_GENERAL&submitter=${account.address}`));
  const message = submissionMessage({ intent: 'TVL_LOOKUP_GENERAL', bodySha256: up.bodySha256, nonce: 'nonce-123' });
  assert.equal(await verifyMessage({ address: account.address, message, signature: up.headers['x-evalpool-signature'] }), true);
  assert.equal(up.headers['content-type'], 'application/x-ndjson');
});

test('row makers turn real-shaped answers into rows that pass the pool checks', async () => {
  const at = '2026-11-30T18:00:00.000Z';
  const fixtures = {
    balance: [{ address: 'Czfq3xZZDmsdGdUyrNLtRhGc47cXcZtLG4crryfu44zE', balance: 3232682.355002, token_symbol: 'USDC', token_mint: USDC, decimals: 6, raw_amount: '3232682355002', accounts: 2, token_accounts: [{ amount: 3232682 }, { amount: 0.355002 }], slot: 1, as_of: at, explorer: 'https://solscan.io/account/x', account_kind: 'account' }, {}],
    supply: [{ token_symbol: 'JUP', token_mint: 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN', total_supply: 6861485608.794996, raw_supply: '6861485608794996', circulating_supply: 3.3e9, mint_authority: null, slot: 2, explorer: 'https://solscan.io/token/x' }, { _t: { fdvUsd: 1.66e9 } }],
    market: [{ asset: 'JUP', token_mint: 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN', market_cap_usd: 8.0e8, volume_24h_usd: 6.1e6, organic_volume_24h_usd: 8.3e5, fdv_usd: 1.66e9, liquidity_usd: 3.9e6, circulating_supply: 3.3e9, price_usd: 0.24, as_of: at }, {}],
    'token-liquidity': [{ kind: 'token', token_symbol: 'JUP', token_mint: 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN', tvl_usd: 3.05e6, pools_counted: 30, pools: [{ pair: 'JUP/SOL', venue: 'Meteora DLMM', liquidity_usd: 1.6e6 }], chain_checks: [], as_of: at, explorer: 'https://solscan.io/token/x' }, {}],
  };
  for (const [cap, [answer, q]] of Object.entries(fixtures)) {
    for (let i = 0; i < 4; i++) {
      const rows = await makers[cap].rows(answer, q, i);
      for (const r of rows) assert.deepEqual(rowProblems(r, 'X'), [], `${cap} row ${i}: ${r._mode}`);
    }
  }
  const txRows = await makers.tx.rows({ tx_hash: 'sig', status: 'reverted', slot: 5, block_time: at, error: '{"InstructionError":[1,{"Custom":7}]}', fee_sol: 0.000005, from: 'payer', explorer: 'https://solscan.io/tx/sig' }, {}, 0);
  assert.deepEqual(rowProblems(txRows[0], 'X'), []);
  assert.equal(makers.price.deterministic, true);
});

test('the seven-intent descriptor passes every check against the intent snapshot', () => {
  const text = readFileSync(new URL('../web/miner/treasury-solana.yaml', import.meta.url), 'utf8').replaceAll('__BASE_URL__', 'https://paydate.vercel.app');
  const y = yamlLoad(text);
  assert.deepEqual(checkDescriptor(y).problems, []);
  assert.equal(y.semantics.supported_intents.length, 7);
  const broken = structuredClone(y);
  broken.intent_mapping.WALLET_BALANCE_CHECK_GENERAL.output.balance.unit = 'lamports';
  broken.intent_mapping.CRYPTO_PRICE_USD.output.price = { path: 'price_usd' };
  broken.endpoints[1].external_path = '/api/miner/nowhere';
  const p = checkDescriptor(broken).problems.join('\n');
  assert.match(p, /unit lamports/);
  assert.match(p, /maps price, which is not a field/);
  assert.match(p, /does not serve/);
});

test('the registered depth descriptor is byte-identical to what registration 6207 committed to', async () => {
  const { createHash } = await import('node:crypto');
  const bytes = readFileSync(new URL('../web/miner/paydate-solana-pool-depth.yaml', import.meta.url));
  const onChain = JSON.parse(readFileSync(new URL('../evidence/chain-updateMiner.json', import.meta.url), 'utf8')).yamlHash;
  assert.equal(`0x${createHash('sha256').update(bytes).digest('hex')}`, onChain);
});

test('market context: share of supply held and the price check', () => {
  const c = context({ ui: 1_000_000, price: 0.24 }, { mcapUsd: 8e8, volume24hUsd: 6e6, organicVolume24hUsd: 8e5, totalSupply: 6.86e9 }, { supplyRaw: 6_861_485_608_794_996n, decimals: 6, mintAuthority: null }, { priceUsd: 0.2405, pool: 'P' });
  assert.ok(Math.abs(c.supply.heldPct - 0.014574) < 1e-5);
  assert.equal(c.supply.supplyFixed, true);
  assert.equal(c.priceCheck.verdict, 'agrees');
  assert.equal(c.priceCheck.spreadBps, 21);
  assert.equal(context({ ui: 1, price: 1 }, {}, null, { priceUsd: 1.5 }).priceCheck.verdict, 'disagrees');
});
