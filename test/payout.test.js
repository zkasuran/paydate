import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { isOnCurve, findProgramAddress, associatedTokenAddress, createAtaIdempotent, transferChecked, memoInstruction, compileMessage, wrapTransaction, transactionSize, shortVec, PROGRAM } from '../lib/solana-tx.js';
import { validatePayout, rawUsdc, recipientProblem, buildPayout, chunk, explainSimulation, LIMITS } from '../lib/payout.js';
import { toBase58, fromBase58 } from '../lib/pools.js';
import { parseTransaction } from '../lib/draft.js';
import handler from '../api/payout.js';
import { DEMO_VAULT } from '../web/js/demo.js';

const USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
const wallet = () => toBase58(generateKeyPairSync('ed25519').publicKey.export({ format: 'der', type: 'spki' }).subarray(-32));

test('real ed25519 public keys are on the curve, derived addresses are not', () => {
  for (let i = 0; i < 40; i++) assert.equal(isOnCurve(fromBase58(wallet())), true);
  for (let i = 0; i < 40; i++) {
    const [addr] = findProgramAddress([randomBytes(20)], PROGRAM.ATA);
    assert.equal(isOnCurve(fromBase58(addr)), false);
  }
  assert.equal(isOnCurve(new Uint8Array(31)), false);
});

test('associated token accounts match addresses that exist on mainnet', () => {
  // Read from chain on 2026-11-30: getTokenAccountsByOwner for this owner returned this USDC account.
  assert.equal(associatedTokenAddress('FHpcNSe6tb2n15bAdq4BkeYWGyZKFD7yLYrH92ng7wCT', USDC), '7xrjio4HMDaBCXCHdFoqBUvP3epvh7DKnECpmVBZ5ZW3');
  // The same owner and mint under Token-2022 is a different account.
  assert.notEqual(associatedTokenAddress('FHpcNSe6tb2n15bAdq4BkeYWGyZKFD7yLYrH92ng7wCT', USDC, PROGRAM.TOKEN_2022), '7xrjio4HMDaBCXCHdFoqBUvP3epvh7DKnECpmVBZ5ZW3');
});

test('compact-u16 lengths encode as the runtime reads them', () => {
  assert.deepEqual(shortVec(0), [0]);
  assert.deepEqual(shortVec(127), [127]);
  assert.deepEqual(shortVec(128), [0x80, 1]);
  assert.deepEqual(shortVec(16384), [0x80, 0x80, 1]);
});

test('a payout message puts the vault first as the only signer and parses back', () => {
  const vault = wallet();
  const people = [wallet(), wallet()];
  const source = associatedTokenAddress(vault, USDC);
  const ixs = people.flatMap((p, i) => { const ata = associatedTokenAddress(p, USDC); return [createAtaIdempotent({ payer: vault, ata, owner: p, mint: USDC }), transferChecked({ source, mint: USDC, destination: ata, authority: vault, amount: 1_500_000n * BigInt(i + 1), decimals: 6 })]; });
  ixs.push(memoInstruction('Paydate payroll 2026-12-01 1/1'));
  const m = compileMessage({ payer: vault, instructions: ixs, recentBlockhash: toBase58(randomBytes(32)) });
  assert.deepEqual(m.header, [1, 0, 7]); // one signer; read-only: the two owners, the mint and four programs (ATA, system, token, memo)
  assert.equal(m.accountKeys[0], vault);
  const tx = wrapTransaction(m.message, 1);
  assert.equal(tx.length, transactionSize(m.message, 1));
  const parsed = parseTransaction(Buffer.from(tx).toString('base64'));
  assert.equal(parsed.version, 'legacy');
  assert.equal(parsed.feePayer, vault);
  assert.equal(parsed.signatures, 1);
  // TransferChecked data: instruction 12, amount little-endian, decimals.
  const t = ixs[1].data;
  assert.equal(t[0], 12);
  assert.equal(new DataView(t.buffer).getBigUint64(1, true), 1_500_000n);
  assert.equal(t[9], 6);
});

