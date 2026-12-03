<div align="center">

<img src="docs/img/cover.jpg" alt="Paydate: pay the team, keep the treasury" width="820">

# Paydate

**Pay your team without dumping the treasury.**

Paydate runs a Solana DAO's payroll from its treasury. It keeps the team and what each person is paid, tells you the day to start selling tokens for next payday, how much to sell each day and what it will cost, then pays everyone in USDC.
Every sale and every payout is drafted for a Squads multisig to approve. It never signs and it never sends.

[![Live app](https://img.shields.io/badge/live-paydate.vercel.app-5b3cf0?style=for-the-badge)](https://paydate.vercel.app)
[![Tests](https://img.shields.io/badge/tests-131%20passing-2ea44f?style=for-the-badge)](#run-it)
[![Telegraph Season II](https://img.shields.io/badge/Telegraph-Season%20II%20%C2%B7%203%20tracks-1f2430?style=for-the-badge)](#one-build-three-tracks)
[![License](https://img.shields.io/badge/license-Apache--2.0-blue?style=for-the-badge)](LICENSE)

[Watch the 2-minute demo](https://x.com/zkasuran/status/2126202212326207981) &nbsp;·&nbsp; [Try it](https://paydate.vercel.app) &nbsp;·&nbsp; [The payroll loop](#the-payroll-loop) &nbsp;·&nbsp; [Payouts](#payouts) &nbsp;·&nbsp; [Daily agent](#the-daily-agent) &nbsp;·&nbsp; [Three tracks](#one-build-three-tracks) &nbsp;·&nbsp; [Seven miners](#seven-solana-miners) &nbsp;·&nbsp; [Evaluators](#evaluators) &nbsp;·&nbsp; [Run it](#run-it) &nbsp;·&nbsp; [API](#api)

</div>

---

## The problem

A DAO pays contributors in USDC but holds its own tokens. Payday arrives. The treasury sells. One large sale the day before moves the price against you. The same dollars sold over a week cost a fraction of that, because pool depth refills between days.

Nobody schedules this. Treasurers either sell everything at once or guess. Then the payout is typed into the multisig by hand, one wallet at a time.

## The payroll loop

```mermaid
flowchart LR
    T["Team<br/>wallets, pay, schedule"] --> P["Plan<br/>days, tokens, cost"]
    TR["Treasury<br/>runway and risks"] -.-> P
    P --> S["Today: sell<br/>a swap draft per sale"]
    S --> C["Confirm on chain<br/>USDC received"]
    C --> Y["Payday: pay<br/>USDC transfer drafts"]
    Y --> R["Report<br/>cost, slippage, who was paid"]
    A(["Daily agent"]) -.->|re-quotes due sales| S
    A -.->|drafts on payday| Y
```

1. **Team.** Contributors, their wallets and USDC per payday and the pay schedule: monthly on a day or every 1, 2 or 4 weeks. Add people one at a time or paste a CSV. A bad address or a wallet listed twice is reported by line.
2. **Treasury.** What the vault holds and how many days each token takes to sell inside your cost limit, graded A (a day, even when depth is 3× thinner) to E (more than three months or never). The risks before next payday: one token dominating, thin organic volume, two price sources that disagree, sales that go through venues nobody can read the depth of. And the **payroll runway**: how many paydays the treasury funds if it sells with Paydate each time, with prices flat or falling 30% or 60% a year, a reserve kept back and thinner depth.
3. **Plan.** Each token is quoted through Jupiter at several sizes, so Paydate has a measured cost curve for it. Pool depth is measured from chain (nine pool layouts, plus pools that own their vaults such as BisonFi) and bought from Telegraph miners and every bought answer is scored against the measurement. The planner finds the cheapest schedule: how many days, which token each day, how much. A sale never exceeds 10% of the pools it goes through. For deep tokens the saving is small and Paydate says "skip it". Market cap, organic volume, the treasury's share of supply and a second price from DexScreener sit beside the plan and an optional cap keeps each day under 5%, 10% or 25% of organic volume.
4. **Today: sell.** One click builds each due sale as an unsigned swap for Squads. Paste the signature of the executed transaction and Paydate reads it, checks that it succeeded, that the vault's token went down and its USDC went up and records the USDC received. When sales run late, re-plan the rest from the vault as it is now.
5. **Today: pay.** From three days before payday, the team's payout is drafted as USDC transfers from the vault, checked and simulated against mainnet ([how](#payouts)). Confirm each draft from its signature and Paydate marks who was paid.
6. **Report.** USDC raised, the expected cost against selling in one day, slippage of each confirmed sale against its draft's quote and who was paid. Sales and payouts download as CSV and the page prints.
7. **Share it with co-signers.** A link carries the whole plan after the `#`, so no server sees it. A governance memo in Markdown, the sale days as a calendar file, the schedule as CSV.
8. **The daily agent.** Each morning it re-quotes the sales due, decides go, shrink or hold, drafts them and, on payday, drafts the payout ([below](#the-daily-agent)).

<table>
<tr>
<td width="50%"><img src="docs/img/plan.png" alt="The plan page: start date, expected cost, the cost of one-day selling and the depth check per token"></td>
<td width="50%"><img src="docs/img/today.png" alt="The Today page: what is due this morning, with a progress bar and a draft for each sale"></td>
</tr>
<tr>
<td align="center"><sub><b>Plan.</b> Start date, expected cost against selling in one day and a depth check per token.</sub></td>
<td align="center"><sub><b>Today.</b> What is due this morning, with a draft for Squads on every sale.</sub></td>
</tr>
<tr>
<td width="50%"><img src="docs/img/treasury.png" alt="The Treasury page: value, stablecoins, payroll runway, holdings graded by days to sell and the risks before next payday"></td>
<td width="50%"><img src="docs/img/payout.png" alt="The payout: seven contributors, the checks on their wallets and the first of two USDC transfer drafts for Squads"></td>
</tr>
<tr>
<td align="center"><sub><b>Treasury.</b> Days to sell each token, a grade and what to watch before payday.</sub></td>
<td align="center"><sub><b>Payout.</b> The team's USDC in drafts of up to six people, each ready to import into Squads.</sub></td>
</tr>
</table>

> The pages open on a **sample treasury** with made-up balances and a **sample team** with random wallets nobody holds, so they are never empty. Prices, sale quotes and pool depth are live. The pages say so. Add your first contributor or save your vault and the samples go away.

Team, plans and payouts are kept in your browser. There is no account and nothing is stored on a server. A backup file moves everything to another browser and the daily agent reads the same file.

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

**The runway** (`web/js/runway.js`) runs the same planner once per payday: USDC on hand pays first, the rest is sold over the week before (or the days between paydays when they are closer), holdings shrink by what was sold plus its cost and non-stable prices drift down at the chosen yearly rate. It stops when the holdings run out or when the market cannot absorb a payday inside the cost limit and says which.

<p align="center"><img src="docs/img/runway.png" alt="The payroll runway on the sample treasury with tokens falling 30% a year: two paydays funded, SOL sold out first and the treasury value after each payday" width="640"></p>

## Payouts

`POST /api/payout` (`lib/payout.js`) turns the team into unsigned USDC transfers from the vault.

- **What a draft holds.** A transfer (`transferChecked`, 6 decimals) from the vault's USDC account to each person's USDC account, an instruction that creates that account only for people who do not have one yet and a memo such as `Paydate payroll 2026-12-04 1/2`. The vault is the fee payer. A draft holds at most six people and 900 bytes, because Squads wraps each imported transaction in one of its own and the whole thing has to fit Solana's 1,232-byte limit.
- **What it checks first.** The vault's USDC covers the payout and its SOL covers the rent of any new accounts (in Squads the member who executes pays the network fee). Every wallet is read on chain: a token account, a mint or a program given as a wallet is refused, because USDC sent there is lost. An account of another program gets a warning. Wallets never used on chain are named in one line, since a mistyped address still decodes. An existing USDC account must belong to that wallet and must not be frozen.
- **Simulation.** Each draft is run against mainnet with `simulateTransaction` (no signatures, fresh blockhash). Nothing is sent. A failure comes back in words, for example "the vault's USDC account does not hold enough for this draft".
- **Confirmation.** Paste the executed transaction's signature. Paydate checks that it succeeded and that every person on the draft received their USDC from the vault, then marks them paid.
- **No new dependency.** Addresses, the associated-account derivation and the message encoding are written out in `lib/solana-tx.js`. They were checked against `@solana/web3.js` and `@solana/spl-token` outside this repository, then by simulation on mainnet.

Checked on mainnet on 2026-11-30 from a stand-in vault: nine people became two drafts of 863 and 632 bytes and both simulated ok. A token account and a mint given as wallets were refused.

## The daily agent

`agent/daily.mjs` is the morning check a treasurer would do by hand. It runs from your own cron, reads a backup file or a share link and never signs.

```bash
npm run agent -- --backup paydate-backup.json --drafts --payout          # every saved plan and the team
npm run agent -- --link 'https://paydate.vercel.app/today#share=z…'       # one shared plan
node --env-file=.env.buyer agent/daily.mjs --backup b.json --drafts --net  # also buy pool depth from Telegraph
```

For each sale due today it reads the price, the cost of the sale right now from two Jupiter quotes taken together (a tiny one and one at full size, so price moves cancel out), the vault's holding, the depth of each pool on today's route and a second price. Then it decides:

| Decision | When |
|---|---|
| **GO** | The quoted cost is inside your limit, the pools can take the planned size and the vault holds it |
| **SHRINK** | The cost is over the limit by up to half again, a pool on the route is shallower than planned or the vault holds less: the sale is cut to fit |
| **HOLD** | The two price sources disagree by more than 5%, there is no quote, the cost is more than half again over the limit, the vault holds none of the token, what fits is under $50 or a read failed |

With `--drafts` each GO and SHRINK gets its unsigned swap. With `--payout`, on payday or the day before, it drafts and simulates the team's payout. A run from 2026-11-30 on the stand-in vault:

```
Paydate daily agent, 2026-11-30: 1 plan(s) checked.
Payday 2026-11-30 (FHpc…7wCT):
  GO SOL $400: Quoted cost 0.00% is inside your 0.50% limit.
  Payout: 1 draft(s) for $1.50, all simulate ok
Nothing was signed. Drafts are in the run report for the multisig to import.
```

The full report, drafts included, goes to `private/agent/` (git-ignored). `--evidence` also writes a copy without drafts to `evidence/`. Set `PAYDATE_WEBHOOK_URL` to post the summary to Discord or to Slack with `PAYDATE_WEBHOOK_KIND=slack`. There is no hosted schedule on purpose: Paydate keeps no plans on a server and a scheduled job here would have to.

## One build, three tracks

All three Telegraph Hackathon Season II tracks, around the ten intents a payroll plan and a treasury agent depend on.

| Track | What is here | Status |
|---|---|---|
| **Apps and Agents** | The payroll app in `web/` (team, treasury runway and risks, plan, today's sales and payout, report), four checks to run before a payday (stablecoin watch, payment rails, staking desk, endpoint health in `lib/intel/`), an agent kit (a hosted MCP server, an OpenAPI file and an agent card, plus a local server that can buy with spend limits in `mcp/`) and the daily agent (`agent/daily.mjs`). Both can buy pool depth from Telegraph miners and use it to cap each day's sale (`lib/depth.js`, `lib/telegraph.js`). Any other intent can be bought and scored the same way (`lib/intel.js`, `PAYDATE_BUY=liquidity,price`) | Working. 15 scored depth purchases on Ethereum Sepolia, receipts in `evidence/`. No purchases yet for the other six intents: run `agent/benchmark.mjs --intent <name>` |
| **Miners** | Ten miners behind one Vercel function (`lib/miners/`, `api/miner/[capability].js`): seven on Solana and three for EVM chains. Balance, transaction and supply answer for seven EVM chains too. Depth keeps its registered path `/api/miner/liquidity` | Depth **registered and active**: registration 6207, slug `paydate-solana-pool-depth` (`evidence/chain-updateMiner.json`). The nine new intents are built, tested and described in `web/miner/treasury-multichain.yaml`, **registered on 2026-12-01** with one `updateMiner` on 6207, which became registration 6301 with the same slug (`evidence/chain-updateMiner-paydate-treasury-multichain.json`). The node shows the miner active and queued a validation for each of the ten intents at `/api/miners/6301/validation` ([below](#registering-the-new-intents)) |
| **Evaluators** | A scoring profile for each of the ten intents (`web/js/score.js`), a builder that turns live Solana readings into evaluation pairs (`evaluator/build.mjs`) and a signed uploader (`evaluator/upload.mjs`) | Depth pairs **uploaded**: 17 accepted, 0 rejected (`evidence/evalpool-upload.json`). A trial build on 2026-11-30 produced 103 pairs for six intents, all passing the pool's row checks locally (`evaluator/summaries/`), **not uploaded yet**. Row builders for the three EVM intents (gas, balance at a block, validator) are covered by tests with fixed answers and have not been run against live chains. No trained adapter: training needs a GPU and a bond |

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

Since then the depth reader also covers Raydium AMM v4 and CPMM, PumpSwap, Meteora DAMM v2 and Orca's legacy pools, each layout checked against a live pool and any pool that owns its vaults. That last rule reads BisonFi, which carried 52% of a 5,000 SOL to USDC Jupiter quote on 2026-11-30. On the sample treasury it gives the JUP and SOL routes a measured depth cap where there was none. Scorch and Sanctum keep their funds outside the pool, so they still have no depth figure and the plan says so instead of guessing.

## Ten miners

Each one answers one canonical Telegraph intent with the intent's own request parameters, so the node maps requests in code instead of with its request builder. Every answer carries the slot, block or time it was read, a `source`, a `confidence` and a one-sentence `summary`. Anything it cannot verify gets an answer that says so (`verified: false`, `confidence: 0` and the reason), never a number.

Balance, transaction and supply answer for Solana and for Ethereum, Base, Arbitrum, OP Mainnet, Polygon, Avalanche and BNB Chain. The node's questions for these intents come mostly from EVM chains, so a Solana-only miner would refuse most of them. EVM reads use public JSON-RPC nodes with no key: the two freshest nodes are asked at once and the higher block wins. A node that refuses archive state or is rate limited is skipped. Every token address in `lib/evm-tokens.js` is checked against its chain by `node scripts/verify-evm-tokens.mjs` (39 of 39 matched on 2026-12-01).

| Endpoint | Intent | Read from | What Paydate uses it for |
|---|---|---|---|
| `/api/miner/liquidity` | `LIQUIDITY_DEPTH_VERIFY_GENERAL` | The pool's two vaults, priced by Jupiter | Caps each day's sale at 10% of the pools it goes through |
| `/api/miner/balance` | `WALLET_BALANCE_CHECK_GENERAL` | `getTokenAccountsByOwner`: every account of the mint, Token and Token-2022 | Checks the vault holds what a day's sale needs |
| `/api/miner/tx` | `ONCHAIN_TX_LOOKUP_GENERAL` | `getTransaction` (version 1 transactions included) and `getSignatureStatuses` | Confirms an executed sale and the USDC it brought in |
| `/api/miner/supply` | `TOKEN_TOTAL_SUPPLY_VERIFY_GENERAL` | The mint account, with its mint and freeze authorities | The treasury's share of supply and whether supply can grow |
| `/api/miner/market` | `FINANCIAL_DATA_GENERAL` | A coin or token CoinGecko lists: market cap, volume, price and rank from CoinGecko, cross-read on CoinPaprika. A Solana mint: Jupiter's token index, checked against DexScreener | Sizes a day's sale against organic volume |
| `/api/miner/token-liquidity` | `TVL_LOOKUP_GENERAL` | DefiLlama's protocol directory: a protocol, a family summed over its versions, a protocol on one chain, a chain or a category, with category, main chain and change (the name or a whole question is matched against every protocol DefiLlama lists). A Solana token: DexScreener's pools, deepest ones re-read from chain | How much of a token the market can absorb beyond one route |
| `/api/miner/price` | `CRYPTO_PRICE_USD` | BTC, ETH, SOL, BNB, XRP and about thirty more coins: the median of public exchange prices (Coinbase, Kraken, Bitstamp, OKX, KuCoin, Gate) and DefiLlama, a feed more than 2% off dropped and named. Any other Solana token: Jupiter, checked against DexScreener pools, refused above a 5% gap | The price every plan and draft is built on |
| `/api/miner/gas` | `GAS_PRICE_GENERAL` | `eth_gasPrice`, the median of three public nodes on eighteen chains, with the base fee, the tip, the cost of a transfer, a token transfer and a swap, and DefiLlama's coin price. A named block answers with its base fee, gas limit and burn. OP Stack chains add the data fee from the gas price oracle | Picks the chain and the hour to pay on |
| `/api/miner/onchain-metric` | `ONCHAIN_METRIC_VERIFY_GENERAL` | `eth_getBalance` and `eth_getTransactionCount` at one block, from a node that keeps history | What a treasury held on a past date |
| `/api/miner/validator` | `VALIDATOR_PERFORMANCE_VERIFY_GENERAL` | The Ethereum beacon API: effective balance, status and last-epoch attestation rewards against the ideal | Checks a staking provider's validator |

Choices worth knowing:

- A symbol resolves to Jupiter's **verified** token with that exact symbol, so a scam copy with a deeper pool never wins. Supply and market questions about coins native to other chains (BTC, ETH) are refused: their Solana tokens are bridged copies. Prices for BTC and XRP go through the verified bridged token and the answer names it.
- Solana RPC calls fail over from `SOLANA_RPC_URL` (or the public endpoint) to `SOLANA_RPC_FALLBACK` (a second public node by default) when a node is down or out of allowance, because a miner that answers 5xx in two epochs in a row is disqualified for that intent.
- An address that owns thousands of token accounts of one mint (a program authority) is refused (original status 422) instead of read as 12 MB.
- A refusal is an answer, not an error. Telegraph counts any reply that is not 2xx as no answer and two epochs in a row with no answer disqualify a miner for that intent (enforced since 2026-11-27). So every refusal is sent as HTTP 200 with the original fields plus `status: unverified` (`unavailable` when a data source is down), `verified: false`, `confidence: 0` and the status it would have used in `http_status_original` and the `x-original-status` header. Our own rate limit (60 a minute per client) stays a real 429. A call that takes more than 20 seconds is cut and answered the same way, before Vercel's 30 second limit turns it into a 504.

### Registering the new intents

Done on 2026-12-01 from the miner wallet with the commands below. The dry run simulated cleanly, the bond approval and `updateMiner` both succeeded on Sepolia and the node loaded registration 6301 within 13 minutes.

The nine new intents go on the **live** miner rather than a new one. The node runs miner validation on every new registration and its questions for these intents come from evaluation pools that are mostly about EVM chains. A Solana-only miner registered fresh is likely to fail it, as Tacitum's Solana depth miner did on 2026-11-28 (3 of 5 questions unanswered). An `updateMiner` from the same wallet that keeps the slug goes live at once and validation only records its result.

```bash
npm run miner:render                                          # renders web/miner/paydate-treasury-multichain.yaml for paydate.vercel.app
node miner/check-yaml.mjs https://paydate.vercel.app --live   # checks the mapping against the node's live intent schemas
# deploy, so the hosted file matches the local one, then:
node scripts/chain-register.mjs --yaml paydate-treasury-multichain.yaml --update 6207          # dry run: bond quote and simulation
node scripts/chain-register.mjs --yaml paydate-treasury-multichain.yaml --update 6207 --send   # from the miner wallet
```

**Version 2 of the descriptor (2026-12-03).** The node's validation of registration 6301 rejected three intents on 2026-12-02 and 2026-12-03 (`TVL_LOOKUP_GENERAL` 2 of 5, `GAS_PRICE_GENERAL` 2 of 5, `CRYPTO_PRICE_USD` 0 of 3, `/api/miners/6301/validation`). The node does not show its questions, so the miners were read against the question shapes the evaluation pools use. That turned up real bugs: a protocol name was cut short or taken for a token ("THORChain DEX", "Defi Saver"), a question in the `query` parameter was ignored and answered with Ethereum, chains outside the seven were refused, and prices depended on two Solana indexes that rate-limit. They are fixed in `lib/miners/` (whether they were the reason for the three rejections is not known) and described in `web/miner/treasury-multichain-v2.yaml` (rendered as `paydate-treasury-multichain-v2.yaml`, SHA-256 in `evidence/`). That file reads the TVL and gas answers as a whole (no `intent_mapping` for those two intents) and adds optional `block` and `question` params. The v1 file stays as registered. Sent on 2026-12-03 with one `updateMiner` on 6301 (receipt: `evidence/chain-updateMiner-paydate-treasury-multichain-v2.json`).

The registered file `web/miner/paydate-solana-pool-depth.yaml` is never edited: the node re-reads it and compares its SHA-256 with the hash on chain and a test fails if it changes. The new descriptors live at new addresses: `paydate-solana-treasury.yaml` has seven intents and `paydate-treasury-multichain.yaml` has all ten. The bond for the extra intents is about 0.42 test USDC for six and a little more for nine on top of what the wallet's bond already covers (read from the Diamond on 2026-11-30).

## Check before you pay

Four checks that sit around a payroll and are not Telegraph intents. Each has a page and an endpoint under `/api/intel/`, all read live with no key.

| Page | Endpoint | What it answers |
|---|---|---|
| [Stablecoin watch](https://paydate.vercel.app/stablecoins) | `/api/intel/stable?asset=USDC` | Price against the peg (on peg inside 30 bps, watch to 100), supply and the chains it sits on from DefiLlama plus a direct read of the contract: total supply and the issuer's `paused()` switch. No asset gives the board of the largest |
| [Payment rails](https://paydate.vercel.app/rails) | `/api/intel/rails?amount=5000&recipients=20` | What a USDC transfer costs on Ethereum, Base, Arbitrum, OP Mainnet, Polygon, Avalanche, BNB Chain and Solana, cheapest first, with the batch total. It uses a fixed 65,000 gas for a transfer to a recipient who already holds USDC and says so |
| [Staking desk](https://paydate.vercel.app/staking) | `/api/intel/staking?kind=solana` | Solana validators from Stakewiz filtered by commission, skip rate and share of all stake and ranked by its public score, the concentration of stake, JitoSOL and stETH rates and any Ethereum validator by index |
| [Endpoint health](https://paydate.vercel.app/infra) | `/api/intel/infra?url=https://example.com` | Up or down, timings, certificate expiry and security headers for a URL. With `rpc=ethereum` it lists the public nodes Paydate reads with their block and lag |

The Treasury page shows three of them live next to the payroll runway: the USDC peg, the Solana RPC nodes and what paying the team costs on Solana and Ethereum.

The URL check connects only to addresses it has just verified are public. Private, loopback, link-local and reserved ranges are refused at connection time, so a DNS answer that changes between the check and the connection cannot reach them. Only ports 80, 443, 8080 and 8443 are used, at most four redirects are followed and at most 64 KB are read.

### Second opinion from Telegraph

The four checks read chains and public APIs directly. A second opinion buys the same fact from another Telegraph miner and compares the two answers. Add `second_opinion=1` to an `/api/intel/<module>` request. Or press the "Ask Telegraph" button under a result on the page. Nothing is bought unless it is asked for.

| Check | Telegraph intent | What is compared |
|---|---|---|
| Stablecoin watch, one asset | `CRYPTO_PRICE_USD` | The token's price |
| Payment rails | `GAS_PRICE_GENERAL` | The gas price of the cheapest EVM chain |
| Staking desk, one Ethereum validator | `VALIDATOR_PERFORMANCE_VERIFY_GENERAL` | The validator's effective balance |
| Endpoint health, an https URL | `SSL_VERIFICATION_CERT` | Whether the certificate is valid |

The answer comes from a fixed panel of ranked miners in `lib/intel/panels.json`. `scripts/build-panels.mjs` builds it from the epoch 94 board and leaves out every miner that belongs to Paydate's wallet, so the second opinion is never Paydate agreeing with itself. A request buys at most two answers at $0.01 each. The second is bought only when the first miner answered without a usable figure. The answer is scored with the rule the network uses for that intent (`web/js/score.js`) and comes back as `agrees`, `loose` or `disagrees`, with the miner, the price and the node's receipt. The node's record of the answer is checked too (`signal_verified`).

Limits: a result is reused for ten minutes, one client gets six second opinions a minute for each check, one server instance stops at $0.30 (`PAYDATE_SECOND_BUDGET_USD`) and the escrow balance is the hard ceiling. The MCP tools call the checks directly and cannot buy.

`evidence/second-opinion-2026-12-01T12-35-52-008Z.json` records one run against the live node: nine purchases for $0.09. Eight answers were used. The node confirmed all eight and all eight agreed with Paydate (three stablecoin prices, one gas price, two validators, two certificates). The ninth purchase went to the first miner on the gas panel at the time. Its endpoint is an Ethereum RPC node that ignores the chain, so it gave no figure for Optimism and the next miner was bought and used. `scripts/build-panels.mjs` now skips that miner and `panels.json` records why. Repeat it with `node --env-file=.env.buyer scripts/second-opinion-evidence.mjs`.

What this does not show: it is a smoke test of eight healthy cases on one afternoon. Both certificates are valid, the gas price is 0.001 gwei and a live price moves between the two readings. The disagreement and loose paths are covered by unit tests with a simulated buyer, not by the live node. A miner that reads the same public source as Paydate would agree with it even if the source were wrong.

## For agents

The same answers are sixteen read-only tools.

- A hosted MCP server at `/api/mcp` (Streamable HTTP, no sign-in). Any client that takes a server URL can use it.
- An OpenAPI 3.1 file at `/openapi.json` and an agent card at `/agent-card.json`, both generated from the tool list by `node scripts/build-openapi.mjs` so they cannot drift (`--check` runs in `npm run verify`).
- A local stdio server in `mcp/` that forwards every read tool to the hosted one and adds two that need a key: `quote_intelligence` (what the Telegraph network asks for an answer, nothing signed) and `buy_intelligence`. Buying is off until `PAYDATE_ALLOW_BUY=1` and `EVM_PRIVATE_KEY` are set. The kit (`lib/buyer-kit.js`) allows only the ten intents Paydate serves, refuses a price above $0.05 or a run above $0.25, takes the price you saw and refuses if it changed, appends a receipt for every attempt and checks each bought answer against the node's own record of it.

The hosted MCP server never spends anything. Only an HTTP request with `second_opinion=1` buys. It buys only from the server's own test wallet (see above).

### On-chain identity

Paydate is registered as ERC-8004 agent **11506** in the Identity Registry on Ethereum Sepolia (`0x8004A818BFB912233c491871b3d84c89A494BD9e`). The registration is transaction `0x15a79560d9b8b28d703e5ffc1ae97318480654ecdd2b8e346ef82659d8afd232` in block 12250314, sent from the miner wallet, which owns the agent. The token's URI is `https://paydate.vercel.app/.well-known/agent-registration.json`, a file that lists the three services (web, MCP and OpenAPI) and points back at the agent id. `evidence/erc8004-registration.json` holds the receipt. `node scripts/erc8004-register.mjs` checks the hosted file and simulates the call (a dry run) before `--send` registers.

What this is: a public, checkable identity for the MCP server, owned by the same wallet as the Telegraph miner. What it is not: it is a testnet registry, no reputation entries have been written for it and the file says `x402Support: false` because Paydate does not take x402 payments.

## Evaluators

**One rule per intent** (`web/js/score.js`). The network's relative-tolerance rule, `score = 10000 × (1 − error ÷ (2 × tolerance))`, in integer arithmetic scaled to the size of the truth, so a $0.000002 token is scored as precisely as a $20M pool. Balances and supplies get 0.1% because the chain records them exactly. Market caps get 5% because indexes disagree on circulating supply. Depth and token liquidity get 20% and the app acts on the lower figure. Prices get the node's own 1%. A transaction lookup must match the status and the slot earns full marks. The Evaluator page scores any answer for any of the seven intents against a live chain reading.

**Evaluation material** (`evaluator/build.mjs`). For each judgment intent it measures real Solana cases with the same miner code (wallets that just paid for swaps on busy programs, pools and their vault accounts, largest holders where the RPC serves them, recent and failed transactions, never-sent signatures, 30 token mints, 10 pools across venues, 12 protocols) and writes preference pairs: the question, the answer read from chain with its slot and an explorer link and a realistic wrong answer. The wrong answers are mistakes miners make: raw units instead of whole tokens, an FDV passed off as a market cap, a failed transaction reported as confirmed, a block time used as a slot, a constant $36M, an EVM-only refusal of a valid Solana input. It applies the pool's row checks locally (lengths, identical answers, numbers in the answer, near-duplicate prompts) before anything is uploaded. `CRYPTO_PRICE_USD` gets no rows: it is a deterministic intent, scored against truth sources.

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
npm test          # 163 tests: planner, pool layouts, the ten miners and their EVM reads, the four checks, second opinions, the ERC-8004 file, the MCP server, the buyer kit, scoring profiles, evaluation rows, signing, descriptors,
                  # payout drafts and transaction encoding, team and schedules, runway, risks, exports, share links, the store, the agent
npm run dev       # http://127.0.0.1:8793
npm run verify    # tests, the site check (strict CSP, no inline code, every page script parses), the OpenAPI check and the descriptor checks
npm run smoke     # every miner on every demo against the real chains
npm run agent -- --backup paydate-backup.json --drafts --payout   # the daily agent, on a backup downloaded from the Team page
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

Deploying to Vercel? Set `EVM_PRIVATE_KEY` as a sensitive variable and the app buys depth. Leave it unset and the app reads depth from chain only. `PAYDATE_BUY=liquidity,price` also buys a second price for each asset and `PAYDATE_PANEL_<INTENT>` sets which miners are asked (default: the router's pick).

## API

Every endpoint returns JSON. All are `GET` except the payout.

| Endpoint | What it returns |
|---|---|
| `/api/treasury?vault=<address>&need=<usd>` | Balances, cost curves, the pools each sale goes through and their depth. `network=0` skips paid answers. About 10 requests a minute per client |
| `/api/draft?vault=<address>&mint=<mint>&amount=<raw>` | The unsigned swap as a base58 message for Squads. About 20 a minute per client |
| `POST /api/payout` with `{vault, recipients: [{wallet, amount, name}], memo}` | The payout drafts: for each, the base58 message for Squads, the base64 transaction, who it pays, the accounts it creates and the simulation result. Also the checks and warnings. HTTP 400 for bad input, 422 when a check fails (a wallet that is a token account or a mint, not enough USDC or SOL), 502 when Solana cannot be read. At most 60 people. About 10 a minute per client |
| `/api/miner/liquidity?pool=<address or pair>&chain=solana` | The miner answer: liquidity in USD, both sides, venue, slot, confidence. A refusal (`http_status_original` 422) when it cannot read the pool |
| `/api/miner/balance?address=&chain=&token=` | The native coin or one token held by a Solana or EVM address, in whole units |
| `/api/miner/tx?tx_hash=&chain=` | Status, block or slot, sender, native value, fee and token changes of a Solana signature or an EVM hash |
| `/api/miner/supply?token=&chain=` | Total supply from the mint with its authorities. For an ERC-20 it reads `totalSupply` |
| `/api/miner/market?asset=` | Market cap, 24-hour and organic volume, FDV, liquidity, holders |
| `/api/miner/token-liquidity?protocol=` | A protocol's, a family's, a chain's or a category's TVL from DefiLlama (a whole question works), a Solana token's DEX liquidity or a pool's reserves |
| `/api/miner/price?symbol=` | USD price of a large coin as the median of public exchange prices. Another Solana token: Jupiter checked against DexScreener, a refusal (`http_status_original` 409) when they differ by more than 5% |
| `/api/miner/gas?chain=` | Gas price in gwei and the cost of a plain transfer, a token transfer and a swap on one of eighteen EVM chains. `block=` answers for one block |
| `/api/miner/onchain-metric?address=&chain=&block=` | An EVM address's native balance in gwei and transaction count at one block |
| `/api/miner/validator?validator_index=` | An Ethereum validator's effective balance, status and last-epoch attestation efficiency |
| `/api/intel/stable`, `/staking`, `/infra`, `/rails` | The four checks above. Add `second_opinion=1` to buy a second opinion from Telegraph |
| `POST /api/mcp` | The MCP server: `initialize`, `tools/list`, `tools/call` |
| `/api/example` | The landing-page example: one-day against five-day cost for three tokens |
| `/api/health` | Service status and whether paid purchases are on |

Supported venues for the depth miner: Orca Whirlpool and legacy pools, Raydium AMM v4, CPMM and CLMM, Meteora DLMM and DAMM v2, PumpSwap, Manifest and pools that own their vaults (BisonFi). Every pool is cross-checked against its vault mints.

## Project layout

```
api/        Vercel functions: treasury, draft, payout, example, health, miner/liquidity, miner/[capability] (the nine other miners), intel/[module] (the four checks), mcp
lib/        pool decoders, Solana, Jupiter, DexScreener and DefiLlama clients, depth, intel (buy and score any intent),
            treasury loader, Telegraph escrow client, payout.js (checks and drafts), solana-tx.js (addresses and
            messages), agent.js (the agent's decisions)
  miners/   one module per intent and the HTTP front that maps failures to status codes
  intel/    stablecoin watch, staking desk, endpoint health and payment rails plus their HTTP front,
            second-opinion.js (buys a second opinion from the panel in panels.json)
  erc8004.js the registration file and what the repository recorded of the registration
  evm.js    public JSON-RPC pool for seven EVM chains and eleven more for gas (pinned reads, archive fallback, gas, block detail, ERC-20 and OP Stack fee helpers), evm-tokens.js, beacon.js; cex.js exchange spot prices; coins.js CoinGecko and CoinPaprika market data
  tools.js  the sixteen tools shared by the MCP servers and the OpenAPI file, buyer-kit.js (spend limits and receipts)
web/        the app: landing, team, treasury, plan, today, report, evidence, miner, evaluator, docs, method
            (no framework, strict CSP)
  js/       planner.js, runway.js, risk.js, payroll.js (team and schedules), store.js (browser storage and backups),
            share.js, exporters.js (CSV, calendar, memo), score.js (a profile per intent), catalog.js, confirm.js, page scripts
  miner/    descriptor templates with __BASE_URL__ and the rendered files registrations point at
mcp/        the local stdio MCP server and its README
agent/      daily.mjs (the morning check), benchmark.mjs (buy any intent for a list of cases and score every answer)
evaluator/  build.mjs (evaluation pairs from live readings), quality.js (the pool's row checks), upload.mjs (signed upload)
miner/      render-yaml.mjs, check-yaml.mjs, descriptors.mjs and the intent schema snapshot they check against
scripts/    funding, registration (miner and ERC-8004), evidence build, second-opinion run, panel build, dev server, browser driver, site checks
evidence/   receipts: purchases, escrow deposit, miner registration, evaluation upload
test/       planner, core, miners, evaluators, payout and product tests
```

## Safety and honesty

- **It never signs.** Paydate builds an unsigned message for every sale and every payout. Your members sign in Squads. The daily agent decides and drafts and never signs either.
- **Payouts.** Every wallet is read on chain before drafting and every draft is simulated. A wallet that is really a token account, a mint or a program is refused. Payouts are in USDC only.
- **Your data.** The team, plans and payouts live in your browser's storage. Share links carry the plan after the `#`, which browsers do not send to servers. The API sees a vault address and, for a payout, the wallets and amounts in that request. Paydate's server code stores none of it, though the host's request logs can record a treasury read's URL, which holds the vault address.
- **Keys.** The buyer key lives in the environment only. It is never logged, returned or written to disk by the app. The deployed key belongs to a dedicated wallet that holds test funds: 1 test USDC in the escrow is the hard spend cap. Each answer costs 0.01 and each server instance stops at 0.5. Second opinions have their own limit of 0.30 per instance.
- **Testnet.** Telegraph payments are test USDC on Ethereum Sepolia. There are no paying customers.
- **Sample data.** The sample treasury's balances are made up. Prices, quotes and depth are live. The sample team's wallets are random keys nobody holds and the sample vault does not exist, so a sample payout cannot move money. Sample drafts are not simulated and they say so.
- **Limits.** Vault shares, lending and LP positions are not planned. Selling goes through Jupiter. Savings depend on the token: for deep ones such as JitoSOL the plan says to skip the schedule. Plans use market depth at one moment and are not financial advice.
- **A payment rail that changed.** The first rail in the Telegraph docs (x402 `exact` on Ethereum Sepolia) no longer works on the live node. This build uses the escrow rail the node offers.
- **What is and is not live.** The six new miners answer on any deployment of this code, but the network routes to them only after the `updateMiner` above. Their evaluation material is built locally and not uploaded. Nothing has been bought from the network for them yet.
- **Manifest depth.** Manifest is an order book. Its vaults can also hold traders' idle balances, so its figure can be higher than the resting depth. The plan still trusts the lower of the bought and the measured figure.
- **Indexes.** Market cap and volume come from CoinGecko and CoinPaprika (coins) or Jupiter's token index (Solana mints), and token liquidity from DexScreener's index, not from chain. DexScreener lists at most 30 pools per token, so a token's liquidity total is a floor. Two market indexes can count circulating supply differently, so their market caps can differ by several percent: the answer names the source and shows the other.

## Licence

Apache-2.0. See [LICENSE](LICENSE).

Built for the Telegraph Hackathon Season II.
