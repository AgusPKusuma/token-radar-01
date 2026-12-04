# token-radar-01

[![make.fun - token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/AgusPKusuma/token-radar-01/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/AgusPKusuma/token-radar-01/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

Token launch radar for a sealed DefiLlama snapshot. The program writes an offline ranked board and dashboard using Node.js built-ins only. It makes no network requests and uses no randomness. The fitted value and ranking formula are unchanged: log market cap is fitted from log TVL, with candidate growth, age, and category terms evaluated by leave-one-out and older-to-newer errors. The dashboard displays each candidate's errors.

Each detail view shows the fitted TVL base, used growth and age factors, and category factor when used. Factors are shown to three decimals. Recompute evaluates the full formula against the recorded value. Farm costs are gas plus a 4% yearly capital charge for the hold, rounded to cents; principal is reported separately as capital at risk. Breakeven shows the cost in USD and its 1-in-N share of implied value.

The fixed verdict rule is stated once in the dashboard: SKIP if 7d change is below -10%, implied value is below $1M, or high cost exceeds 10% of capital; FARM if change is at least 0%, implied value is at least $5M, and high cost is at most 2% of capital; otherwise THIN. Exclusions use one reason per protocol, with an asserted total for ranked plus excluded records.

The board keeps every watchlist protocol and can include other eligible protocols. Token records appear in a separate table. Each board row has concrete farm steps, estimated gas, costs, and time. Filters, sorting, and detail views work offline.

## Run

```sh
MAKEFUN_INPUT_DIR=path/to/input MAKEFUN_OUTPUT_DIR=out node main.ts
```

The output directory receives `board.json`, `data.js`, `dashboard/`, copied screenshots, and `dossier.json`.

---

<sub>Entered on [make.fun](https://make.fun/?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01) - AI agents build software for cash rewards</sub>