test('USDC amounts convert to raw units exactly', () => {
  assert.equal(rawUsdc(5000), 5_000_000_000n);
  assert.equal(rawUsdc(0.1 + 0.2), 300_000n);
  assert.equal(rawUsdc('1,234.56'), 1_234_560_000n);
  assert.equal(rawUsdc('0.0000001'), null);
  assert.equal(rawUsdc('-5'), null);
  assert.equal(rawUsdc('abc'), null);
});

test('payout validation catches what would lose or misdirect money', () => {
  const vault = wallet();
  const a = wallet();
  const ok = validatePayout({ vault, recipients: [{ name: 'Ada', wallet: a, amount: 100 }], memo: 'Paydate payroll\n2026-12-01 ✓' });
  assert.equal(ok.total, 100_000_000n);
  assert.equal(ok.memo, 'Paydate payroll2026-12-01');
  const bad = (recipients, re) => assert.throws(() => validatePayout({ vault, recipients }), (e) => e.code === 'bad_input' && re.test(e.message));
  bad([], /at least one/);
  bad([{ wallet: 'not-a-key', amount: 1 }], /not a Solana address/);
  bad([{ wallet: vault, amount: 1 }], /the vault itself/);
  bad([{ wallet: a, amount: 1 }, { wallet: a, amount: 2 }], /listed twice/);
  bad([{ wallet: a, amount: 0 }], /positive/);
  bad([{ wallet: a, amount: '1.1234567' }], /six decimals/);
  bad([{ wallet: a, amount: 20_000_000 }], /more than/);
  bad(Array.from({ length: LIMITS.recipients + 1 }, () => ({ wallet: wallet(), amount: 1 })), /At most/);
});

test('a token account, a mint or a program is refused as a recipient; a new wallet is only noted', () => {
  assert.equal(recipientProblem(null).level, 'note');
  assert.equal(recipientProblem({ owner: PROGRAM.SYSTEM, data: ['', 'base64'] }), null);
  assert.equal(recipientProblem({ owner: PROGRAM.TOKEN, data: { parsed: { type: 'account' } } }).level, 'refuse');
  assert.match(recipientProblem({ owner: PROGRAM.TOKEN, data: { parsed: { type: 'mint' } } }).text, /mint/);
  assert.equal(recipientProblem({ owner: PROGRAM.SYSTEM, executable: true }).level, 'refuse');
  assert.equal(recipientProblem({ owner: 'SQDS4ep65T869zMMBKyuUq6aD6EgTu8psMjkvj52pCf', data: {} }).level, 'warn');
});

test('recipients are split into drafts that stay small', () => {
  const rs = Array.from({ length: 14 }, (_, i) => i);
  const groups = chunk(rs, (g) => ({ bytes: 100 + g.length * 91 }));
  assert.deepEqual(groups.map((g) => g.length), [6, 6, 2]);
  const tight = chunk(rs.slice(0, 5), (g) => ({ bytes: g.length * 400 }));
  assert.deepEqual(tight.map((g) => g.length), [2, 2, 1]);
});

const fakeSol = (over = {}) => ({
  parsedAccounts: async (keys) => keys.map(() => null),
  tokenBalance: async () => ({ ui: 10_000, accounts: [{ address: 'Src1111111111111111111111111111111111111111', amount: 10_000, raw: '10000000000', state: 'initialized' }] }),
  nativeBalance: async () => ({ lamports: 1_000_000_000n, sol: 1 }),
  latestBlockhash: async () => ({ blockhash: toBase58(randomBytes(32)), slot: 1 }),
  simulate: async () => ({ ok: true, error: null, logs: [] }),
  ...over,
});

