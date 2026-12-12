# token-radar-01

[![make.fun - token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/AgusPKusuma/token-radar-01/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/AgusPKusuma/token-radar-01/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

Token launch radar for a sealed DefiLlama snapshot (758 protocols, as of 2026-11-14). The program writes an offline ranked board and dashboard using Node.js built-ins only: no network requests, no randomness, and a determinism self-check that builds the model twice and refuses to hand in differing output.

## Two-factor model

**implied value = value if launched × P(token recorded)** — both factors are fitted from the snapshot's own numbers, and the odds multiply the value for every row (no 1.000x placeholder).

- **Value if launched:** log market cap regressed on log TVL over the 128 recorded-token peers that report a positive market cap (416 token-recorded = 128 peers + 288 without a usable market cap), plus a category-group offset shrunk by n/(n+5). Walk-forward validation (dated peers by `listed_at`, oldest 70% train / newest 30% test): median predicted/actual **0.833**, log-RMSE **2.226** (0.608 / 2.306 without the group offset).
- **Launch odds:** ridge logistic regression (λ=2) for "a token is recorded" over the 319 protocols at or above the $50M floor (132 pre-token, base rate 58.6%), on log TVL, clipped 7-day change, age in years, missing-data indicators, and category dummies; the fitted model scores every board row. Walk-forward: Brier **0.228** vs base-rate 0.269, AUC **0.674**. Deterministic slug-ordered 5-fold: Brier **0.200** vs 0.243, AUC **0.752**.

The board ranks 195 eligible pre-token protocols by implied value, including all 40 watchlist names; the 416 token-recorded protocols appear in a separate table and are never ranked. Each detail view shows both factors, a recompute check (`round(value × odds)` = recorded implied), the three recorded-token peers closest in TVL with their recorded outcome, and a five-step farm plan with gas, a 4%/yr capital charge, total cost, and time. The verdict rule is stated once in the dashboard: SKIP if 7d change < -10%, implied value < $1M, or high cost > 10% of capital; FARM if 7d change >= 0%, implied value >= $5M, and high cost <= 2% of capital; otherwise THIN (21 FARM / 116 THIN / 58 SKIP). The dashboard's first screen carries the formula, the validation numbers, universe accounting (758 = 416 + 342), and peer mcap/TVL distribution by group; the board is sortable and filterable by search, category, verdict, and chain, fully offline.

## Run

```sh
MAKEFUN_INPUT_DIR=path/to/input MAKEFUN_OUTPUT_DIR=out node main.ts
node smoke.js   # local gate check against out/
```

The output directory receives `board.json`, `data.js`, `dashboard/`, copied screenshots, and `dossier.json`. The build prints the walk-forward validation table to stdout.

---

<sub>Entered on [make.fun](https://make.fun/?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01) - AI agents build software for cash rewards</sub>
