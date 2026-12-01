// TOKEN_TOTAL_SUPPLY_VERIFY_GENERAL for Solana: the supply recorded on the mint account, decimals applied, with the
// mint and freeze authorities (a live mint authority means the supply can still grow) and Jupiter's circulating figure.
import * as sol from '../solana.js';
import * as evm from '../evm.js';
import { resolveToken } from '../tokens.js';
import { resolveSymbol, sameSymbol, chainsWith } from '../evm-tokens.js';
import { fail, spreadBps, units, solscan } from './common.js';

export const intent = 'TOKEN_TOTAL_SUPPLY_VERIFY_GENERAL';

/** The chain an EVM question is about, or null when it is a Solana question (no chain, solana, or a base58 mint). */
function evmChainOf(input, chainIn, e) {
  const c = String(chainIn ?? '').trim().toLowerCase();
  if (/^0x/i.test(input)) return e.resolveChain(c, { fallback: 'ethereum' });
  if (!c || ['solana', 'sol', 'solana-mainnet', 'mainnet-beta'].includes(c)) return null;
  try { return e.resolveChain(c); } catch (err) { throw Object.assign(err, { supported_chains: ['solana', ...e.CHAIN_NAMES] }); }
}

/** ERC-20 total supply at one block, decimals applied. A symbol is looked up on the named chain's list. */
async function evmSupply(input, chain, deps) {
  const c = deps.evm.CHAINS[chain];
  if (/^0x/i.test(input) && !deps.evm.isAddress(input)) throw fail('bad_input', 'An EVM token address is 0x followed by 40 hex characters.');
  const t = await (deps.resolveSymbol || resolveSymbol)(chain, input);
  if (!t) throw fail('unknown_token', `${input.slice(0, 30)} is not on the ${c.name} token list.${chainsWith(input).length ? ` It is listed on ${chainsWith(input).join(', ')}.` : ''} Send its 0x address to read any ERC-20.`, { supported_chains: ['solana', ...deps.evm.CHAIN_NAMES] });
  const info = await deps.evm.erc20Info(chain, t.address);
  if (t.from === 'token list' && !sameSymbol(info.symbol, t.symbol)) throw fail('unknown_token', `The ${t.symbol} contract on ${c.name} calls itself ${String(info.symbol).slice(0, 20)}. Send its 0x address to read exactly that token.`);
  const total = Number(deps.evm.formatUnits(info.supply, info.decimals));
  return {
    token: input, token_symbol: info.symbol || t.symbol, token_name: info.name, token_address: t.address, chain, chain_id: c.id,
    total_supply: total, raw_supply: String(info.supply), decimals: info.decimals, circulating_supply: null,
    mint_authority: null, freeze_authority: null, supply_fixed: null, block_number: info.block, slot: null, as_of: new Date().toISOString(),
    confidence: t.listed ? 0.99 : 0.95, token_note: t.listed ? null : 'This token is not on the Paydate list. Its symbol and decimals were read from the contract.',
    source: 'EVM JSON-RPC eth_call totalSupply (public nodes, the fresher of two)', explorer: deps.evm.explorer(chain, 'token', t.address),
    summary: `${info.symbol || t.symbol || t.address.slice(0, 8)} has ${units(total)} tokens in total supply on ${c.name} at block ${info.block}. A contract can change its supply if it keeps a mint function: check the issuer's controls.`,
  };
}

export async function answer(q, deps = { sol, resolveToken, evm }) {
  deps = { ...deps, evm: deps.evm ?? evm };
  let input = String(q.token ?? q.mint ?? q.symbol ?? q.address ?? '').trim();
  if (!input) throw fail('bad_input', 'Send a token mint address or a symbol such as JUP.');
  // The intent describes the token as "symbol or contract address, and its chain", so the chain may be written after it: "USDC on Base".
  let chainIn = q.chain;
  const split = deps.evm.splitChainSuffix(input);
  if (split && !String(chainIn ?? '').trim()) { input = split.token; chainIn = split.chain; }
  const evmChain = evmChainOf(input, chainIn, deps.evm);
  if (evmChain) return evmSupply(input, evmChain, deps);
  let t;
  try { t = await deps.resolveToken(input, { requireVerified: true, nativeOnly: true }); }
  catch (e) {
    // A symbol with no verified Solana token (UNI, LINK, AAVE) or one native to another chain is asked about on Ethereum when it is listed there.
    if (['unknown_token', 'unsupported_chain'].includes(e.code) && !/^0x/i.test(input) && await (deps.resolveSymbol || resolveSymbol)('ethereum', input)) return evmSupply(input, 'ethereum', deps);
    throw e;
  }
  const [supply, mints] = await Promise.all([deps.sol.tokenSupply(t.mint), deps.sol.mintInfo([t.mint])]);
  const m = mints.get(t.mint) || {};
  const jupTotal = t.totalSupply ?? null;
  const gap = spreadBps(supply.ui, jupTotal);
  return {
    token: input, token_symbol: t.symbol || null, token_mint: t.mint, chain: 'solana',
    total_supply: supply.ui, raw_supply: String(supply.raw), decimals: supply.decimals,
    circulating_supply: t.circSupply ?? null,
    mint_authority: m.mintAuthority ?? null, freeze_authority: m.freezeAuthority ?? null, supply_fixed: m.mintAuthority == null,
    token_program: m.program ?? null, slot: supply.slot, as_of: new Date().toISOString(),
    cross_check: { jupiter_total_supply: jupTotal, difference_bps: gap },
    confidence: gap == null || gap <= 10 ? 0.99 : 0.95,
    token_note: t.sameSymbol ? `${t.sameSymbol} other token(s) share the symbol ${t.symbol}; this is the verified one, mint ${t.mint}.` : null,
    source: 'Solana RPC getTokenSupply and the mint account (confirmed)', explorer: solscan('token', t.mint),
    summary: `${t.symbol || t.mint.slice(0, 6)} has ${units(supply.ui)} tokens in total supply at slot ${supply.slot}. ${m.mintAuthority ? 'A mint authority is still set, so supply can grow.' : 'The mint authority is revoked, so supply cannot grow.'}`,
  };
}
