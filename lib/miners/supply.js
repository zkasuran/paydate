// TOKEN_TOTAL_SUPPLY_VERIFY_GENERAL for Solana: the supply recorded on the mint account, decimals applied, with the
// mint and freeze authorities (a live mint authority means the supply can still grow) and Jupiter's circulating figure.
import * as sol from '../solana.js';
import { resolveToken } from '../tokens.js';
import { fail, spreadBps, units, solscan } from './common.js';

export const intent = 'TOKEN_TOTAL_SUPPLY_VERIFY_GENERAL';

export async function answer(q, deps = { sol, resolveToken }) {
  const input = String(q.token ?? q.mint ?? q.symbol ?? '').trim();
  if (!input) throw fail('bad_input', 'Send a token mint address or a symbol such as JUP.');
  const t = await deps.resolveToken(input, { requireVerified: true, nativeOnly: true });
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
