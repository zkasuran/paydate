// Draft the payday payout: USDC from the vault to each contributor, as unsigned transactions for Squads to import.
// Before drafting it checks what would make the payout fail or go to the wrong place: the vault's USDC and SOL,
// every recipient address (a token account or a mint is refused), and which recipients still need a token account.
// Each draft is then simulated against the chain. Paydate never signs and never sends.
import * as sol from './solana.js';
import { USDC } from './jupiter.js';
import { DEMO_VAULT } from '../web/js/demo.js';
import { PROGRAM, TOKEN_ACCOUNT_RENT, associatedTokenAddress, createAtaIdempotent, transferChecked, memoInstruction, compileMessage, wrapTransaction, transactionSize } from './solana-tx.js';
import { toBase58, fromBase58 } from './pools.js';

export const LIMITS = { recipients: 60, perRecipientUsd: 10_000_000, totalUsd: 50_000_000, perDraft: 6, draftBytes: 900, memoChars: 80 };
const DECIMALS = 6;
// Fee for a one-signature transaction plus room for priority fees, per draft.
const FEE_BUFFER = 50_000n;

const fail = (code, message, extra = {}) => Object.assign(new Error(message), { code, ...extra });

/** Whole USDC to raw units without float drift. A string may carry thousands commas; more than six decimals is refused. */
export function rawUsdc(amount) {
  let s;
  if (typeof amount === 'number') {
    if (!Number.isFinite(amount) || amount < 0) return null;
    s = amount.toFixed(DECIMALS);
  } else s = String(amount ?? '').trim().replace(/,/g, '');
  const m = /^(\d{1,12})(?:\.(\d{0,6}))?$/.exec(s);
  if (!m) return null;
  return BigInt(m[1]) * 1_000_000n + BigInt((m[2] || '').padEnd(DECIMALS, '0'));
}

/** A simulation error in words a treasurer can act on. */
export function explainSimulation(error) {
  const e = String(error || '');
  if (/InsufficientFundsForFee/.test(e)) return 'The vault holds no SOL for the network fee in this simulation. In Squads the member who executes pays the fee, so this alone does not block the payout.';
  if (/InsufficientFundsForRent|insufficient lamports/i.test(e)) return 'The vault does not hold enough SOL to create the new token accounts.';
  if (/Custom":1\b|Custom\\":1\b|"Custom":1}/.test(e)) return 'The vault\'s USDC account does not hold enough for this draft.';
  if (/AccountNotFound/.test(e)) return 'The vault has no account on chain yet. Send it a little SOL first.';
  return null;
}
const usd = (raw) => Number(raw) / 1e6;

const isKey = (s) => { try { return typeof s === 'string' && /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(s) && fromBase58(s).length === 32 && toBase58(fromBase58(s)) === s; } catch { return false; } };

/** Check the request before any network call. Returns the cleaned recipients with raw amounts. Throws {code:'bad_input'}. */
export function validatePayout({ vault, recipients, memo }) {
  if (!isKey(vault)) throw fail('bad_input', 'The vault must be a Solana address.');
  if (!Array.isArray(recipients) || !recipients.length) throw fail('bad_input', 'Add at least one person to pay.');
  if (recipients.length > LIMITS.recipients) throw fail('bad_input', `At most ${LIMITS.recipients} people per payout. Split the team into two payouts.`);
  const seen = new Set();
  const out = recipients.map((r, i) => {
    const wallet = String(r?.wallet ?? '').trim();
    const name = String(r?.name ?? '').replace(/[\u0000-\u001f]/g, '').trim().slice(0, 60);
    const who = name || `Recipient ${i + 1}`;
    if (!isKey(wallet)) throw fail('bad_input', `${who}: the wallet is not a Solana address.`);
    if (wallet === vault) throw fail('bad_input', `${who}: the wallet is the vault itself.`);
    if (seen.has(wallet)) throw fail('bad_input', `${who}: this wallet is listed twice. Merge the two amounts.`);
    seen.add(wallet);
    const raw = rawUsdc(r?.amount);
    if (raw == null || raw <= 0n) throw fail('bad_input', `${who}: the amount must be a positive number of USDC with at most six decimals.`);
    if (raw > BigInt(LIMITS.perRecipientUsd) * 1_000_000n) throw fail('bad_input', `${who}: more than $${LIMITS.perRecipientUsd.toLocaleString('en-US')} for one person. Check the amount.`);
    return { wallet, name, raw };
  });
  const total = out.reduce((t, r) => t + r.raw, 0n);
  if (total > BigInt(LIMITS.totalUsd) * 1_000_000n) throw fail('bad_input', 'The payout is above $50,000,000. Check the amounts.');
  const m = String(memo ?? '').replace(/[^\x20-\x7e]/g, '').trim().slice(0, LIMITS.memoChars);
  return { vault, recipients: out, total, memo: m };
}

