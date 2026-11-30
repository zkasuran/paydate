<div align="center">

<img src="docs/img/cover.jpg" alt="Paydate: pay the team, keep the treasury" width="820">

# Paydate

**Pay your team without dumping the treasury.**

Paydate tells a Solana DAO the day to start selling tokens for next payday, how much to sell each day and what it will cost.
Each day's sale is drafted for a Squads multisig to approve. It never signs and it never sends.

[![Live app](https://img.shields.io/badge/live-paydate.vercel.app-5b3cf0?style=for-the-badge)](https://paydate.vercel.app)
[![Tests](https://img.shields.io/badge/tests-54%20passing-2ea44f?style=for-the-badge)](#run-it)
[![Telegraph Season II](https://img.shields.io/badge/Telegraph-Season%20II%20%C2%B7%203%20tracks-1f2430?style=for-the-badge)](#one-build-three-tracks)
[![License](https://img.shields.io/badge/license-Apache--2.0-blue?style=for-the-badge)](LICENSE)

[Watch the 2-minute demo](https://x.com/zkasuran/status/2126202212326207981) &nbsp;·&nbsp; [Try it](https://paydate.vercel.app) &nbsp;·&nbsp; [How it works](#how-it-works) &nbsp;·&nbsp; [Three tracks](#one-build-three-tracks) &nbsp;·&nbsp; [Seven miners](#seven-solana-miners) &nbsp;·&nbsp; [Evaluators](#evaluators) &nbsp;·&nbsp; [Run it](#run-it) &nbsp;·&nbsp; [API](#api)

</div>

---

## The problem

A DAO pays contributors in USDC but holds its own tokens. Payday arrives. The treasury sells. One large sale the day before moves the price against you. The same dollars sold over a week cost a fraction of that, because pool depth refills between days.

Nobody schedules this. Treasurers either sell everything at once or guess.

## What Paydate does

1. **Reads the treasury.** Balances come from Solana. Each token is priced and quoted through Jupiter at several sizes, so Paydate has a measured cost curve for it.
2. **Checks how deep the pools really are.** Depth is measured from chain (nine pool layouts, plus pools that own their vaults such as BisonFi) and bought from Telegraph miners. Every bought answer is scored against the measurement. Disagreeing answers are dropped.
3. **Plans the payroll.** It finds the cheapest schedule: how many days, which token each day, how much. A sale never exceeds 10% of the pools it goes through.
4. **Drafts each day's sale.** One click builds the unsigned swap. You paste it into Squads and your members approve it as usual.
5. **Tells you when scheduling is pointless.** For deep tokens the saving is small. Paydate says "skip it".
6. **Checks the market around each sale.** Market cap, 24-hour and organic volume, the treasury's share of supply and a second price from DexScreener sit beside the plan. An optional cap keeps each day under 5%, 10% or 25% of organic volume.
7. **Confirms each sale on chain.** Paste the signature of the transaction your multisig executed. Paydate reads it, checks that it succeeded, that the vault's token went down and its USDC went up, and records the USDC received.

<table>
<tr>
<td width="50%"><img src="docs/img/plan.png" alt="The plan page: start date, expected cost, the cost of one-day selling and the depth check per token"></td>
<td width="50%"><img src="docs/img/today.png" alt="The Today page: what is due this morning, with a progress bar and a draft for each sale"></td>
</tr>
<tr>
<td align="center"><sub><b>Plan.</b> Start date, expected cost against selling in one day and a depth check per token.</sub></td>
<td align="center"><sub><b>Today.</b> What is due this morning, with a draft for Squads on every sale.</sub></td>
</tr>
</table>

> The pages open on a **sample treasury** with made-up balances so they are never empty. Prices, sale quotes and pool depth are live. The page says so.

## How it works

```mermaid
flowchart LR
    U([Treasurer]) -->|vault address and payroll| W[Paydate web app]
    W --> T["/api/treasury"]
    T --> S[(Solana RPC<br/>balances and pool vaults)]
    T --> J[(Jupiter<br/>prices and quote ladders)]
    T --> D{{Depth for each pool}}
    D -->|measured from chain| M[Measured liquidity]
    D -->|signed escrow payment| X[[Telegraph miners<br/>880401 and 7420317]]
    T --> K{{Market check<br/>supply, volume, price}}
    W -->|signature of an executed sale| V["/api/miner/tx"]
    V -->|vault sold, USDC received| U
    X --> G[Score every answer<br/>against the measurement]
    M --> G
    G -->|trust the lower figure| P[Planner]
    P --> Q[Schedule: day by day]
    Q -->|"/api/draft"| H[Unsigned swap for Squads]
    H --> U
```

**The planner** (`web/js/planner.js`) is a pure function shared by the browser and the tests. Selling `s` dollars of an asset in one day costs `s · c(k·s)`, where `c` is the measured cost curve and `k` is a bad-market multiplier. Depth refills between days, so every day has the same curve. Holding a volatile token one more day carries a risk price. The cheapest plan equalises marginal cost across every token and day slot. The planner finds the shared marginal cost by bisection.

**The trust rule** (`lib/depth.js`): an answer that disagrees with the chain is dropped. The plan then trusts the lower of the bought and the measured figure.

**The payment rail** (`lib/telegraph.js`): Paydate pays Telegraph miners from an escrow on Ethereum Sepolia. Each call carries a signed authorization for at most 0.05 test USDC. The client refuses to sign above that and stops at its budget.

## One build, three tracks

All three Telegraph Hackathon Season II tracks, around the seven Solana intents a payroll plan depends on.

| Track | What is here | Status |
|---|---|---|
| **Apps and Agents** | The planner, drafts and Today page in `web/`. It buys pool depth from Telegraph miners and uses it to cap each day's sale (`lib/depth.js`, `lib/telegraph.js`). Any other intent can be bought and scored the same way (`lib/intel.js`, `PAYDATE_BUY=liquidity,price`) | Working. 15 scored depth purchases on Ethereum Sepolia, receipts in `evidence/`. No purchases yet for the other six intents: run `agent/benchmark.mjs --intent <name>` |
| **Miners** | Seven Solana miners behind one Vercel function (`lib/miners/`, `api/miner/[capability].js`). Depth keeps its registered path `/api/miner/liquidity` | Depth **registered and active**: registration 6207, slug `paydate-solana-pool-depth` (`evidence/chain-updateMiner.json`). The six new intents are built, tested and described in `web/miner/paydate-solana-treasury.yaml`, **not registered yet**: one `updateMiner` on 6207 adds them ([below](#registering-the-new-intents)) |
| **Evaluators** | A scoring profile per intent (`web/js/score.js`), a builder that turns live Solana readings into evaluation pairs (`evaluator/build.mjs`) and a signed uploader (`evaluator/upload.mjs`) | Depth pairs **uploaded**: 17 accepted, 0 rejected (`evidence/evalpool-upload.json`). A trial build on 2026-11-30 produced 103 pairs for six intents, all passing the pool's row checks locally (`evaluator/summaries/`), **not uploaded yet**. No trained adapter: training needs a GPU and a bond |

<table>
<tr>
<td width="50%"><img src="docs/img/miner.png" alt="The miner page: a live call that returns the liquidity of an Orca pool read from its vaults"></td>
<td width="50%"><img src="docs/img/evaluator.png" alt="The evaluator page: an answer scored against the measured pool"></td>
</tr>
<tr>
<td align="center"><sub><b>Miner.</b> A live call. It reads the two pool vaults from Solana and prices them. It also covers Manifest pools.</sub></td>
<td align="center"><sub><b>Evaluator.</b> The rule scores an answer against the measured pool. The router's $36M scores zero.</sub></td>
</tr>
</table>

The evaluation rows are not published here. Half of every Telegraph evaluation pool is a hidden test set, so rows that went into the pool stay out of public view. The repository carries the scoring rule, a summary of the data (`evaluator/pairs.summary.json`) and the upload receipt.

## What the purchases showed

Five Solana pools, bought from three miners on 2026-11-26 and scored against the pool read straight from chain.

| Source | Pools matched within 0.2% of the chain reading |
|---|---|
| Router default (miner 501) | **0 of 5.** It returned $36,000,000 for every pool, which is 2× to 169× the chain reading |
| Miner 880401 (Upswing SolSignal) | **5 of 5** |
| Miner 7420317 (Steady Solana Pool Liquidity) | **5 of 5** |

The chain reading itself matched DexScreener within 0.2% on all five pools. So Paydate buys from a vetted panel, scores every answer and trusts the lower figure.

<p align="center"><img src="docs/img/evidence.png" alt="The evidence page: 15 paid answers, 0 of 5 for the router default and 5 of 5 for each vetted miner" width="760"></p>

This is five pools on one day. It is not a benchmark.

Since then the depth reader also covers Raydium AMM v4 and CPMM, PumpSwap, Meteora DAMM v2 and Orca's legacy pools, each layout checked against a live pool, and any pool that owns its vaults. That last rule reads BisonFi, which carried 52% of a 5,000 SOL to USDC Jupiter quote on 2026-11-30. On the sample treasury it gives the JUP and SOL routes a measured depth cap where there was none. Scorch and Sanctum keep their funds outside the pool, so they still have no depth figure, and the plan says so instead of guessing.

## Seven Solana miners

Each one answers one canonical Telegraph intent with the intent's own request parameters, so the node maps requests in code instead of with its request builder. Every answer carries the slot or time it was read, a `source`, a `confidence` and a one-sentence `summary`. Anything outside Solana gets a 4xx with the reason, never a number.

| Endpoint | Intent | Read from | What Paydate uses it for |
|---|---|---|---|
| `/api/miner/liquidity` | `LIQUIDITY_DEPTH_VERIFY_GENERAL` | The pool's two vaults, priced by Jupiter | Caps each day's sale at 10% of the pools it goes through |
| `/api/miner/balance` | `WALLET_BALANCE_CHECK_GENERAL` | `getTokenAccountsByOwner`: every account of the mint, Token and Token-2022 | Checks the vault holds what a day's sale needs |
| `/api/miner/tx` | `ONCHAIN_TX_LOOKUP_GENERAL` | `getTransaction` (version 1 transactions included) and `getSignatureStatuses` | Confirms an executed sale and the USDC it brought in |
| `/api/miner/supply` | `TOKEN_TOTAL_SUPPLY_VERIFY_GENERAL` | The mint account, with its mint and freeze authorities | The treasury's share of supply, and whether supply can grow |
| `/api/miner/market` | `FINANCIAL_DATA_GENERAL` | Jupiter's token index, checked against DexScreener | Sizes a day's sale against organic volume |
| `/api/miner/token-liquidity` | `TVL_LOOKUP_GENERAL` | DexScreener's pools for the token, deepest ones re-read from chain. Protocols through DefiLlama | How much of a token the market can absorb beyond one route |
| `/api/miner/price` | `CRYPTO_PRICE_USD` | Jupiter, checked against DexScreener pools. Refused above a 5% gap | The price every plan and draft is built on |

Choices worth knowing:

- A symbol resolves to Jupiter's **verified** token with that exact symbol, so a scam copy with a deeper pool never wins. Supply and market questions about coins native to other chains (BTC, ETH) are refused: their Solana tokens are bridged copies. Prices for BTC and XRP go through the verified bridged token, and the answer names it.
- Solana RPC calls fail over from `SOLANA_RPC_URL` (or the public endpoint) to `SOLANA_RPC_FALLBACK` (a second public node by default) when a node is down or out of allowance, because a miner that answers 5xx in two epochs in a row is disqualified for that intent.
- An address that owns thousands of token accounts of one mint (a program authority) gets a 422 instead of a 12 MB read.

### Registering the new intents

The six new intents go on the **live** miner rather than a new one. The node runs miner validation on every new registration, and its questions for these intents come from evaluation pools that are mostly about EVM chains. A Solana-only miner registered fresh is likely to fail it, as Tacitum's Solana depth miner did on 2026-11-28 (3 of 5 questions unanswered). An `updateMiner` from the same wallet that keeps the slug goes live at once, and validation only records its result.

```bash
npm run miner:render                                          # renders web/miner/paydate-solana-treasury.yaml for paydate.vercel.app
node miner/check-yaml.mjs https://paydate.vercel.app --live   # checks the mapping against the node's live intent schemas
# deploy, so the hosted file matches the local one, then:
node scripts/chain-register.mjs --yaml paydate-solana-treasury.yaml --update 6207          # dry run: bond quote and simulation
node scripts/chain-register.mjs --yaml paydate-solana-treasury.yaml --update 6207 --send   # from the miner wallet
```

The registered file `web/miner/paydate-solana-pool-depth.yaml` is never edited: the node re-reads it and compares its SHA-256 with the hash on chain, and a test fails if it changes. The new descriptor lives at a new address. The bond for six more intents is about 0.42 test USDC on top of what the wallet's bond already covers (read from the Diamond on 2026-11-30).

## Evaluators

**One rule per intent** (`web/js/score.js`). The network's relative-tolerance rule, `score = 10000 × (1 − error ÷ (2 × tolerance))`, in integer arithmetic scaled to the size of the truth, so a $0.000002 token is scored as precisely as a $20M pool. Balances and supplies get 0.1% because the chain records them exactly. Market caps get 5% because indexes disagree on circulating supply. Depth and token liquidity get 20%, and the app acts on the lower figure. Prices get the node's own 1%. A transaction lookup must match the status, and the slot earns full marks. The Evaluator page scores any answer for any of the seven intents against a live chain reading.

**Evaluation material** (`evaluator/build.mjs`). For each judgment intent it measures real Solana cases with the same miner code (wallets that just paid for swaps on busy programs, pools and their vault accounts, largest holders where the RPC serves them, recent and failed transactions, never-sent signatures, 30 token mints, 10 pools across venues, 12 protocols) and writes preference pairs: the question, the answer read from chain with its slot and an explorer link, and a realistic wrong answer. The wrong answers are mistakes miners make: raw units instead of whole tokens, an FDV passed off as a market cap, a failed transaction reported as confirmed, a block time used as a slot, a constant $36M, an EVM-only refusal of a valid Solana input. It applies the pool's row checks locally (lengths, identical answers, numbers in the answer, near-duplicate prompts) before anything is uploaded. `CRYPTO_PRICE_USD` gets no rows: it is a deterministic intent, scored against truth sources.

```bash
npm run evals:build                                                                                # private/evalpool/<INTENT>.jsonl, git-ignored
node --env-file=.env.evaluator evaluator/upload.mjs --intent WALLET_BALANCE_CHECK_GENERAL          # dry run
node --env-file=.env.evaluator evaluator/upload.mjs --intent WALLET_BALANCE_CHECK_GENERAL --send   # EIP-191 signed upload
node --env-file=.env.evaluator evaluator/upload.mjs --intent WALLET_BALANCE_CHECK_GENERAL --status # row states
```

The rows stay private: half of every pool is a hidden test set. Only counts and the mix of wrong-answer kinds are written to `evaluator/summaries/`.

## Run it

```bash
git clone https://github.com/zkasuran/paydate && cd paydate
npm install
npm test          # 54 tests: planner, pool layouts, the seven miners, scoring profiles, evaluation rows, signing, descriptors
npm run dev       # http://127.0.0.1:8793
npm run verify    # tests, the site check (strict CSP, no inline code, every page script parses) and the descriptor checks
```

Set `SOLANA_RPC_URL` for steady use. The public endpoint rate-limits.

Paid purchases need a funded **test** wallet. The key comes from the environment only:

```bash
echo "EVM_PRIVATE_KEY=0x..." > .env.buyer                       # a throwaway Sepolia key, never a real one
node --env-file=.env.buyer scripts/fund-escrow.mjs 0.5 --send   # approve and deposit test USDC into the Telegraph escrow
node --env-file=.env.buyer agent/benchmark.mjs --max 5          # buy depth for five pools and score every answer
node --env-file=.env.buyer agent/benchmark.mjs --miner 880401   # buy from one miner directly
node --env-file=.env.buyer agent/benchmark.mjs --intent tx --max 4   # buy any other intent (cases in agent/cases/) and score it
node miner/check-yaml.mjs <base_url>                            # local registration checks for the miner descriptor
```

`scripts/provision-buyer.mjs` creates a fresh buyer wallet and loads it. It sends gas from a funder wallet (the key file named by `FUNDER_ENV_FILE`, default `.env.funder`), mints test USDC, deposits it into the escrow, writes the new key to `.env.buyer` (mode 600, git-ignored) and prints addresses and transaction hashes only.

Deploying to Vercel? Set `EVM_PRIVATE_KEY` as a sensitive variable and the app buys depth. Leave it unset and the app reads depth from chain only. `PAYDATE_BUY=liquidity,price` also buys a second price for each asset, and `PAYDATE_PANEL_<INTENT>` sets which miners are asked (default: the router's pick).

## API

All endpoints are `GET` and return JSON.

| Endpoint | What it returns |
|---|---|
| `/api/treasury?vault=<address>&need=<usd>` | Balances, cost curves, the pools each sale goes through and their depth. `network=0` skips paid answers. About 10 requests a minute per client |
| `/api/draft?vault=<address>&mint=<mint>&amount=<raw>` | The unsigned swap as a base58 message for Squads. About 20 a minute per client |
| `/api/miner/liquidity?pool=<address or pair>&chain=solana` | The miner answer: liquidity in USD, both sides, venue, slot, confidence. HTTP 422 when it cannot read the pool |
| `/api/miner/balance?address=&chain=solana&token=` | SOL or one SPL token held by an address, in whole units |
| `/api/miner/tx?tx_hash=&chain=solana` | Status, slot, fee payer, SOL moved, token and SOL balance changes |
| `/api/miner/supply?token=` | Total supply from the mint, mint and freeze authorities |
| `/api/miner/market?asset=` | Market cap, 24-hour and organic volume, FDV, liquidity, holders |
| `/api/miner/token-liquidity?protocol=` | A token's DEX liquidity, a pool's reserves or a protocol's TVL |
| `/api/miner/price?symbol=` | USD price from Jupiter checked against DexScreener. HTTP 409 when they differ by more than 5% |
| `/api/example` | The landing-page example: one-day against five-day cost for three tokens |
| `/api/health` | Service status and whether paid purchases are on |

Supported venues for the depth miner: Orca Whirlpool and legacy pools, Raydium AMM v4, CPMM and CLMM, Meteora DLMM and DAMM v2, PumpSwap, Manifest, and pools that own their vaults (BisonFi). Every pool is cross-checked against its vault mints.

## Project layout

```
api/        Vercel functions: treasury, draft, example, health, miner/liquidity, miner/[capability] (the six new miners)
lib/        pool decoders, Solana, Jupiter, DexScreener and DefiLlama clients, depth, intel (buy and score any intent),
            treasury loader, Telegraph escrow client
  miners/   one module per intent, and the HTTP front that maps failures to status codes
web/        the app: landing, plan, today, evidence, miner, evaluator, docs, method (no framework, strict CSP)
  js/       planner.js, model.js, score.js (a profile per intent), catalog.js (the seven miners), confirm.js, page scripts
  miner/    descriptor templates with __BASE_URL__, and the rendered files registrations point at
agent/      benchmark.mjs: buy any intent for a list of cases and score every answer (cases/ per capability)
evaluator/  build.mjs (evaluation pairs from live readings), quality.js (the pool's row checks), upload.mjs (signed upload)
miner/      render-yaml.mjs, check-yaml.mjs, descriptors.mjs and the intent schema snapshot they check against
scripts/    funding, registration, evidence build, dev server, browser driver, site checks
evidence/   receipts: purchases, escrow deposit, miner registration, evaluation upload
test/       planner, core, miners and evaluators tests
```

## Safety and honesty

- **It never signs.** Paydate builds an unsigned message. Your members sign in Squads.
- **Keys.** The buyer key lives in the environment only. It is never logged, returned or written to disk by the app. The deployed key belongs to a dedicated wallet that holds test funds: 1 test USDC in the escrow is the hard spend cap. Each answer costs 0.01 and each server instance stops at 0.5.
- **Testnet.** Telegraph payments are test USDC on Ethereum Sepolia. There are no paying customers.
- **Sample data.** The sample treasury's balances are made up. Prices, quotes and depth are live.
- **Limits.** Vault shares, lending and LP positions are not planned. Selling goes through Jupiter. Savings depend on the token: for deep ones such as JitoSOL the plan says to skip the schedule. Plans use market depth at one moment and are not financial advice.
- **A payment rail that changed.** The first rail in the Telegraph docs (x402 `exact` on Ethereum Sepolia) no longer works on the live node. This build uses the escrow rail the node offers.
- **What is and is not live.** The six new miners answer on any deployment of this code, but the network routes to them only after the `updateMiner` above. Their evaluation material is built locally and not uploaded. Nothing has been bought from the network for them yet.
- **Manifest depth.** Manifest is an order book. Its vaults can also hold traders' idle balances, so its figure can be higher than the resting depth. The plan still trusts the lower of the bought and the measured figure.
- **Indexes.** Market cap, volume and token liquidity come from Jupiter's and DexScreener's indexes, not from chain. DexScreener lists at most 30 pools per token, so a token's liquidity total is a floor.

## Licence

Apache-2.0. See [LICENSE](LICENSE).

Built for the Telegraph Hackathon Season II.
