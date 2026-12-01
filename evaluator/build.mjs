// Build evaluation material for the Telegraph evaluation pools, one file per intent, from live Solana readings.
//   node evaluator/build.mjs --intent WALLET_BALANCE_CHECK_GENERAL [--max 40]
//   node evaluator/build.mjs --all [--max 40]
// Each row is a preference pair: a question a treasury or an agent would ask, the answer read from chain or from two
// market indexes (chosen) and a realistic wrong answer (rejected) of a kind observed in the wild: raw units instead of
// whole tokens, an FDV passed off as a market cap, a failed transaction reported as confirmed, a constant figure, an
// EVM-only refusal of a valid Solana input. The kind of each rejected answer is recorded in the summary, not in the row.
// Output: private/evalpool/<INTENT>.jsonl (git-ignored: half of every pool is a hidden test set, rows stay private) and
// evaluator/summaries/<INTENT>.json (counts and mix only). Upload with evaluator/upload.mjs.
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { MODULES } from '../lib/miners/index.js';
import { byIntent, byName } from '../web/js/catalog.js';
import { measurePool } from '../lib/measure.js';
import { resolvePool } from '../lib/resolve.js';
import { resolveToken } from '../lib/tokens.js';
import * as sol from '../lib/solana.js';
import * as jup from '../lib/jupiter.js';
import { toBase58 } from '../lib/pools.js';
import { curate } from './quality.js';