/** Problems with a recipient address, from its account on chain. A token account or a mint as "wallet" loses the money. */
export function recipientProblem(acct) {
  if (!acct) return { level: 'note', text: 'never used on chain: a new wallet. Its token account is created with the payout.' };
  if (acct.executable) return { level: 'refuse', text: 'is a program, not a wallet.' };
  const owner = acct.owner;
  const type = acct.data?.parsed?.type;
  if (owner === PROGRAM.TOKEN || owner === PROGRAM.TOKEN_2022) {
    return { level: 'refuse', text: type === 'mint' ? 'is a token mint, not a wallet.' : 'is a token account, not a wallet. Ask for the wallet address that owns it.' };
  }
  if (owner !== PROGRAM.SYSTEM) return { level: 'warn', text: `is an account of program ${owner.slice(0, 4)}…${owner.slice(-4)}, not a plain wallet. Pay it only if it is a multisig or vault that can move tokens.` };
  return null;
}

/** Split recipients into drafts that stay small enough for Squads to wrap in its own transaction. */
export function chunk(recipients, build) {
  const drafts = [];
  let cur = [];
  for (const r of recipients) {
    const next = [...cur, r];
    if (cur.length && (next.length > LIMITS.perDraft || build(next).bytes > LIMITS.draftBytes)) { drafts.push(cur); cur = [r]; } else cur = next;
  }
  if (cur.length) drafts.push(cur);
  return drafts;
}

/** Instructions and message for one draft. Only recipients without a token account get a create instruction. */
export function draftMessage({ vault, source, mint, recipients, memo, blockhash }) {
  const instructions = [];
  for (const r of recipients) {
    if (r.needsAccount) instructions.push(createAtaIdempotent({ payer: vault, ata: r.ata, owner: r.wallet, mint }));
    instructions.push(transferChecked({ source, mint, destination: r.ata, authority: vault, amount: r.raw, decimals: DECIMALS }));
  }
  if (memo) instructions.push(memoInstruction(memo));
  const m = compileMessage({ payer: vault, instructions, recentBlockhash: blockhash });
  return { ...m, instructions, bytes: transactionSize(m.message, m.header[0]) };
}

export const realDeps = { sol };

/**
 * The vault's USDC accounts. Public RPC nodes rate-limit the owner index (getTokenAccountsByOwner) or refuse it without
 * a key, so when that read fails the vault's associated USDC account, where a vault's USDC normally sits, is read directly.
 */
async function vaultUsdc(vault, mint, deps) {
  try { return await deps.sol.tokenBalance(vault, mint); }
  catch (e) {
    if (e.code === 'not_found') throw e;
    const ata = associatedTokenAddress(vault, mint);
    const [acct] = await deps.sol.parsedAccounts([ata]);
    const info = acct?.data?.parsed?.info;
    // Nothing there proves nothing: the USDC may sit in another account the index would have found. Report the outage.
    if (!info || info.mint !== mint || info.owner !== vault || !info.tokenAmount) throw e;
    const ta = info.tokenAmount;
    return { accounts: [{ address: ata, amount: Number(ta.uiAmountString ?? ta.uiAmount ?? 0), raw: String(ta.amount), state: info.state || 'initialized' }], via: 'associated account' };
  }
}

/**
 * Build the payout drafts. Throws typed failures (bad_input, insufficient_usdc, insufficient_sol, bad_recipient,
 * no_usdc_account). The sample vault is drafted without balance checks or simulation, and says so.
 */
