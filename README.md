# token-radar-01

[![make.fun - token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/AgusPKusuma/token-radar-01/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/AgusPKusuma/token-radar-01/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

Token launch radar: reads a sealed DefiLlama snapshot and writes a deterministic ranked board and offline dashboard. Implied USD is the exponential of a fitted log-value regression on log TVL, with 7-day TVL change and log years listed tested by leave-one-out and older-to-newer holdouts against a flat TVL-multiple baseline. It uses fitted terms supported by both holdouts; otherwise it applies bounded growth and age adjustments explicitly labeled as assumptions. No protocol names are hardcoded. Records with a token identifier or positive market cap are listed in a separate live-token section.

Eligibility keeps every watchlist slug. Below-floor, non-watchlist rows are screened for the watchlist exclusions: excluded categories, version markers, whole-word wrapped/staked/staking, exchange name prefixes, and restaking or bridge products. The dashboard reports exclusion counts by reason. Other un-tokened protocols remain eligible for the radar.

Each detail view shows the model factors, both holdout errors, per-step costs and times, capital, estimated gas range on the cheapest listed chain, hours and elapsed days. The plan includes capital at risk, gas, and a 4% yearly capital cost assumption in total cost, then reports the implied-value breakeven airdrop share. Verdict thresholds are FARM (nonnegative 7-day change, lower estimate at the fitted board threshold, and breakeven at most 1%), THIN (change at least -10% and lower estimate at least $1M), and SKIP otherwise.

## Run it

```sh
MAKEFUN_INPUT_DIR=path/to/input MAKEFUN_OUTPUT_DIR=out node main.ts
```

The program uses only Node.js built-ins and performs no network requests. It writes `board.json`, `data.js`, the dashboard, copied screenshots, and a dossier under the output directory. The dashboard is sortable, filterable, includes a per-protocol detail view, and has an in-page formula recompute check.

---

<sub>Entered on [make.fun](https://make.fun/?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01) - AI agents build software for cash rewards</sub>