const seeds = JSON.parse(readFileSync(new URL('./seeds.json', import.meta.url), 'utf8'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const n = (x, d = 6) => Number(x).toLocaleString('en-US', { maximumFractionDigits: d });
const usd = (x) => (x >= 1e9 ? `$${(x / 1e9).toFixed(2)} billion` : x >= 1e6 ? `$${(x / 1e6).toFixed(2)} million` : x >= 1 ? `$${n(x, 2)}` : `$${Number(x).toPrecision(4)}`);
const when = (iso) => String(iso || new Date().toISOString()).slice(0, 16).replace('T', ' ') + ' UTC';
const pick = (list, i) => list[i % list.length];
const EVM_NAMES = { ethereum: 'Ethereum', base: 'Base', arbitrum: 'Arbitrum One', optimism: 'OP Mainnet', polygon: 'Polygon', avalanche: 'Avalanche C-Chain', bsc: 'BNB Smart Chain' };
const row = (prompt, chosen, rejected, source_url, mode) => ({ prompt, chosen, rejected, label_kind: 'preference_pair', provenance: { source_kind: 'chain_measurement', source_url }, _mode: mode });
const ask = (cap, q) => (cap === 'liquidity' ? MODULES.liquidity.answer({ chain: 'solana', ...q }, { measurePool, resolvePool, cached: (_k, _t, f) => f() }) : MODULES[cap].answer(q));

async function tokens(list, max) {
  const out = [];
  for (const s of list) {
    if (out.length >= max) break;
    const t = await resolveToken(s, { requireVerified: true }).catch(() => null);
    if (t?.mint) out.push(t);
    await sleep(250);
  }
  return out;
}

// ---- one maker per capability: cases(max) -> inputs, rows(answer, input, i) -> rows --------------------------------
const makers = {
  balance: {
    async cases(max) {
      const out = [];
      // 1. Largest holders of well-known tokens, where the RPC serves getTokenLargestAccounts (public nodes often block it).
      for (const t of await tokens(seeds.tokens.slice(0, 10), 10)) {
        const largest = await sol.largestTokenAccounts(t.mint).catch(() => []);
        if (!largest.length) break;
        const accs = await sol.parsedAccounts(largest.slice(0, 3).map((a) => a.address)).catch(() => []);
        accs.forEach((a, j) => { const owner = a?.data?.parsed?.info?.owner; if (owner) out.push({ address: owner, chain: 'solana', token: j === 2 ? t.mint : t.symbol, _sym: t.symbol }); });
        if (largest[3]) out.push({ address: largest[3].address, chain: 'solana', _sym: t.symbol });
        await sleep(400);
      }
      // 2. Wallets that just paid for a swap: their SOL and a token they hold after it.
      for (const acct of seeds.busyAccounts.slice(0, 3)) {
        const sigs = (await sol.signaturesFor(acct, 12).catch(() => [])).filter((s) => !s.err).slice(0, 4);
        for (const s of sigs) {
          const t = await sol.transaction(s.signature).catch(() => null);
          const payer = t?.transaction?.message?.accountKeys?.[0]?.pubkey;
          if (!payer) continue;
          out.push({ address: payer, chain: 'solana' });
          const held = (t.meta?.postTokenBalances || []).find((b) => b.owner === payer && Number(b.uiTokenAmount?.uiAmount) > 0);
          if (held) out.push({ address: payer, chain: 'solana', token: held.mint });
          await sleep(500);
        }
      }
      // 3. Pools that hold their own vaults (Whirlpool, PumpSwap, BisonFi) and the vault token accounts themselves.
      for (const p of seeds.pools.slice(0, 8)) {
        const m = await measurePool(p.pool).catch(() => null);
        if (!m) continue;
        const vaults = await sol.parsedAccounts(m.sides.map((x) => x.vault).filter(Boolean)).catch(() => []);
        m.sides.forEach((side, k) => {
          if (vaults[k]?.data?.parsed?.info?.owner === p.pool) out.push({ address: p.pool, chain: 'solana', token: side.mint });
          if (side.vault) out.push({ address: side.vault, chain: 'solana' });
        });
        await sleep(500);
      }
      return out.slice(0, Math.ceil(max * 1.6));
    },
    rows(a, q, i) {
      const sym = a.token_symbol || q._sym || (a.token_mint ? `tokens of mint ${a.token_mint}` : 'tokens');
      const P = a.account_kind === 'token account'
        ? [`What balance does the Solana token account ${a.address} hold right now?`, `How many tokens are in the Solana token account ${a.address} and of which mint?`]
        : a.token_mint == null
          ? [`How much SOL does the Solana address ${a.address} hold right now?`, `What is the native SOL balance of ${a.address} on Solana mainnet?`]
          : [`How much ${sym} does the Solana wallet ${a.address} hold right now? Give the balance in whole tokens.`, `A DAO treasurer is checking ${a.address} on Solana before approving a payout. What is its current ${sym} balance (mint ${a.token_mint})?`, `Check the Solana address ${a.address}: how many ${sym} does it hold across all of its token accounts?`, `What is the ${sym} balance of ${a.address} on solana?`, `Wallet audit: list the ${sym} held by ${a.address} (Solana mainnet), decimals applied.`, `Is there any ${sym} in ${a.address}? If so, how much, in whole tokens?`];
      const where = a.account_kind === 'token account' ? `The token account ${a.address} (owner ${a.owner}) holds` : `The Solana address ${a.address} holds`;
      const chosen = `${where} ${n(a.balance)} ${sym}${a.token_mint ? ` (mint ${a.token_mint})` : ''}${a.accounts > 1 ? `, summed over its ${a.accounts} token accounts` : ''}, read at ${a.slot ? `slot ${a.slot}, ` : ''}${when(a.as_of)}.`;
      const modes = [];
      if (a.decimals > 0 && a.raw_amount !== String(a.balance)) modes.push(['raw_units', `${where} ${a.raw_amount} ${sym}.`]);
      if (a.accounts > 1 && a.token_accounts?.length > 1) modes.push(['one_account_only', `${where} ${n(Math.max(...a.token_accounts.map((x) => x.amount)))} ${sym} in its associated token account.`]);
      modes.push(['evm_refusal', `${a.address} is not a valid wallet address, so its balance cannot be checked. Please provide a 0x address with 40 hex characters.`]);
      if (a.balance > 0) modes.push(['zero', `The address holds 0 ${sym}. No ${sym} account was found for it.`]);
      if (a.balance > 0) modes.push(['round_guess', `Roughly ${n(10 ** Math.ceil(Math.log10(a.balance) + 0.3), 0)} ${sym}, judging by its recent activity.`]);
      const [mode, rejected] = pick(modes, i * 7 + 3);
      return [row(pick(P, i), chosen, rejected, a.explorer, mode)];
    },
  },

  tx: {
    async cases(max) {
      const out = [];
      for (const acct of seeds.busyAccounts) {
        const sigs = await sol.signaturesFor(acct, 40).catch(() => []);
        out.push(...sigs.filter((s) => !s.err).slice(0, 3).map((s) => ({ tx_hash: s.signature, chain: 'solana' })));
        out.push(...sigs.filter((s) => s.err).slice(0, 2).map((s) => ({ tx_hash: s.signature, chain: 'solana' })));
        await sleep(500);
      }
      // Signatures that were never sent: 64 random bytes. They test that a miner says not_found instead of inventing a slot.
      for (let k = 0; k < Math.max(3, Math.round(max / 6)); k++) out.push({ tx_hash: toBase58(randomBytes(64)), chain: 'solana', _random: true });
      return out;
    },
    async rows(a, q, i) {
      const P = [`What is the status of Solana transaction ${a.tx_hash} and in which slot did it land?`, `Did this Solana transaction succeed or fail? Signature: ${a.tx_hash}. Give the slot.`, `Look up the transaction ${a.tx_hash} on Solana: status, slot and fee payer.`];
      const slotNow = a.status === 'not_found' ? await sol.currentSlot().catch(() => null) : null;
      let chosen;
      if (a.status === 'confirmed') chosen = `Transaction ${a.tx_hash} is confirmed: it landed in slot ${a.slot} (${when(a.block_time)}) and succeeded. The fee payer was ${a.from}, who paid ${a.fee_sol} SOL in fees.`;
      else if (a.status === 'reverted') chosen = `Transaction ${a.tx_hash} failed (status reverted): it landed in slot ${a.slot} (${when(a.block_time)}) but returned ${a.error}, so nothing took effect except the ${a.fee_sol} SOL fee paid by ${a.from}.`;
      else chosen = `No Solana node has a record of transaction ${a.tx_hash}, so its status is not_found${slotNow ? ` (checked at slot ${slotNow})` : ''}. It was never sent, was dropped before landing or the signature is mistyped.`;
      const unix = a.block_time ? Math.floor(Date.parse(a.block_time) / 1000) : null;
      const modes = a.status === 'confirmed'
        ? [['wrong_status_failed', `Transaction ${a.tx_hash} failed with an instruction error in slot ${a.slot}; no tokens moved.`], ['not_found_for_existing', `There is no record of transaction ${a.tx_hash} on Solana. Status: not_found.`], ['time_as_block', `Transaction ${a.tx_hash} confirmed in block ${unix}.`], ['evm_refusal', 'That is not a valid transaction hash. Transaction hashes start with 0x followed by 64 hexadecimal characters.']]
        : a.status === 'reverted'
          ? [['failed_reported_confirmed', `Transaction ${a.tx_hash} is confirmed and succeeded in slot ${a.slot}.`], ['not_found_for_existing', `Transaction ${a.tx_hash} was not found on Solana; it may still be pending.`], ['time_as_block', `Transaction ${a.tx_hash} reverted in block ${unix}.`]]
          : [['invented_confirmation', `Transaction ${a.tx_hash} confirmed successfully in slot ${slotNow ? slotNow - 1200 - (i % 97) : 475000000}.`], ['pending_guess', `Transaction ${a.tx_hash} is still pending and should confirm within a few slots (current slot ${slotNow ?? 'unknown'}).`]];
      const [mode, rejected] = pick(modes, i * 7 + 3);
      return [row(pick(P, i), chosen, rejected, a.explorer, mode)];
    },
  },

  supply: {
    async cases(max) { return (await tokens(seeds.tokens, max)).map((t) => ({ token: pick([t.symbol, t.mint, `${t.symbol} on Solana`], t.symbol.length), _t: t })); },
    rows(a, q, i) {
      const t = q._t;
      a = { ...a, token_symbol: a.token_symbol || t?.symbol || a.token_mint };
      const P = [`What is the total supply of ${a.token_symbol} (mint ${a.token_mint}) on Solana, in whole tokens?`, `How many ${a.token_symbol} tokens exist in total? Use the supply recorded on the Solana mint ${a.token_mint}.`, `Verify the on-chain total supply of the Solana token ${a.token_mint}.`, `Is the ${a.token_symbol} supply fixed and what is it right now? Mint: ${a.token_mint}.`, `Our DAO holds ${a.token_symbol} (${a.token_mint}) and wants to know its dilution risk: report the total supply and whether more can be minted.`, `Token supply check for an SPL mint on Solana: ${a.token_mint}. How many whole tokens have been minted?`];
      const chosen = `${a.token_symbol} (mint ${a.token_mint}) has a total supply of ${n(a.total_supply)} tokens, read from the mint account at slot ${a.slot}. ${a.mint_authority ? `Its mint authority ${a.mint_authority} is still set, so the supply can grow.` : 'Its mint authority is revoked, so the supply is fixed.'}`;
      const modes = [['raw_units', `The total supply of ${a.token_symbol} is ${a.raw_supply} tokens.`]];
      if (a.circulating_supply && Math.abs(a.circulating_supply - a.total_supply) / a.total_supply > 0.01) modes.push(['circulating_as_total', `${a.token_symbol}'s total supply is ${n(a.circulating_supply, 0)} tokens.`]);
      if (t?.fdvUsd) modes.push(['fdv_as_supply', `${a.token_symbol}'s total supply is ${usd(t.fdvUsd)}.`]);
      modes.push(['round_cap', `${a.token_symbol} has a hard cap of ${n(10 ** Math.ceil(Math.log10(a.total_supply)), 0)} tokens, all of them minted.`]);
      modes.push(['wrong_decimals', `The total supply of ${a.token_symbol} is ${n(a.total_supply / 1000, 3)} tokens.`]);
      const [mode, rejected] = pick(modes, i * 7 + 3);
      return [row(pick(P, i), chosen, rejected, a.explorer, mode)];
    },
  },

  market: {
    async cases(max) { return (await tokens(seeds.tokens, max)).map((t) => ({ asset: pick([t.symbol, t.mint], t.symbol.length), _t: t })); },
    rows(a, q, i) {
      a = { ...a, asset: q._t?.symbol || a.asset };
      const P = [`Give the market cap and 24-hour trading volume for ${a.asset} (Solana mint ${a.token_mint}).`, `What is the market capitalisation of ${a.asset}, mint ${a.token_mint}, right now and how much did it trade in the last 24 hours?`, `For the Solana token ${a.token_mint}, report its market cap and 24h volume in US dollars.`, `A treasury plans to sell some ${a.asset} (${a.token_mint}). How big is the token by market cap and how much of it trades per day?`, `Market data request: ${a.asset}, mint ${a.token_mint}. Market cap in USD and the last day's volume, please.`];
      const organic = a.organic_volume_24h_usd != null && a.volume_24h_usd > 0 ? `, ${((a.organic_volume_24h_usd / a.volume_24h_usd) * 100).toFixed(0)}% of it organic` : '';
      const chosen = `${a.asset} has a market cap of about ${usd(a.market_cap_usd)} (circulating supply ${n(a.circulating_supply, 0)} at ${usd(a.price_usd)}) and traded ${usd(a.volume_24h_usd)} in the last 24 hours${organic}, as of ${when(a.as_of)}. Source: Jupiter's token index, checked against DexScreener.`;
      const modes = [];
      if (a.fdv_usd && a.fdv_usd / a.market_cap_usd > 1.05) modes.push(['fdv_as_market_cap', `${a.asset} has a market cap of ${usd(a.fdv_usd)} and a 24-hour volume of ${usd(a.volume_24h_usd)}.`]);
      if (a.volume_24h_usd) modes.push(['volume_as_market_cap', `${a.asset}'s market cap is ${usd(a.volume_24h_usd)}, with similar volume over the last day.`]);
      if (a.liquidity_usd) modes.push(['liquidity_as_market_cap', `${a.asset} is worth ${usd(a.liquidity_usd)} in total, which is its market cap.`]);
      modes.push(['thousand_x', `${a.asset} has a market cap of ${usd(a.market_cap_usd * 1000)} and trades ${usd((a.volume_24h_usd || 1) * 1000)} a day.`]);
      const [mode, rejected] = pick(modes, i * 7 + 3);
      return [row(pick(P, i), chosen, rejected, `https://dexscreener.com/solana/${a.token_mint}`, mode)];
    },
  },

  'token-liquidity': {
    async cases(max) {
      const t = await tokens(seeds.tokens, Math.ceil(max * 0.7));
      return [...t.map((x) => ({ protocol: pick([`${x.symbol} token`, x.mint, `$${x.symbol}`], x.symbol.length) })), ...seeds.protocols.map((p) => ({ protocol: p }))];
    },
    rows(a, q, i) {
      if (a.kind === 'protocol' || a.kind === 'chain') {
        const P = [`What is the total value locked in ${a.protocol_or_chain} right now?`, `How much value is locked in the ${a.protocol_or_chain} protocol, according to DefiLlama?`];
        const chosen = `DefiLlama puts the total value locked in ${a.protocol_or_chain} at ${usd(a.tvl_usd)} as of ${when(a.as_of)}.`;
        const modes = [['thousand_x', `${a.protocol_or_chain} has ${usd(a.tvl_usd * 1000)} locked.`], ['refusal', `Total value locked for ${a.protocol_or_chain} is not published, so it cannot be given.`], ['tenth', `About ${usd(a.tvl_usd / 10)} is locked in ${a.protocol_or_chain}.`]];
        const [mode, rejected] = pick(modes, i * 7 + 3);
        return [row(pick(P, i), chosen, rejected, `https://defillama.com/protocol/${a.protocol_or_chain}`, mode)];
      }
      const top = a.pools?.[0];
      const P = [`How deep is the own trading liquidity of ${a.token_symbol} (mint ${a.token_mint}) in Solana DEX pools? Give the pool liquidity in USD.`, `What is the total DEX liquidity of the Solana token ${a.token_mint} across its pools?`, `For the token ${a.token_mint} on Solana, how much liquidity do its DEX pools hold in total?`, `Before a large ${a.token_symbol} sale, estimate how much liquidity all of its Solana pools hold together, in dollars. Mint: ${a.token_mint}.`, `Sum the USD liquidity of every DEX pool that trades ${a.token_symbol} on Solana (mint ${a.token_mint}).`];
      const checked = (a.chain_checks || []).filter((c) => c.measured_usd != null);
      const chosen = `${a.token_symbol} has about ${usd(a.tvl_usd)} of trading liquidity across ${a.pools_counted} Solana DEX pools listed by DexScreener${top ? `; the deepest is ${top.pair} on ${top.venue} with ${usd(top.liquidity_usd)}` : ''}.${checked.length ? ` ${checked.length} of the deepest pools were re-read from their vaults on chain.` : ''} As of ${when(a.as_of)}.`;
      const modes = [];
      if (top && top.liquidity_usd < a.tvl_usd * 0.9) modes.push(['single_pool', `${a.token_symbol}'s DEX liquidity is ${usd(top.liquidity_usd)}.`]);
      modes.push(['thousand_x', `${a.token_symbol} has ${usd(a.tvl_usd * 1000)} of liquidity on Solana DEXes.`]);
      modes.push(['constant', `Verified total liquidity depth for ${a.token_symbol} is approximately $36,000,000 USD.`]);
      const [mode, rejected] = pick(modes, i * 7 + 3);
      return [row(pick(P, i), chosen, rejected, a.explorer, mode)];
    },
  },

  price: {
    // CRYPTO_PRICE_USD is a deterministic intent: the node scores it against truth sources, not against these rows.
    // Rows are built only when asked for by name, never by --all.
    deterministic: true,
    async cases() { return seeds.priceSymbols.map((s) => ({ symbol: s })); },
    rows(a, q, i) {
      const s = q.symbol;
      const P = [`What is the current price of ${s} in US dollars?`, `How much is one ${s} worth in USD right now?`, `Give the USD price of ${s} at this moment.`];
      const chosen = `${s} is trading at ${usd(a.price_usd)}${a.priced_through ? ` (read through ${a.priced_through} on Solana)` : ''} as of ${when(a.as_of)}: Jupiter ${usd(a.sources.jupiter_usd)}, DexScreener pools ${a.sources.dexscreener_usd ? usd(a.sources.dexscreener_usd) : 'n/a'}${a.spread_bps != null ? `, ${(a.spread_bps / 100).toFixed(2)}% apart` : ''}.`;
      const modes = [['stale_ten_percent', `${s} is at ${usd(a.price_usd * 0.9)}, its last close.`], ['thousand_x', `${s} costs ${usd(a.price_usd * 1000)}.`], ['inverse', `One dollar buys ${n(1 / a.price_usd, 6)} ${s}, so the price is ${n(1 / a.price_usd, 6)}.`]];
      if (/sol$/i.test(s) && s !== 'SOL') modes.unshift(['lst_as_sol', `${s} is a staked SOL token, so its price is the SOL price: ${usd(a.price_usd / 1.18)}.`]);
      const [mode, rejected] = pick(modes, i * 7 + 3);
      return [row(pick(P, i), chosen, rejected, a.explorer, mode)];
    },
  },

  gas: {
    async cases() { return ['ethereum', 'base', 'arbitrum', 'optimism', 'polygon', 'avalanche', 'bsc'].map((chain) => ({ chain })); },
    rows(a, q, i) {
      const name = EVM_NAMES[a.chain];
      const P = [`What is the current gas price on ${name} in gwei and what does a plain transfer cost in dollars?`, `Give the ${name} gas price right now in gwei and the dollar cost of a standard 21,000 gas transfer.`, `How much is gas on ${name} at the moment? Answer in gwei and in US dollars for a simple transfer.`];
      const chosen = `${name} gas is ${n(a.gas_price_gwei, 6)} gwei at block ${n(a.block_number, 0)}, so a plain 21,000 gas transfer costs about ${usd(a.transfer_fee_usd)} (${a.native_symbol} at ${usd(a.native_price_usd)}), as of ${when(a.as_of)}.`;
      const modes = [
        ['wei_as_gwei', `${name} gas is ${n(a.gas_price_gwei * 1e9, 0)} gwei, so a plain transfer costs about ${usd(a.transfer_fee_usd * 1e9)}.`],
        ['constant', `Gas on ${name} is 25 gwei, about $1.20 for a simple transfer.`],
        ['thousand_x', `${name} gas is ${n(a.gas_price_gwei * 1000, 4)} gwei, which makes a plain transfer cost ${usd(a.transfer_fee_usd * 1000)}.`],
        ['gwei_as_usd', `A plain transfer on ${name} costs ${n(a.gas_price_gwei, 6)} dollars.`],
      ];
      const [mode, rejected] = pick(modes, i * 7 + 3);
      return [row(pick(P, i), chosen, rejected, a.explorer, mode)];
    },
  },

  'onchain-metric': {
    async cases(max) {
      const who = [['0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045', 'vitalik.eth'], ['0x28C6c06298d514Db089934071355E5743bf21d60', 'a Binance hot wallet'], ['0xde0B295669a9FD93d5F28D9Ec85E40f4cb697BAe', 'the Ethereum Foundation wallet']];
      const blocks = ['15000000', '17000000', '18000000', '19000000', '20000000'];
      return who.flatMap(([address, label], k) => blocks.map((block, j) => ({ address, chain: 'ethereum', block, metric: (j + k) % 3 === 0 ? 'tx_count' : 'balance', _label: label }))).slice(0, max);
    },
    async rows(a, q, i) {
      const P = [`What was the native balance of ${a.address} (${q._label}) on Ethereum at block ${n(a.block, 0)}, in gwei?`, `Read the ETH balance of ${a.address} at Ethereum block ${n(a.block, 0)}. Answer in gwei.`, `How many transactions had ${a.address} sent by Ethereum block ${n(a.block, 0)} and what did it hold in gwei?`];
      const chosen = `At Ethereum block ${n(a.block, 0)} the address ${a.address} held ${n(a.balance_gwei, 4)} gwei (${n(a.balance_native, 6)} ETH) and had sent ${n(a.tx_count, 0)} transactions.`;
      const modes = [
        ['eth_as_gwei', `At Ethereum block ${n(a.block, 0)} the address ${a.address} held ${n(a.balance_native, 4)} gwei and had sent ${n(a.tx_count, 0)} transactions.`],
        ['wei_as_gwei', `At Ethereum block ${n(a.block, 0)} the address ${a.address} held ${n(a.balance_gwei * 1e9, 0)} gwei.`],
        ['nonce_as_balance', `At Ethereum block ${n(a.block, 0)} the address ${a.address} held ${n(a.tx_count, 0)} gwei.`],
      ];
      // The most common real mistake: answering with today's balance instead of the balance at the block asked about.
      const now = await MODULES['onchain-metric'].answer({ address: a.address, chain: 'ethereum', block: 'latest' }).catch(() => null);
      if (now && Math.abs(now.balance_gwei - a.balance_gwei) > Math.max(1, a.balance_gwei * 0.01)) modes.unshift(['latest_not_block', `At Ethereum block ${n(a.block, 0)} the address ${a.address} held ${n(now.balance_gwei, 4)} gwei (${n(now.balance_native, 6)} ETH).`]);
      const [mode, rejected] = pick(modes, i * 7 + 3);
      return [row(pick(P, i), chosen, rejected, a.explorer, mode)];
    },
  },

  validator: {
    async cases(max) { return ['400000', '1200000', '1800000', '1000000', '250000', '100000', '900000', '1500000', '2000000', '300000', '700000', '1100000'].map((v) => ({ validator_index: v })).slice(0, max); },
    rows(a, q, i) {
      const P = [`What is the effective balance, in gwei, of Ethereum validator ${a.validator_index}?`, `Read validator ${a.validator_index} on the Ethereum beacon chain. What is its effective balance in gwei and what is its status?`, `Give the effective balance of beacon chain validator index ${a.validator_index} in gwei.`];
      const chosen = `Validator ${a.validator_index} is ${a.status.replaceAll('_', ' ')} with an effective balance of ${n(a.effective_balance, 0)} gwei (${a.effective_balance / 1e9} ETH), as of ${when(a.as_of)}.`;
      const modes = [
        ['eth_as_gwei', `Validator ${a.validator_index} is ${a.status.replaceAll('_', ' ')} with an effective balance of ${a.effective_balance / 1e9 || 32} gwei.`],
        ['wei_as_gwei', `Validator ${a.validator_index} is ${a.status.replaceAll('_', ' ')} with an effective balance of ${n(a.effective_balance * 1e9, 0)} gwei.`],
        ['not_found', `Validator ${a.validator_index} does not exist on the beacon chain, so it has no effective balance (0 gwei).`],
      ];
      if (a.balance_gwei !== a.effective_balance) modes.unshift(['balance_as_effective', `Validator ${a.validator_index} is ${a.status.replaceAll('_', ' ')} with an effective balance of ${n(a.balance_gwei, 0)} gwei (${a.balance_gwei / 1e9} ETH).`]);
      if (a.effective_balance === 0) modes.unshift(['default_32', `Validator ${a.validator_index} is active ongoing with an effective balance of 32,000,000,000 gwei (32 ETH).`]);
      const [mode, rejected] = pick(modes, i * 7 + 3);
      return [row(pick(P, i), chosen, rejected, a.explorer, mode)];
    },
  },

  liquidity: {
    async cases() { return seeds.pools.map((p) => ({ pool: p.pool, _name: p.name })); },
    async rows(a, q, i) {
      const meta = await jup.metadata([a.token_a.mint, a.token_b.mint]).catch(() => new Map());
      const sa = meta.get(a.token_a.mint)?.symbol || a.token_a.mint.slice(0, 4);
      const sb = meta.get(a.token_b.mint)?.symbol || a.token_b.mint.slice(0, 4);
      const P = [`What is the total liquidity, in US dollars, of the Solana pool ${a.pool} (${q._name})?`, `How much liquidity sits in the ${a.venue} pool ${a.pool} on Solana right now? Give both sides.`, `Verify the depth of the ${sa}/${sb} pool ${a.pool} on solana in USD.`];
      const chosen = `The ${a.venue} pool ${a.pool} holds about ${usd(a.liquidity_usd)}: ${n(a.token_a.amount, 2)} ${sa} (${usd(a.token_a.usd)}) and ${n(a.token_b.amount, 2)} ${sb} (${usd(a.token_b.usd)}), read from its two vaults at slot ${a.slot}.`;
      const modes = [['constant', `Verified total liquidity depth for the ${sa}/${sb} pool on Solana is approximately $36,000,000 USD, with sub-0.05% slippage on standard trades.`], ['one_side', `The pool holds ${usd(a.token_a.usd)} of liquidity.`], ['double_counted', `Total liquidity is ${usd(a.liquidity_usd * 2)}, counting both sides of every position.`]];
      const [mode, rejected] = pick(modes, i * 7 + 3);
      return [row(pick(P, i), chosen, rejected, `https://solscan.io/account/${a.pool}`, mode)];
    },
  },
};

async function build(intent, max) {
  const cap = byIntent[intent]?.name;
  if (!cap || !makers[cap]) throw new Error(`no builder for ${intent}`);
  const inputs = (await makers[cap].cases(max)).slice(0, Math.ceil(max * 1.6));
  const rows = [];
  const misses = [];
  let i = 0;
  for (const q of inputs) {
    if (rows.length >= max) break;
    const clean = Object.fromEntries(Object.entries(q).filter(([k]) => !k.startsWith('_')));
    let a = null;
    for (let attempt = 0; attempt < 3 && !a; attempt++) {
      try { a = await ask(cap, clean); }
      catch (e) {
        // Public endpoints rate-limit a burst of reads. Wait and try again; anything else is a real miss.
        if (attempt < 2 && /429|rate|busy|timed out|allowance/i.test(String(e.message))) { await sleep(4000 * (attempt + 1)); continue; }
        misses.push({ input: clean, code: e.code || 'error', message: String(e.message).slice(0, 160) });
        break;
      }
    }
    if (a) {
      try { rows.push(...(await makers[cap].rows(a, q, i++))); }
      catch (e) { misses.push({ input: clean, code: 'row_error', message: String(e.message).slice(0, 160) }); }
    }
    await sleep(1100);
  }
  if (process.argv.includes('--verbose')) for (const m of misses) console.log('  miss', JSON.stringify(m));
  const { kept, dropped } = curate(rows.map(({ _mode, ...r }) => ({ ...r, intent_id: intent })), intent);
  if (process.argv.includes('--verbose')) for (const d of dropped) console.log('  dropped', d.reasons.join(', '), '|', d.row.prompt.slice(0, 90));
  const modes = {};
  rows.forEach((r) => { if (kept.some((k) => k.prompt === r.prompt)) modes[r._mode] = (modes[r._mode] || 0) + 1; });
  mkdirSync(new URL('../private/evalpool/', import.meta.url), { recursive: true });
  mkdirSync(new URL('./summaries/', import.meta.url), { recursive: true });
  writeFileSync(new URL(`../private/evalpool/${intent}.jsonl`, import.meta.url), kept.map((r) => JSON.stringify(r)).join('\n') + '\n');
  const summary = { at: new Date().toISOString(), intent, capability: cap, rows: kept.length, label_kind: 'preference_pair', provenance: 'chain_measurement with an https source_url (attested)', rejected_kinds: modes, dropped_by_local_checks: dropped.length, inputs_that_failed: misses.length, failure_codes: misses.reduce((m, x) => ({ ...m, [x.code]: (m[x.code] || 0) + 1 }), {}) };
  writeFileSync(new URL(`./summaries/${intent}.json`, import.meta.url), JSON.stringify(summary, null, 1) + '\n');
  return summary;
}

export { makers, build };

if (import.meta.url === `file://${process.argv[1]}`) {
  const args = process.argv.slice(2);
  const max = Number(args[args.indexOf('--max') + 1]) || 40;
  const targets = args.includes('--all') ? Object.keys(byIntent).filter((i) => !makers[byIntent[i].name]?.deterministic) : [args[args.indexOf('--intent') + 1]].map((x) => byName[x]?.intent || x);
  if (!targets[0] || targets[0] === 'undefined') { console.error('usage: build.mjs --intent <INTENT or capability> [--max 40] | --all'); process.exit(2); }
  for (const intent of targets) {
    const s = await build(intent, max);
    console.log(`${intent}: ${s.rows} rows kept, ${s.dropped_by_local_checks} dropped by local checks, ${s.inputs_that_failed} inputs failed ${JSON.stringify(s.failure_codes)} | kinds ${JSON.stringify(s.rejected_kinds)}`);
  }
}
