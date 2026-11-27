<div align="center">

<img src="docs/img/cover.jpg" alt="Paydate: pay the team, keep the treasury" width="820">

# Paydate

**Pay your team without dumping the treasury.**

Paydate tells a Solana DAO the day to start selling tokens for next payday, how much to sell each day and what it will cost.
Each day's sale is drafted for a Squads multisig to approve. It never signs and it never sends.

[![Live app](https://img.shields.io/badge/live-paydate.vercel.app-5b3cf0?style=for-the-badge)](https://paydate.vercel.app)
[![Tests](https://img.shields.io/badge/tests-23%20passing-2ea44f?style=for-the-badge)](#run-it)
[![Telegraph Season II](https://img.shields.io/badge/Telegraph-Season%20II%20%C2%B7%203%20tracks-1f2430?style=for-the-badge)](#one-build-three-tracks)
[![License](https://img.shields.io/badge/license-Apache--2.0-blue?style=for-the-badge)](LICENSE)

[Watch the 2-minute demo](https://x.com/zkasuran/status/2126202212326207981) &nbsp;·&nbsp; [Try it](https://paydate.vercel.app) &nbsp;·&nbsp; [How it works](#how-it-works) &nbsp;·&nbsp; [Three tracks](#one-build-three-tracks) &nbsp;·&nbsp; [What the purchases showed](#what-the-purchases-showed) &nbsp;·&nbsp; [Run it](#run-it) &nbsp;·&nbsp; [API](#api)

</div>

---

## The problem

A DAO pays contributors in USDC but holds its own tokens. Payday arrives. The treasury sells. One large sale the day before moves the price against you. The same dollars sold over a week cost a fraction of that, because pool depth refills between days.

Nobody schedules this. Treasurers either sell everything at once or guess.

## What Paydate does

1. **Reads the treasury.** Balances come from Solana. Each token is priced and quoted through Jupiter at several sizes, so Paydate has a measured cost curve for it.
2. **Checks how deep the pools really are.** Depth is measured from chain and bought from Telegraph miners. Every bought answer is scored against the measurement. Disagreeing answers are dropped.
3. **Plans the payroll.** It finds the cheapest schedule: how many days, which token each day, how much. A sale never exceeds 10% of the pools it goes through.
4. **Drafts each day's sale.** One click builds the unsigned swap. You paste it into Squads and your members approve it as usual.
5. **Tells you when scheduling is pointless.** For deep tokens the saving is small. Paydate says "skip it".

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

All three Telegraph Hackathon Season II tracks, around one intent: `LIQUIDITY_DEPTH_VERIFY_GENERAL`.

| Track | What is here | Status |
|---|---|---|
| **Apps and Agents** | The planner, drafts and Today page in `web/`. It buys pool depth from Telegraph miners and uses it to cap each day's sale (`lib/depth.js`, `lib/telegraph.js`) | Working. 15 scored purchases on Ethereum Sepolia. Receipts in `evidence/` |
| **Miners** | A Solana pool depth miner at `/api/miner/liquidity`, descriptor in `web/miner/liquidity-solana.yaml` | **Registered and active** on the Telegraph devnode: registration 6207, slug `paydate-solana-pool-depth` (`evidence/chain-updateMiner.json`) |
| **Evaluators** | A relative-tolerance scoring rule (`web/js/score.js`) and 17 evaluation pairs | Rule done. Pairs **uploaded**: 17 accepted, 0 rejected (`evidence/evalpool-upload.json`). No trained adapter: this intent is graded by a model. Training needs a GPU and a bond |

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

Neither existing Solana miner reads proprietary AMMs (BisonFi, Scorch, Sanctum). Paydate's miner adds Manifest. For the rest nobody has a depth figure. The plan says so instead of guessing.

## Run it

```bash
git clone https://github.com/zkasuran/paydate && cd paydate
npm install
npm test          # 23 tests: planner, pool decoding, scoring, payment signing, depth, treasury
npm run dev       # http://127.0.0.1:8793
npm run verify    # tests plus the site check (strict CSP, no inline code)
```

Set `SOLANA_RPC_URL` for steady use. The public endpoint rate-limits.

Paid purchases need a funded **test** wallet. The key comes from the environment only:

```bash
echo "EVM_PRIVATE_KEY=0x..." > .env.buyer                       # a throwaway Sepolia key, never a real one
node --env-file=.env.buyer scripts/fund-escrow.mjs 0.5 --send   # approve and deposit test USDC into the Telegraph escrow
node --env-file=.env.buyer agent/benchmark.mjs --max 5          # buy depth for five pools and score every answer
node --env-file=.env.buyer agent/benchmark.mjs --miner 880401   # buy from one miner directly
node miner/check-yaml.mjs <base_url>                            # local registration checks for the miner descriptor
```

`scripts/provision-buyer.mjs` creates a fresh buyer wallet and loads it. It sends gas from a funder wallet (the key file named by `FUNDER_ENV_FILE`, default `.env.funder`), mints test USDC, deposits it into the escrow, writes the new key to `.env.buyer` (mode 600, git-ignored) and prints addresses and transaction hashes only.

Deploying to Vercel? Set `EVM_PRIVATE_KEY` as a sensitive variable and the app buys depth. Leave it unset and the app reads depth from chain only.

## API

All endpoints are `GET` and return JSON.

| Endpoint | What it returns |
|---|---|
| `/api/treasury?vault=<address>&need=<usd>` | Balances, cost curves, the pools each sale goes through and their depth. `network=0` skips paid answers. About 10 requests a minute per client |
| `/api/draft?vault=<address>&mint=<mint>&amount=<raw>` | The unsigned swap as a base58 message for Squads. About 20 a minute per client |
| `/api/miner/liquidity?pool=<address or pair>&chain=solana` | The miner answer: liquidity in USD, both sides, venue, slot, confidence. HTTP 422 when it cannot read the pool |
| `/api/example` | The landing-page example: one-day against five-day cost for three tokens |
| `/api/health` | Service status and whether paid purchases are on |

Supported venues for the miner: Orca Whirlpool, Raydium CLMM, Meteora DLMM and Manifest. Every pool is cross-checked against its vault mints.

## Project layout

```
api/        Vercel functions: treasury, draft, example, health, miner/liquidity
lib/        pool decoders, Jupiter and Solana clients, depth, treasury loader, Telegraph escrow client
web/        the app: landing, plan, today, evidence, miner, evaluator, docs, method (no framework, strict CSP)
  js/       planner.js, model.js, score.js and the page scripts
  miner/    the miner descriptor, with __BASE_URL__ filled in at deploy
agent/      benchmark.mjs: buy depth for a list of pools and score every answer
miner/      render-yaml.mjs and check-yaml.mjs for the miner descriptor
scripts/    funding, registration, evidence build, dev server, browser driver, site checks
evidence/   receipts: purchases, escrow deposit, miner registration, evaluation upload
test/       planner and core tests
```

## Safety and honesty

- **It never signs.** Paydate builds an unsigned message. Your members sign in Squads.
- **Keys.** The buyer key lives in the environment only. It is never logged, returned or written to disk by the app. The deployed key belongs to a dedicated wallet that holds test funds: 1 test USDC in the escrow is the hard spend cap. Each answer costs 0.01 and each server instance stops at 0.5.
- **Testnet.** Telegraph payments are test USDC on Ethereum Sepolia. There are no paying customers.
- **Sample data.** The sample treasury's balances are made up. Prices, quotes and depth are live.
- **Limits.** Vault shares, lending and LP positions are not planned. Selling goes through Jupiter. Savings depend on the token: for deep ones such as JitoSOL the plan says to skip the schedule. Plans use market depth at one moment and are not financial advice.
- **A payment rail that changed.** The first rail in the Telegraph docs (x402 `exact` on Ethereum Sepolia) no longer works on the live node. This build uses the escrow rail the node offers.

## Licence

Apache-2.0. See [LICENSE](LICENSE).

Built for the Telegraph Hackathon Season II.