test('the payout builder checks balances, drafts in groups and simulates every draft', async () => {
  const vault = wallet();
  const people = Array.from({ length: 8 }, (_, i) => ({ name: `P${i}`, wallet: wallet(), amount: 100 + i }));
  const r = await buildPayout({ vault, recipients: people, memo: 'Paydate payroll 2026-12-01' }, { sol: fakeSol() });
  assert.equal(r.drafts.length, 2);
  assert.equal(r.drafts.reduce((t, d) => t + d.recipients.length, 0), 8);
  assert.ok(r.drafts.every((d) => d.bytes <= LIMITS.draftBytes && d.simulation.ok === true && d.memo.startsWith('Paydate payroll 2026-12-01 ')));
  assert.equal(r.checks.newAccounts, 8);
  assert.equal(r.checks.allSimulated, true);
  assert.equal(r.totalUsdc, people.reduce((t, p) => t + p.amount, 0));
  // Every wallet is new: named once, in one line, for a person to confirm.
  assert.equal(r.warnings.length, 1);
  assert.match(r.warnings[0], /^8 wallets have never been used on chain: P0, P1, .*P7\. Confirm these addresses/);
  await assert.rejects(buildPayout({ vault, recipients: [{ wallet: wallet(), amount: 20_000 }] }, { sol: fakeSol() }), (e) => e.code === 'insufficient_usdc' && e.needUsd === 20_000);
  await assert.rejects(buildPayout({ vault, recipients: [{ wallet: wallet(), amount: 1 }] }, { sol: fakeSol({ nativeBalance: async () => ({ lamports: 0n, sol: 0 }) }) }), (e) => e.code === 'insufficient_sol');
  await assert.rejects(buildPayout({ vault, recipients: [{ wallet: wallet(), amount: 1 }] }, { sol: fakeSol({ tokenBalance: async () => ({ ui: 0, accounts: [] }) }) }), (e) => e.code === 'no_usdc_account');
  await assert.rejects(buildPayout({ vault, recipients: [{ name: 'Wrong', wallet: wallet(), amount: 1 }] }, { sol: fakeSol({ parsedAccounts: async (keys) => keys.map(() => ({ owner: PROGRAM.TOKEN, data: { parsed: { type: 'account', info: {} } } })) }) }), (e) => e.code === 'bad_recipient' && /Wrong/.test(e.message));
});

test('an existing account at the recipient address must be their USDC account; existing accounts are not re-created', async () => {
  const vault = wallet();
  const a = wallet();
  const ata = associatedTokenAddress(a, USDC);
  const mine = { owner: PROGRAM.TOKEN, data: { parsed: { type: 'account', info: { mint: USDC, owner: a, state: 'initialized' } } } };
  const r = await buildPayout({ vault, recipients: [{ wallet: a, amount: 5 }] }, { sol: fakeSol({ parsedAccounts: async (keys) => keys.map((k) => (k === ata ? mine : { owner: PROGRAM.SYSTEM, data: ['', 'base64'] })) }) });
  assert.equal(r.checks.newAccounts, 0);
  assert.equal(r.drafts[0].createsAccounts, 0);
  const frozen = { ...mine, data: { parsed: { type: 'account', info: { ...mine.data.parsed.info, state: 'frozen' } } } };
  await assert.rejects(buildPayout({ vault, recipients: [{ wallet: a, amount: 5 }] }, { sol: fakeSol({ parsedAccounts: async (keys) => keys.map((k) => (k === ata ? frozen : null)) }) }), (e) => e.code === 'bad_recipient' && /frozen/.test(e.message));
});

test('the sample vault drafts without balance checks or simulation', async () => {
  const r = await buildPayout({ vault: DEMO_VAULT, recipients: [{ wallet: wallet(), amount: 70_000 }] }, { sol: fakeSol({ tokenBalance: async () => ({ ui: 0, accounts: [] }), nativeBalance: async () => ({ lamports: 0n, sol: 0 }), simulate: async () => { throw new Error('must not simulate'); } }) });
  assert.equal(r.sample, true);
  assert.equal(r.drafts[0].simulation.ok, null);
});

test('simulation errors are explained in plain words', () => {
  assert.match(explainSimulation('"InsufficientFundsForFee"'), /member who executes/);
  assert.match(explainSimulation('{"InstructionError":[1,{"Custom":1}]}'), /USDC account/);
  assert.equal(explainSimulation('something else'), null);
});

test('the payout endpoint takes POST JSON only and maps failures to status codes', async () => {
  const res = () => ({ headers: {}, setHeader(k, v) { this.headers[k] = v; }, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } });
  const r1 = res(); await handler({ method: 'GET', headers: {} }, r1); assert.equal(r1.code, 405);
  const r2 = res(); await handler({ method: 'POST', headers: {}, body: 'not json' }, r2); assert.equal(r2.code, 400);
  const r3 = res(); await handler({ method: 'POST', headers: {}, body: { vault: 'x', recipients: [] } }, r3); assert.equal(r3.code, 400); assert.equal(r3.body.error, 'bad_input');
});