export async function buildPayout(req, deps = realDeps) {
  const { vault, recipients, total, memo } = validatePayout(req);
  const mint = USDC;
  const sample = vault === DEMO_VAULT;
  const wallets = recipients.map((r) => r.wallet);
  const atas = wallets.map((w) => associatedTokenAddress(w, mint));
  // One read for every wallet and its USDC account. The sample vault does not exist and is not checked, so it costs no reads.
  const [both, vaultBal, vaultSol, bh] = await Promise.all([
    deps.sol.parsedAccounts([...wallets, ...atas]),
    sample ? { accounts: [] } : vaultUsdc(vault, mint, deps),
    sample ? { lamports: 0n, sol: 0 } : deps.sol.nativeBalance(vault),
    deps.sol.latestBlockhash(),
  ]);
  const accts = both.slice(0, wallets.length);
  const ataAccts = both.slice(wallets.length);
  const warnings = [];
  const refused = [];
  const fresh = [];
  recipients.forEach((r, i) => {
    r.ata = atas[i];
    const a = ataAccts[i];
    const info = a?.data?.parsed?.info;
    // An existing account must really be this owner's USDC account; anything else is refused rather than overwritten.
    if (a && (info?.mint !== mint || info?.owner !== r.wallet)) refused.push(`${r.name || r.wallet}: its USDC token account address holds something else.`);
    if (info?.state === 'frozen') refused.push(`${r.name || r.wallet}: its USDC account is frozen, so a transfer would fail.`);
    r.needsAccount = !a;
    const p = recipientProblem(accts[i]);
    const who = r.name || `${r.wallet.slice(0, 6)}…`;
    if (p?.level === 'refuse') refused.push(`${r.name || r.wallet} ${p.text}`);
    else if (p?.level === 'note') fresh.push(who);
    else if (p) warnings.push(`${who} ${p.text}`);
  });
  if (refused.length) throw fail('bad_recipient', refused.join(' '), { problems: refused });
  // A wallet nobody has used may be a mistyped address that still decodes, so it is named once for a human to confirm.
  if (fresh.length === 1) warnings.unshift(`${fresh[0]} has a wallet never used on chain. Confirm the address with its owner before approving. Its USDC account is created with the payout.`);
  else if (fresh.length) warnings.unshift(`${fresh.length} wallets have never been used on chain: ${fresh.join(', ')}. Confirm these addresses with their owners before approving. Their USDC accounts are created with the payout.`);

  // Pay from the vault's largest USDC account, which must cover the whole payout.
  const source = (vaultBal.accounts || []).filter((a) => a.state !== 'frozen').slice().sort((a, b) => (BigInt(b.raw ?? 0) > BigInt(a.raw ?? 0) ? 1 : -1))[0];
  const sourceRaw = source ? BigInt(source.raw ?? rawUsdc(source.amount) ?? 0n) : 0n;
  const newAccounts = recipients.filter((r) => r.needsAccount).length;
  const rent = BigInt(newAccounts) * TOKEN_ACCOUNT_RENT;
  // In Squads the executing member pays the network fee; the vault pays only the rent of new token accounts.
  const solNeeded = newAccounts ? rent + FEE_BUFFER : 0n;
  if (!sample) {
    if (!source) throw fail('no_usdc_account', 'The vault has no USDC account, so there is nothing to pay from. Finish the sales first.');
    if (sourceRaw < total) throw fail('insufficient_usdc', `The vault's USDC account holds $${usd(sourceRaw).toLocaleString('en-US')}; this payout needs $${usd(total).toLocaleString('en-US')}. Finish the sales, or pay part of the team now.`, { haveUsd: usd(sourceRaw), needUsd: usd(total) });
    if (vaultSol.lamports < solNeeded) throw fail('insufficient_sol', `The vault holds ${vaultSol.sol} SOL; creating ${newAccounts} new token account(s) needs about ${Number(solNeeded) / 1e9} SOL for rent. Send SOL to the vault first.`, { haveSol: vaultSol.sol, needSol: Number(solNeeded) / 1e9 });
  }
  const from = source?.address ?? associatedTokenAddress(vault, mint);
  const groups = chunk(recipients, (rs) => draftMessage({ vault, source: from, mint, recipients: rs, memo: memo ? `${memo} 99/99` : '', blockhash: bh.blockhash }));
  const drafts = [];
  for (const [i, rs] of groups.entries()) {
    const label = memo ? `${memo} ${i + 1}/${groups.length}` : '';
    const d = draftMessage({ vault, source: from, mint, recipients: rs, memo: label, blockhash: bh.blockhash });
    const tx = wrapTransaction(d.message, d.header[0]);
    const base64 = Buffer.from(tx).toString('base64');
    const draft = {
      index: i + 1, of: groups.length, memo: label || null,
      totalUsdc: usd(rs.reduce((t, r) => t + r.raw, 0n)),
      recipients: rs.map((r) => ({ name: r.name || null, wallet: r.wallet, usdc: usd(r.raw), tokenAccount: r.ata, createsAccount: r.needsAccount })),
      createsAccounts: rs.filter((r) => r.needsAccount).length,
      bytes: d.bytes, messageBase58: toBase58(d.message), transactionBase64: base64,
    };
    draft.simulation = sample ? { ok: null, skipped: 'sample vault: it holds nothing on chain' } : await deps.sol.simulate(base64).catch(() => ({ ok: null, skipped: 'simulation unavailable right now' }));
    if (draft.simulation.ok === false) draft.simulation.hint = explainSimulation(draft.simulation.error);
    drafts.push(draft);
  }
  return {
    vault, mint, sample, totalUsdc: usd(total), people: recipients.length, drafts,
    checks: {
      vaultUsdc: source ? source.amount : 0, sourceAccount: from, vaultSol: vaultSol.sol, newAccounts, rentSol: Number(rent) / 1e9,
      allSimulated: !sample && drafts.every((d) => d.simulation.ok === true), feePayerIsVault: true, blockhashSlot: bh.slot,
    },
    warnings,
    as_of: new Date().toISOString(),
  };
}
