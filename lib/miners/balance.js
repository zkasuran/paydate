// WALLET_BALANCE_CHECK_GENERAL for Solana: what one address holds of SOL or of one SPL token, read at one slot.
// Every token account the owner has for the mint is counted (associated or not, Token and Token-2022), which is where
// wallet explorers that only read the associated account go wrong. A token account address is answered from itself.
import * as sol from '../solana.js';
import { resolveToken } from '../tokens.js';
import { fail, requireSolana, looksEvm, units, solscan } from './common.js';

export const intent = 'WALLET_BALANCE_CHECK_GENERAL';

const NATIVE = new Set(['', 'sol', 'native', 'lamports', 'solana']);

export async function answer(q, deps = { sol, resolveToken }) {
  const address = String(q.address ?? q.wallet ?? '').trim();
  if (looksEvm(address)) throw fail('unsupported_chain', 'That is an EVM address or ENS name. This miner answers for Solana addresses only.', { supported_chains: ['solana'] });
  if (/\.sol$/i.test(address)) throw fail('bad_input', 'Solana name service domains are not resolved here. Send the base58 address.');
  if (!sol.ADDRESS.test(address)) throw fail('bad_input', 'Send a Solana address: base58, 32 to 44 characters.');
  const chain = requireSolana(q.chain);
  const tokenIn = String(q.token ?? '').trim();
  const asOf = new Date().toISOString();

  const [acct] = await deps.sol.parsedAccounts([address]);
  const parsed = acct?.data?.parsed;
  if (parsed?.type === 'mint') throw fail('bad_input', 'That address is a token mint, not a wallet. Ask for its supply instead.');

  // A token account: its own balance answers the question, as long as the caller did not ask about another token.
  if (parsed?.type === 'account' && acct.owner !== '11111111111111111111111111111111') {
    const info = parsed.info;
    const t = tokenIn && !NATIVE.has(tokenIn.toLowerCase()) ? await deps.resolveToken(tokenIn) : null;
    if (t && t.mint !== info.mint) throw fail('bad_input', `That address is a token account for ${info.mint}, not for ${t.symbol || t.mint}.`);
    const meta = t || (await deps.resolveToken(info.mint).catch(() => null));
    const balance = Number(info.tokenAmount.uiAmountString ?? info.tokenAmount.uiAmount);
    return {
      address, chain, balance, token_symbol: meta?.symbol || null, token_mint: info.mint, decimals: info.tokenAmount.decimals, raw_amount: String(info.tokenAmount.amount),
      account_kind: 'token account', owner: info.owner, accounts: 1, slot: null, as_of: asOf, confidence: 0.98,
      source: 'Solana RPC getMultipleAccounts (confirmed)', explorer: solscan('account', address),
      summary: `Token account ${address.slice(0, 6)}… holds ${units(balance)} ${meta?.symbol || 'tokens'} (owner ${info.owner.slice(0, 6)}…).`,
    };
  }

  if (!tokenIn || NATIVE.has(tokenIn.toLowerCase())) {
    const b = await deps.sol.nativeBalance(address);
    return {
      address, chain, balance: b.sol, token_symbol: 'SOL', token_mint: null, decimals: 9, raw_amount: String(b.lamports),
      account_kind: acct ? 'account' : 'no account (never funded or closed)', accounts: acct ? 1 : 0,
      slot: b.slot, as_of: asOf, confidence: 0.99, source: 'Solana RPC getBalance (confirmed)', explorer: solscan('account', address),
      token_note: 'Native SOL only. Wrapped SOL is a separate token: ask with token So11111111111111111111111111111111111111112.',
      summary: `${address.slice(0, 6)}… holds ${units(b.sol)} SOL at slot ${b.slot}.`,
    };
  }

  const t = await deps.resolveToken(tokenIn);
  let b;
  try { b = await deps.sol.tokenBalance(address, t.mint, { maxBytes: 3_000_000 }); }
  catch (e) {
    if (e.code === 'too_large') throw fail('too_many_accounts', 'That address owns too many token accounts of this mint to sum in one read. It is most likely a program authority, not a wallet.');
    throw e;
  }
  const decimals = b.decimals ?? t.decimals ?? null;
  return {
    address, chain, balance: b.ui, token_symbol: t.symbol || null, token_mint: t.mint, decimals, raw_amount: String(b.raw),
    account_kind: acct ? 'account' : 'no account (never funded or closed)', accounts: b.accounts.length, token_accounts: b.accounts.slice(0, 10),
    slot: b.slot, as_of: asOf, confidence: t.matchedBy === 'mint' || t.verified ? 0.98 : 0.85,
    token_note: t.sameSymbol ? `${t.sameSymbol} other token(s) share the symbol ${t.symbol}; this is the ${t.verified ? 'verified' : 'most liquid'} one, mint ${t.mint}.` : null,
    source: 'Solana RPC getTokenAccountsByOwner (confirmed)', explorer: solscan('account', address),
    summary: `${address.slice(0, 6)}… holds ${units(b.ui)} ${t.symbol || 'tokens'} across ${b.accounts.length} token account${b.accounts.length === 1 ? '' : 's'} at slot ${b.slot}.`,
  };
}
