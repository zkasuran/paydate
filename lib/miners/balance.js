// WALLET_BALANCE_CHECK_GENERAL for Solana: what one address holds of SOL or of one SPL token, read at one slot.
// Every token account the owner has for the mint is counted (associated or not, Token and Token-2022), which is where
// wallet explorers that only read the associated account go wrong. A token account address is answered from itself.
import * as sol from '../solana.js';
import * as evm from '../evm.js';
import { resolveToken } from '../tokens.js';
import { resolveSymbol, sameSymbol, isNative as isNativeEvm, chainsWith } from '../evm-tokens.js';
import { fail, requireSolana, looksEvm, units, solscan } from './common.js';

export const intent = 'WALLET_BALANCE_CHECK_GENERAL';

const NATIVE = new Set(['', 'sol', 'native', 'lamports', 'solana']);

/** An EVM address: the native coin or one ERC-20 (by symbol on that chain, or by its 0x address), read at one block. */
async function evmBalance(q, address, deps) {
  const chain = deps.evm.resolveChain(q.chain, { fallback: 'ethereum' });
  const c = deps.evm.CHAINS[chain];
  const tokenIn = String(q.token ?? '').trim();
  const asOf = new Date().toISOString();
  const rawBlock = String(q.block ?? '').trim();
  const block = /^\d{1,12}$/.test(rawBlock) ? Number(rawBlock) : undefined;
  if (isNativeEvm(tokenIn, c.native)) {
    const a = await deps.evm.account(chain, address, { block });
    const balance = Number(deps.evm.formatUnits(a.wei, 18));
    return {
      address, chain, chain_id: c.id, balance, token_symbol: c.native, token_address: null, decimals: 18, raw_amount: String(a.wei),
      account_kind: a.isContract ? 'contract' : 'externally owned account', nonce: a.nonce, block_number: a.block, slot: null, as_of: asOf, confidence: 0.98,
      source: 'EVM JSON-RPC eth_getBalance (public nodes, the fresher of two)', explorer: deps.evm.explorer(chain, 'address', address),
      token_note: `Native ${c.native} only. A wrapped or bridged token is a separate token: ask with its symbol or 0x address.`,
      summary: `${address.slice(0, 8)}… holds ${units(balance)} ${c.native} on ${c.name} at block ${a.block}.`,
    };
  }
  const t = await (deps.resolveSymbol || resolveSymbol)(chain, tokenIn);
  if (!t) {
    const where = chainsWith(tokenIn.replace(/^\$/, ''));
    throw fail('unknown_token', `${tokenIn.slice(0, 30)} is not on the ${c.name} token list.${where.length ? ` It is listed on ${where.join(', ')}.` : ''} Send its 0x address to read any ERC-20.`, { supported_chains: deps.evm.CHAIN_NAMES });
  }
  const b = await deps.evm.erc20Balance(chain, t.address, address, { block });
  // A symbol from the wider list is a claim. The contract must call itself that too, or the answer would be about another token.
  if (t.from === 'token list' && !sameSymbol(b.symbol, t.symbol)) throw fail('unknown_token', `The ${t.symbol} contract on ${c.name} calls itself ${String(b.symbol).slice(0, 20)}. Send its 0x address to read exactly that token.`);
  const balance = Number(deps.evm.formatUnits(b.raw, b.decimals));
  return {
    address, chain, chain_id: c.id, balance, token_symbol: b.symbol || t.symbol, token_address: t.address, decimals: b.decimals, raw_amount: String(b.raw),
    account_kind: 'address', block_number: b.block, slot: null, as_of: asOf, confidence: t.listed ? 0.98 : 0.93,
    source: 'EVM JSON-RPC eth_call balanceOf (public nodes, the fresher of two)', explorer: deps.evm.explorer(chain, 'token', `${t.address}?a=${address}`),
    token_note: t.listed ? null : 'This token is not on the Paydate list. Its symbol and decimals were read from the contract.',
    summary: `${address.slice(0, 8)}… holds ${units(balance)} ${b.symbol || t.symbol || 'tokens'} on ${c.name} at block ${b.block}.`,
  };
}

export async function answer(q, deps = { sol, resolveToken, evm }) {
  deps = { ...deps, evm: deps.evm ?? evm };
  const address = String(q.address ?? q.wallet ?? '').trim();
  if (deps.evm.isEnsName(address)) {
    // An ENS name is read on Ethereum, then the balance is read on the chain asked for (Ethereum when none is named).
    const ens = await deps.evm.resolveEns(address);
    const a = await evmBalance(q, ens.address, deps);
    return { ...a, address_input: address, address: ens.address, ens_name: ens.name, summary: `${address} (${ens.address.slice(0, 8)}…) ${a.summary.replace(/^\S+ /, '')}` };
  }
  if (/^0x/i.test(address)) {
    if (!deps.evm.isAddress(address)) throw fail('bad_input', 'An EVM address is 0x followed by 40 hex characters.');
    return evmBalance(q, address, deps);
  }
  if (looksEvm(address)) throw fail('bad_input', 'Send a Solana or EVM address.');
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
