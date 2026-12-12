// Token Radar v6: two-factor implied value for pre-token protocols in a sealed snapshot.
//
//   implied_value = value_if_launched x P(token recorded)
//
// Factor 1, value if launched: log market cap regressed on log TVL over the 128 recorded-token
// peers that report a positive market cap, plus a shrunk category-group offset (group mean
// residual shrunk by n/(n+5)). Factor 2, launch odds: ridge logistic regression (lambda 2) for
// "a token is recorded" over the 319 protocols at or above the snapshot floor, on log TVL,
// clipped 7-day change, age in years, missing-data indicators and category dummies; the fitted
// model then scores every board row, including rows below the floor. Both factors are validated
// walk-forward by listing date (oldest 70% train, newest 30% test); the odds model also gets a
// deterministic slug-ordered 5-fold check. Everything is deterministic: Node standard library
// only, no network, no randomness, rows always consumed in a stated order.

export interface Protocol {
  slug: string;
  name: string;
  category: string;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: Protocol[];
  watchlist: string[];
}

export interface FarmStep {
  text: string;
  cost: string;
  time: string;
  capital_usd: number;
  gas_usd: number;
  times_per_month: number;
  minutes: number;
  days: number;
  gas_low_usd: number;
  gas_high_usd: number;
}

export interface FarmTotals {
  capital_usd: number;
  gas_low_usd: number;
  gas_high_usd: number;
  capital_cost_usd: number;
  total_cost_low_usd: number;
  total_cost_high_usd: number;
  hours: number;
  days: number;
  breakeven_low: number;
  breakeven_high: number;
}

export interface BoardRow {
  rank: number;
  slug: string;
  name: string;
  category: string;
  group: string;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
  farm_verdict: string;
  farm_reason: string;
  age_days: number | null;
  years_listed: number | null;
  value_if_launched_usd: number;
  token_odds: number;
  token_odds_multiplier: number;
  token_odds_basis: string;
  implied_value_usd: number;
  valuation_basis: string;
  farm_steps_detail: FarmStep[];
  farm_steps: string[];
  farm_totals: FarmTotals;
  factor_details: Record<string, unknown>;
  nearest_token_peers: Array<Record<string, unknown>>;
}

/** Parse the snapshot file's text; the snapshot is a sealed input, so shape errors are fatal. */
export function parseSnapshot(text: string): Snapshot {
  const raw = JSON.parse(text) as Snapshot;
  if (typeof raw.as_of !== 'string' || !Array.isArray(raw.protocols) || !Array.isArray(raw.watchlist)) {
    throw new Error('snapshot: expected as_of, protocols and watchlist');
  }
  return raw;
}

const DAY_MS = 86_400_000;

/** Whole days from a protocol's listing date to the snapshot date; null when unlisted. */
function ageInDays(listedAt: string | null, asOfMs: number): number | null {
  if (listedAt === null) return null;
  return Math.round((asOfMs - Date.parse(`${listedAt}T00:00:00Z`)) / DAY_MS);
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

/** Linear-interpolation quantile of a numeric list. */
function quantile(values: number[], q: number): number {
  const sorted = [...values].sort((a, b) => a - b);
  const pos = q * (sorted.length - 1);
  const lo = Math.floor(pos);
  const hi = Math.min(lo + 1, sorted.length - 1);
  return sorted[lo]! + (sorted[hi]! - sorted[lo]!) * (pos - lo);
}

const clamp = (value: number, low: number, high: number): number => Math.min(high, Math.max(low, value));
const round2 = (value: number): number => Math.round(value * 100) / 100;
const round4 = (value: number): number => Math.round(value * 1e4) / 1e4;
const round6 = (value: number): number => Math.round(value * 1e6) / 1e6;

/** Gauss-Jordan elimination with partial pivoting; shared by the OLS and logistic fits. */
function solveSystem(matrix: number[][], rhs: number[]): number[] {
  const k = rhs.length;
  const aug = matrix.map((row, i) => [...row, rhs[i]!]);
  for (let col = 0; col < k; col++) {
    let pivot = col;
    for (let r = col + 1; r < k; r++) if (Math.abs(aug[r]![col]!) > Math.abs(aug[pivot]![col]!)) pivot = r;
    if (pivot !== col) [aug[pivot], aug[col]] = [aug[col]!, aug[pivot]!];
    const p = aug[col]![col]!;
    for (let j = 0; j <= k; j++) aug[col]![j]! /= p;
    for (let r = 0; r < k; r++) {
      if (r === col) continue;
      const factor = aug[r]![col]!;
      if (factor === 0) continue;
      for (let j = 0; j <= k; j++) aug[r]![j]! -= factor * aug[col]![j]!;
    }
  }
  return aug.map((row) => row[k]!);
}

/** Ordinary least squares through the normal equations; row order is part of the result. */
function fitOls(rows: Protocol[], features: Array<(p: Protocol) => number>, target: (p: Protocol) => number): number[] {
  const k = features.length;
  const matrix: number[][] = Array.from({ length: k }, () => new Array<number>(k).fill(0));
  const rhs = new Array<number>(k).fill(0);
  for (const row of rows) {
    const f = features.map((fn) => fn(row));
    const y = target(row);
    for (let i = 0; i < k; i++) {
      for (let j = 0; j < k; j++) matrix[i]![j]! += f[i]! * f[j]!;
      rhs[i]! += f[i]! * y;
    }
  }
  return solveSystem(matrix, rhs);
}

const predict = (beta: number[], features: Array<(p: Protocol) => number>, p: Protocol): number =>
  features.reduce((sum, fn, i) => sum + beta[i]! * fn(p), 0);

const sigmoid = (z: number): number => 1 / (1 + Math.exp(-z));

/** Ridge logistic regression by Newton iterations from zero; intercept unpenalised. */
function fitLogistic(rows: Protocol[], features: Array<(p: Protocol) => number>, target: (p: Protocol) => number, lambda: number): number[] {
  const k = features.length;
  const design = rows.map((row) => features.map((fn) => fn(row)));
  const y = rows.map(target);
  const beta = new Array<number>(k).fill(0);
  for (let iter = 0; iter < 100; iter++) {
    const grad = new Array<number>(k).fill(0);
    const hess: number[][] = Array.from({ length: k }, () => new Array<number>(k).fill(0));
    for (let n = 0; n < rows.length; n++) {
      const x = design[n]!;
      const prob = sigmoid(x.reduce((sum, v, d) => sum + beta[d]! * v, 0));
      const w = prob * (1 - prob);
      for (let a = 0; a < k; a++) {
        grad[a]! += x[a]! * (y[n]! - prob);
        for (let b = 0; b < k; b++) hess[a]![b]! += x[a]! * x[b]! * w;
      }
    }
    for (let a = 1; a < k; a++) {
      grad[a]! -= lambda * beta[a]!;
      hess[a]![a]! += lambda;
    }
    const step = solveSystem(hess, grad);
    let maxStep = 0;
    for (let a = 0; a < k; a++) {
      beta[a]! += step[a]!;
      maxStep = Math.max(maxStep, Math.abs(step[a]!));
    }
    if (maxStep < 1e-12) break;
  }
  return beta;
}

/** Brier score of predicted probabilities against 0/1 labels. */
function brier(labels: number[], probs: number[]): number {
  let total = 0;
  for (let i = 0; i < labels.length; i++) total += (probs[i]! - labels[i]!) ** 2;
  return total / labels.length;
}

/** Mann-Whitney AUC; ties count one half. */
function auc(labels: number[], probs: number[]): number {
  let concordant = 0;
  let pairs = 0;
  for (let i = 0; i < labels.length; i++) {
    if (labels[i] !== 1) continue;
    for (let j = 0; j < labels.length; j++) {
      if (labels[j] !== 0) continue;
      pairs++;
      if (probs[i]! > probs[j]!) concordant++;
      else if (probs[i]! === probs[j]!) concordant += 0.5;
    }
  }
  return concordant / pairs;
}

// ---------------------------------------------------------------- category groups

/** The seven category groups the value offsets and peer accounting use. */
const CATEGORY_GROUP: Record<string, string> = {
  Dexs: 'Trading', Derivatives: 'Trading', 'Basis Trading': 'Trading', Options: 'Trading',
  Synthetics: 'Trading', 'Prediction Market': 'Trading', 'Leveraged Farming': 'Trading',
  Farm: 'Trading', 'Liquidity Manager': 'Trading', 'Options Vault': 'Trading',
  Lending: 'Lending/CDP', CDP: 'Lending/CDP', 'CDP Manager': 'Lending/CDP',
  'Uncollateralized Lending': 'Lending/CDP', 'Collateral Markets': 'Lending/CDP',
  'Collateral Management': 'Lending/CDP',
  Yield: 'Yield/Curator', 'Yield Aggregator': 'Yield/Curator', 'Risk Curators': 'Yield/Curator',
  'Onchain Capital Allocator': 'Yield/Curator', Indexes: 'Yield/Curator',
  'Liquid Staking': 'Staking', 'Staking Pool': 'Staking', Restaking: 'Staking',
  'Liquid Restaking': 'Staking', 'Anchor BTC': 'Staking', 'Decentralized BTC': 'Staking',
  'Restaked BTC': 'Staking',
  Bridge: 'Bridge/CEX/Chain', 'Canonical Bridge': 'Bridge/CEX/Chain',
  'Cross Chain Bridge': 'Bridge/CEX/Chain', CEX: 'Bridge/CEX/Chain', Chain: 'Bridge/CEX/Chain',
  RWA: 'RWA/Stable', 'Dual-Token Stablecoin': 'RWA/Stable', 'Stablecoin Wrapper': 'RWA/Stable',
  'Algo-Stables': 'RWA/Stable', 'Stablecoin Issuer': 'RWA/Stable', Payments: 'RWA/Stable',
  CeDeFi: 'RWA/Stable', Insurance: 'RWA/Stable',
};
const GROUPS = ['Bridge/CEX/Chain', 'Lending/CDP', 'Other', 'RWA/Stable', 'Staking', 'Trading', 'Yield/Curator'];
const groupOf = (p: Protocol): string => CATEGORY_GROUP[p.category] ?? 'Other';

// ---------------------------------------------------------------- board eligibility

const EXCLUDED_CATEGORIES = new Set(['Bridge', 'Canonical Bridge', 'CEX', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC']);

/**
 * Why a protocol is kept off the estimate board, or null when it belongs on the board: a recorded
 * token first, then version markers, then categories that never launch a farmable token of their
 * own, then name patterns for wrapped, staked and restaking products.
 */
function exclusionReason(p: Protocol): string | null {
  if (p.symbol !== null) return 'token recorded';
  if (/(-v\d+|-\d+)$/.test(p.slug)) return 'version marker';
  if (EXCLUDED_CATEGORIES.has(p.category)) return `category:${p.category}`;
  if (p.category === 'Cross Chain Bridge' || /restaking/i.test(p.name)) return 'restaking/bridge product';
  if (/wrapped|staked|staking/i.test(p.name)) return 'wrapped/staked/staking word';
  return null;
}

// ---------------------------------------------------------------- factor 1: value if launched

const logTvl = (p: Protocol): number => Math.log(p.tvl_usd);
const logMcap = (p: Protocol): number => Math.log(p.mcap_usd as number);
const VALUE_FEATURES: Array<(p: Protocol) => number> = [() => 1, logTvl];
/** Group offsets are shrunk by n/(n+SHRINK_K): small groups borrow the global fit. */
const SHRINK_K = 5;

interface ValueModel {
  intercept: number;
  logTvlCoef: number;
  offsets: Record<string, number>;
  summary: Record<string, unknown>;
}

/** Fit log mcap ~ log TVL on the given peers, then shrunk group offsets on the residuals. */
function fitValue(peers: Protocol[]): { intercept: number; logTvlCoef: number; offsets: Record<string, number> } {
  const [intercept, logTvlCoef] = fitOls(peers, VALUE_FEATURES, logMcap) as [number, number];
  const offsets: Record<string, number> = {};
  for (const group of GROUPS) {
    const residuals = peers
      .filter((p) => groupOf(p) === group)
      .map((p) => logMcap(p) - (intercept + logTvlCoef * logTvl(p)));
    offsets[group] = residuals.length === 0 ? 0 : residuals.reduce((a, b) => a + b, 0) / (residuals.length + SHRINK_K);
  }
  return { intercept, logTvlCoef, offsets };
}

const valueIfLaunched = (
  fit: { intercept: number; logTvlCoef: number; offsets: Record<string, number> },
  p: Protocol,
  useOffset = true,
): number => Math.exp(fit.intercept + fit.logTvlCoef * logTvl(p) + (useOffset ? fit.offsets[groupOf(p)]! : 0));

/** Dated rows in listing order (slug breaks ties), split oldest 70% train / newest 30% test. */
function walkForwardSplit(rows: Protocol[]): { train: Protocol[]; test: Protocol[] } {
  const dated = rows
    .filter((p) => p.listed_at !== null)
    .sort((a, b) => (a.listed_at! < b.listed_at! ? -1 : a.listed_at! > b.listed_at! ? 1 : a.slug < b.slug ? -1 : 1));
  const trainCount = Math.floor(dated.length * 0.7);
  return { train: dated.slice(0, trainCount), test: dated.slice(trainCount) };
}

function buildValueModel(snapshot: Snapshot): { peers: Protocol[]; model: ValueModel } {
  // Peer set: a token is recorded and a positive market cap is reported (mcap 0 / -1 in the
  // snapshot are "not reported" sentinels, so those protocols cannot calibrate value).
  const peers = snapshot.protocols.filter((p) => p.symbol !== null && (p.mcap_usd as number) > 0 && p.tvl_usd > 0);
  const fit = fitValue(peers);

  const split = walkForwardSplit(peers);
  const trainFit = fitValue(split.train);
  const score = (useOffset: boolean) => {
    const ratios = split.test.map((p) => valueIfLaunched(trainFit, p, useOffset) / (p.mcap_usd as number));
    const logErrors = split.test.map((p) => Math.log(valueIfLaunched(trainFit, p, useOffset)) - logMcap(p));
    return {
      median_ratio: round4(median(ratios)),
      log_rmse: round4(Math.sqrt(logErrors.reduce((sum, e) => sum + e * e, 0) / logErrors.length)),
      mean_abs_log_error: round4(logErrors.reduce((sum, e) => sum + Math.abs(e), 0) / logErrors.length),
    };
  };

  const ratioStats = (rows: Protocol[]) => {
    const ratios = rows.map((p) => (p.mcap_usd as number) / p.tvl_usd);
    return {
      n: rows.length,
      p25: round4(quantile(ratios, 0.25)),
      median: round4(median(ratios)),
      p75: round4(quantile(ratios, 0.75)),
    };
  };

  return {
    peers,
    model: {
      ...fit,
      summary: {
        formula: 'value_if_launched = exp(intercept + coef * ln(TVL)) * exp(group_offset)',
        peer_count: peers.length,
        peer_definition: 'token recorded (symbol present) and positive market cap reported',
        intercept: round6(fit.intercept),
        log_tvl_coef: round6(fit.logTvlCoef),
        shrink_k: SHRINK_K,
        group_offsets: GROUPS.map((group) => ({
          group,
          peers: peers.filter((p) => groupOf(p) === group).length,
          offset_log: round4(fit.offsets[group]!),
          factor: round4(Math.exp(fit.offsets[group]!)),
        })),
        peer_mcap_tvl_ratio: {
          overall: ratioStats(peers),
          by_group: GROUPS.map((group) => ({ group, ...ratioStats(peers.filter((p) => groupOf(p) === group)) })),
        },
        walk_forward: {
          split: 'dated peers by listed_at, oldest 70% train / newest 30% test',
          train_count: split.train.length,
          test_count: split.test.length,
          with_group_offset: score(true),
          without_group_offset: score(false),
        },
      },
    },
  };
}

// ---------------------------------------------------------------- factor 2: launch odds

const ODDS_LAMBDA = 2;
const hasToken = (p: Protocol): number => (p.symbol !== null ? 1 : 0);

/**
 * Odds features built from the rows a fit may see (imputation medians and the category set come
 * from those rows): intercept, ln(TVL/floor), 7d change clipped to +/-60% and scaled by 50,
 * age in years capped at 10 and scaled by 3, missing-listed and missing-change indicators, then
 * one dummy per category except the first alphabetically.
 */
function oddsFeatures(rows: Protocol[], asOfMs: number, floorUsd: number): Array<(p: Protocol) => number> {
  const ageYears = (p: Protocol): number | null => {
    const days = ageInDays(p.listed_at, asOfMs);
    return days === null ? null : days / 365.25;
  };
  const ageCentre = median(rows.map(ageYears).filter((a): a is number => a !== null));
  const changeCentre = median(rows.filter((p) => p.change_7d !== null).map((p) => p.change_7d as number));
  const categories = [...new Set(rows.map((p) => p.category))].sort();
  return [
    () => 1,
    (p) => Math.log(p.tvl_usd / floorUsd),
    (p) => clamp(p.change_7d === null ? changeCentre : p.change_7d, -60, 60) / 50,
    (p) => Math.min(ageYears(p) ?? ageCentre, 10) / 3,
    (p) => (p.listed_at === null ? 1 : 0),
    (p) => (p.change_7d === null ? 1 : 0),
    ...categories.slice(1).map((c) => (p: Protocol) => (p.category === c ? 1 : 0)),
  ];
}

interface OddsModel {
  /** Fitted probability that a token is recorded, for any protocol. */
  oddsOf: (p: Protocol) => number;
  summary: Record<string, unknown>;
}

function buildOddsModel(snapshot: Snapshot, asOfMs: number): OddsModel {
  const universe = snapshot.protocols.filter((p) => p.tvl_usd >= snapshot.floor_usd);
  const labels = universe.map(hasToken);
  const baseRate = labels.reduce((a, b) => a + b, 0) / labels.length;

  const fitOn = (rows: Protocol[]) => {
    const features = oddsFeatures(rows, asOfMs, snapshot.floor_usd);
    const beta = fitLogistic(rows, features, hasToken, ODDS_LAMBDA);
    return (p: Protocol) => sigmoid(predict(beta, features, p));
  };

  // Walk-forward: oldest 70% of dated protocols train, newest 30% test; base rate from train.
  const split = walkForwardSplit(universe);
  const wfOdds = fitOn(split.train);
  const wfLabels = split.test.map(hasToken);
  const wfProbs = split.test.map(wfOdds);
  const wfTrainRate = split.train.reduce((sum, p) => sum + hasToken(p), 0) / split.train.length;

  // Deterministic 5-fold: slug-sorted universe, fold = index mod 5, every row scored held-out.
  const slugSorted = [...universe].sort((a, b) => (a.slug < b.slug ? -1 : 1));
  const foldProbs = new Map<string, number>();
  for (let fold = 0; fold < 5; fold++) {
    const train = slugSorted.filter((_, i) => i % 5 !== fold);
    const test = slugSorted.filter((_, i) => i % 5 === fold);
    const odds = fitOn(train);
    for (const p of test) foldProbs.set(p.slug, odds(p));
  }
  const foldLabels = slugSorted.map(hasToken);
  const foldProbList = slugSorted.map((p) => foldProbs.get(p.slug)!);

  const fullFeatures = oddsFeatures(universe, asOfMs, snapshot.floor_usd);
  const fullBeta = fitLogistic(universe, fullFeatures, hasToken, ODDS_LAMBDA);
  const categories = [...new Set(universe.map((p) => p.category))].sort();

  return {
    oddsOf: (p) => sigmoid(predict(fullBeta, fullFeatures, p)),
    summary: {
      formula: 'odds = sigmoid(b0 + b1*ln(TVL/floor) + b2*clip(change_7d)/50 + b3*min(age_years,10)/3 + missing indicators + category dummies)',
      universe: 'protocols at or above the snapshot floor',
      universe_count: universe.length,
      token_recorded_count: labels.reduce((a, b) => a + b, 0),
      pre_token_count: labels.length - labels.reduce((a, b) => a + b, 0),
      base_rate: round4(baseRate),
      lambda: ODDS_LAMBDA,
      coefficients: {
        intercept: round4(fullBeta[0]!),
        log_tvl_over_floor: round4(fullBeta[1]!),
        change_7d_clipped: round4(fullBeta[2]!),
        age_years: round4(fullBeta[3]!),
        listed_missing: round4(fullBeta[4]!),
        change_missing: round4(fullBeta[5]!),
      },
      category_effects: categories.map((category, i) => ({
        category,
        effect: i === 0 ? 0 : round4(fullBeta[5 + i]!),
        reference: i === 0,
      })),
      walk_forward: {
        split: 'dated protocols by listed_at, oldest 70% train / newest 30% test',
        train_count: split.train.length,
        test_count: split.test.length,
        test_base_rate: round4(wfLabels.reduce((a, b) => a + b, 0) / wfLabels.length),
        brier: round4(brier(wfLabels, wfProbs)),
        base_rate_brier: round4(brier(wfLabels, wfLabels.map(() => wfTrainRate))),
        auc: round4(auc(wfLabels, wfProbs)),
        base_rate_auc: 0.5,
      },
      five_fold: {
        split: 'slug-sorted universe, fold = index mod 5',
        brier: round4(brier(foldLabels, foldProbList)),
        base_rate_brier: round4(brier(foldLabels, foldLabels.map(() => baseRate))),
        auc: round4(auc(foldLabels, foldProbList)),
        base_rate_auc: 0.5,
      },
      note: 'Odds estimate P(a token is recorded) from snapshot features; they are not a promise that a token will launch, and no launch date is implied.',
    },
  };
}

// ---------------------------------------------------------------- farm plans

/** Per-action gas ranges in USD by chain; chains not listed use the default range. */
const GAS_RANGES: Record<string, [number, number]> = {
  Ethereum: [8, 18],
  Solana: [0.01, 0.3],
  Op_Bnb: [0.05, 0.8],
  Arbitrum: [0.1, 1.5],
  Base: [0.1, 1.5],
  Ink: [0.1, 1.5],
  Linea: [0.1, 1.5],
  Mantle: [0.1, 1.5],
  Optimism: [0.1, 1.5],
  Polygon: [0.1, 1.5],
  'zkSync Era': [0.1, 1.5],
};
const DEFAULT_GAS: [number, number] = [0.1, 2];

/** Working capital by chain: the amount a plan commits on that chain. */
const CHAIN_CAPITAL: Record<string, number> = { Ethereum: 2000, Solana: 500, Op_Bnb: 750 };
const DEFAULT_CAPITAL = 1000;

const gasRange = (chain: string): [number, number] => GAS_RANGES[chain] ?? DEFAULT_GAS;
const chainCapital = (chain: string): number => CHAIN_CAPITAL[chain] ?? DEFAULT_CAPITAL;

/** The plan's chain: the cheapest working capital among the protocol's chains, ties broken by name. */
function planChain(chains: string[]): string {
  return [...chains].sort((a, b) => chainCapital(a) - chainCapital(b) || (a < b ? -1 : a > b ? 1 : 0))[0]!;
}

/** Hold length by listing age: established protocols need a month, younger ones longer to count. */
function holdDays(ageDays: number | null): number {
  if (ageDays === null) return 60;
  if (ageDays >= 365) return 30;
  if (ageDays >= 180) return 45;
  return 60;
}

interface PlanTemplate {
  enter: (name: string, capital: number, chain: string) => string;
  act: (name: string) => string;
  exit: (name: string) => string;
}

const VAULT_PLAN: PlanTemplate = {
  enter: (name, capital, chain) => `Deposit $${capital} into a supported ${name} vault on ${chain}, review its strategy, and save the share receipt.`,
  act: (name) => `Review ${name}'s vault allocation and performance panel, rebalance only if supported, and save the activity receipt.`,
  exit: (name) => `Check ${name}'s vault withdrawal terms, redeem a small test amount, then withdraw remaining shares and save receipts.`,
};
const SUPPLY_PLAN: PlanTemplate = {
  enter: (name, capital, chain) => `Supply $${capital} of a supported asset to ${name} on ${chain}, check the displayed health factor, and save the receipt.`,
  act: (name) => `Review ${name}'s collateral and health factor, make one small supported supply or repayment, and save the receipt.`,
  exit: (name) => `Repay any borrow in ${name}, verify zero debt in the account view, then withdraw collateral and save both receipts.`,
};
const LIQUIDITY_PLAN: PlanTemplate = {
  enter: (name, capital, chain) => `Add $${capital} of two supported assets to a liquid ${name} pool on ${chain} and save the liquidity receipt.`,
  act: (name) => `Make one small swap through ${name}, check the fee tier and pool balance, then save the transaction receipt.`,
  exit: (name) => `Remove liquidity from ${name} after checking the pool fee and position balance, then save the withdrawal receipt.`,
};
const PREDICTION_PLAN: PlanTemplate = {
  enter: (name, capital) => `Fund $${capital} on ${name}, enter a small position in a liquid market, then record the transaction.`,
  act: (name) => `Review active markets on ${name}, place and close one small position in a liquid market, and save both receipts.`,
  exit: (name) => `Check the market settlement status in ${name}, close or redeem settled positions, and save the final account record.`,
};
const RESTAKING_PLAN: PlanTemplate = {
  enter: (name, capital, chain) => `Stake $${capital} of the chain's staking asset through ${name} on ${chain} and save the restaking receipt.`,
  act: (name) => `Review ${name}'s operator and delegation status, compound or restake only if supported, and save the new receipt.`,
  exit: (name) => `Review ${name}'s withdrawal queue and unbonding terms, then request exit through its own app and retain the receipt.`,
};
const STABLE_PLAN: PlanTemplate = {
  enter: (name, capital, chain) => `Mint or deposit $${capital} of the stable asset through ${name} on ${chain}, then save the transaction receipt.`,
  act: (name) => `Check ${name}'s peg and reserve panel, then make one small eligible mint, redeem, or deposit action and save its receipt.`,
  exit: (name) => `Check ${name}'s published redemption terms and redeem a small test amount through its own app before withdrawing the rest.`,
};
const STAKING_PLAN: PlanTemplate = {
  enter: (name, capital, chain) => `Delegate $${capital} of the supported network asset through ${name} on ${chain} and save the delegation receipt.`,
  act: (name) => `Check ${name}'s validator status, claim available rewards if supported, and save the reward transaction receipt.`,
  exit: (name) => `Check ${name}'s unbonding period, undelegate through its own app, and save the request and completion receipts.`,
};
const GENERIC_PLAN: PlanTemplate = {
  enter: (name, capital, chain) => `Fund $${capital} in ${name} on ${chain}, complete one supported core app action, and save the transaction receipt.`,
  act: (name) => `Open ${name}'s activity panel, complete one different supported core action, and save the transaction receipt.`,
  exit: (name) => `Review ${name}'s open positions and published exit terms, close the position in its own app, and save the receipt.`,
};

const CATEGORY_PLANS: Record<string, PlanTemplate> = {
  'Risk Curators': VAULT_PLAN,
  'Onchain Capital Allocator': VAULT_PLAN,
  'Yield Aggregator': VAULT_PLAN,
  Yield: VAULT_PLAN,
  CDP: SUPPLY_PLAN,
  'CDP Manager': SUPPLY_PLAN,
  'Collateral Markets': SUPPLY_PLAN,
  Lending: SUPPLY_PLAN,
  'Uncollateralized Lending': SUPPLY_PLAN,
  Dexs: LIQUIDITY_PLAN,
  Indexes: LIQUIDITY_PLAN,
  'Prediction Market': PREDICTION_PLAN,
  Restaking: RESTAKING_PLAN,
  'Stablecoin Wrapper': STABLE_PLAN,
  'Dual-Token Stablecoin': STABLE_PLAN,
  'Staking Pool': STAKING_PLAN,
};

const fmtUsd = (x: number): string => `$${Math.round(x).toLocaleString('en-US')}`;

/** The five-step plan for one protocol, with per-step gas, capital charge and time accounting. */
function farmPlan(p: Protocol, ageDays: number | null): { steps: FarmStep[]; totals: Omit<FarmTotals, 'breakeven_low' | 'breakeven_high'> } {
  const chain = planChain(p.chains);
  const [gasLow, gasHigh] = gasRange(chain);
  const gasMid = (gasLow + gasHigh) / 2;
  const capital = chainCapital(chain);
  const days = holdDays(ageDays);
  const template = CATEGORY_PLANS[p.category] ?? GENERIC_PLAN;
  const changeNote = p.change_7d === null ? '7d change not reported' : `7d change ${p.change_7d >= 0 ? '+' : ''}${p.change_7d.toFixed(1)}%`;
  const steps: FarmStep[] = [
    {
      text: `Create a separate wallet for ${p.name}, write its recovery phrase offline, and fund only the $${capital} this plan commits on ${chain}.`,
      cost: 'Cost: $0; no on-chain action.',
      time: 'Time: 5 minutes.',
      capital_usd: 0, gas_usd: 0, times_per_month: 1, minutes: 5, days: 0, gas_low_usd: 0, gas_high_usd: 0,
    },
    {
      text: template.enter(p.name, capital, chain),
      cost: `Cost: $${capital} capital at risk; ${chain} gas estimate: $${gasLow}-$${gasHigh}.`,
      time: 'Time: about 15 minutes.',
      capital_usd: capital, gas_usd: gasMid, times_per_month: 1, minutes: 15, days: 0, gas_low_usd: gasLow, gas_high_usd: gasHigh,
    },
    {
      text: template.act(p.name),
      cost: `Cost: ${chain} gas estimate: $${gasLow}-$${gasHigh} per action, four actions budgeted.`,
      time: 'Time: about 10 minutes weekly.',
      capital_usd: 0, gas_usd: gasMid, times_per_month: 4, minutes: 10, days: 0, gas_low_usd: gasLow * 4, gas_high_usd: gasHigh * 4,
    },
    {
      text: `Hold the ${p.name} position for ${days} days, checking its page weekly (snapshot TVL ${fmtUsd(p.tvl_usd)}, ${changeNote}); exit early only if its published risk controls require it.`,
      cost: `Cost: $${capital} stays committed; capital charge at 4%/yr for ${days} days is $${(capital * 0.04 * days / 365.25).toFixed(2)}; no extra gas to check.`,
      time: `Time: ${days} days elapsed, about 5 minutes per weekly check.`,
      capital_usd: 0, gas_usd: 0, times_per_month: 1, minutes: 5, days, gas_low_usd: 0, gas_high_usd: 0,
    },
    {
      text: template.exit(p.name),
      cost: `Cost: ${chain} gas estimate: $${gasLow}-$${gasHigh} for an on-chain exit; verify the app's displayed fee first.`,
      time: 'Time: about 10 minutes.',
      capital_usd: 0, gas_usd: gasMid, times_per_month: 1, minutes: 10, days: 0, gas_low_usd: gasLow, gas_high_usd: gasHigh,
    },
  ];
  const gasLowTotal = steps.reduce((sum, s) => sum + s.gas_low_usd, 0);
  const gasHighTotal = steps.reduce((sum, s) => sum + s.gas_high_usd, 0);
  const capitalCost = capital * 0.04 * days / 365.25;
  const minutes = steps.reduce((sum, s) => sum + s.minutes * s.times_per_month, 0);
  return {
    steps,
    totals: {
      capital_usd: capital,
      gas_low_usd: gasLowTotal,
      gas_high_usd: gasHighTotal,
      capital_cost_usd: capitalCost,
      total_cost_low_usd: round2(capitalCost + gasLowTotal),
      total_cost_high_usd: round2(capitalCost + gasHighTotal),
      hours: minutes / 60,
      days,
    },
  };
}

// ---------------------------------------------------------------- the radar

export interface Radar {
  as_of: string;
  source: string;
  floor_usd: number;
  model_version: string;
  watchlist_size: number;
  watchlist_covered: number;
  board_size: number;
  universe: Record<string, unknown>;
  value_model: Record<string, unknown>;
  token_odds_model: Record<string, unknown>;
  validation: Record<string, unknown>;
  already_live: Array<Record<string, unknown>>;
  protocol_statuses: Array<Record<string, unknown>>;
  exclusion_counts: Record<string, number>;
  rows: BoardRow[];
  early_size: number;
  live_size: number;
}

export const VERDICT_RULE =
  'SKIP if 7d change < -10%, implied value < $1M, or high cost > 10% of capital; ' +
  'FARM if 7d change >= 0%, implied value >= $5M, and high cost <= 2% of capital; otherwise THIN.';
const ODDS_BASIS = 'P(token recorded) from the ridge logistic model; multiplied into value, not shown as decoration.';

/** Build the ranked two-factor board and the full radar data the dashboard renders. */
export function buildRadar(snapshot: Snapshot): { board: BoardRow[]; radar: Radar } {
  const asOfMs = Date.parse(`${snapshot.as_of}T00:00:00Z`);
  const { peers, model: valueModel } = buildValueModel(snapshot);
  const oddsModel = buildOddsModel(snapshot, asOfMs);
  const tokenProtocols = snapshot.protocols.filter((p) => p.symbol !== null);

  const universe: Record<string, unknown> = {
    total_protocols: snapshot.protocols.length,
    token_recorded: tokenProtocols.length,
    pre_token: snapshot.protocols.length - tokenProtocols.length,
    mcap_peers: peers.length,
    token_without_usable_mcap: tokenProtocols.length - peers.length,
    at_or_above_floor: snapshot.protocols.filter((p) => p.tvl_usd >= snapshot.floor_usd).length,
    pre_token_at_or_above_floor: snapshot.protocols.filter((p) => p.symbol === null && p.tvl_usd >= snapshot.floor_usd).length,
    floor_usd: snapshot.floor_usd,
    watchlist: snapshot.watchlist.length,
    accounting: `${snapshot.protocols.length} protocols = ${tokenProtocols.length} token recorded + ${snapshot.protocols.length - tokenProtocols.length} pre-token; ` +
      `${tokenProtocols.length} token recorded = ${peers.length} with positive market cap (value peers) + ${tokenProtocols.length - peers.length} without a usable market cap.`,
  };

  const alreadyLive: Array<Record<string, unknown>> = [];
  const exclusionCounts: Record<string, number> = {};
  const boardProtocols: Protocol[] = [];
  const reasonBySlug = new Map<string, string>();
  for (const p of snapshot.protocols) {
    const reason = exclusionReason(p);
    if (reason === null) {
      boardProtocols.push(p);
      continue;
    }
    exclusionCounts[reason] = (exclusionCounts[reason] ?? 0) + 1;
    reasonBySlug.set(p.slug, reason);
    if (reason === 'token recorded') {
      alreadyLive.push({
        slug: p.slug, name: p.name, category: p.category, group: groupOf(p), chains: p.chains,
        tvl_usd: p.tvl_usd, mcap_usd: p.mcap_usd, symbol: p.symbol, gecko_id: p.gecko_id,
        mcap_tvl_ratio: (p.mcap_usd as number) > 0 ? round4((p.mcap_usd as number) / p.tvl_usd) : null,
      });
    }
  }
  alreadyLive.sort((a, b) => (b.tvl_usd as number) - (a.tvl_usd as number));

  const rows: BoardRow[] = [];
  const statusBySlug = new Map<string, { status: string; reason: string }>();
  for (const p of boardProtocols) {
    const age = ageInDays(p.listed_at, asOfMs);
    const group = groupOf(p);
    const value = valueIfLaunched(valueModel, p);
    const odds = oddsModel.oddsOf(p);
    const implied = Math.round(value * odds);
    const plan = farmPlan(p, age);
    const totals: FarmTotals = {
      ...plan.totals,
      breakeven_low: plan.totals.total_cost_low_usd / implied,
      breakeven_high: plan.totals.total_cost_high_usd / implied,
    };
    let verdict = 'THIN';
    if ((p.change_7d !== null && p.change_7d < -10) || implied < 1_000_000 || totals.total_cost_high_usd > 0.1 * totals.capital_usd) {
      verdict = 'SKIP';
    } else if (p.change_7d !== null && p.change_7d >= 0 && implied >= 5_000_000 && totals.total_cost_high_usd <= 0.02 * totals.capital_usd) {
      verdict = 'FARM';
    }
    const reason = `${verdict} by the stated rule: 7d change ${p.change_7d === null ? 'n/a' : `${p.change_7d.toFixed(1)}%`}, implied ${fmtUsd(implied)}, high cost $${totals.total_cost_high_usd.toFixed(2)} on $${totals.capital_usd} capital.`;
    // Three recorded-token peers closest in log TVL, with their recorded outcome.
    const nearest = tokenProtocols
      .filter((q) => q.slug !== p.slug)
      .map((q) => ({ q, distance: Math.abs(Math.log(q.tvl_usd) - Math.log(p.tvl_usd)) }))
      .sort((a, b) => a.distance - b.distance || (a.q.slug < b.q.slug ? -1 : 1))
      .slice(0, 3)
      .map(({ q }) => ({
        slug: q.slug,
        name: q.name,
        category: q.category,
        tvl_usd: q.tvl_usd,
        symbol: q.symbol,
        mcap_usd: q.mcap_usd,
        mcap_tvl_ratio: (q.mcap_usd as number) > 0 ? round4((q.mcap_usd as number) / q.tvl_usd) : null,
        outcome: (q.mcap_usd as number) > 0
          ? `Token recorded (${q.symbol}); market cap ${fmtUsd(q.mcap_usd as number)} = ${((q.mcap_usd as number) / q.tvl_usd).toFixed(2)}x TVL`
          : `Token recorded (${q.symbol}); no usable market cap reported`,
      }));
    rows.push({
      rank: 0,
      slug: p.slug,
      name: p.name,
      category: p.category,
      group,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      change_7d: p.change_7d,
      mcap_usd: p.mcap_usd,
      listed_at: p.listed_at,
      gecko_id: p.gecko_id,
      symbol: p.symbol,
      farm_verdict: verdict,
      farm_reason: reason,
      age_days: age,
      years_listed: age === null ? null : round2(age / 365.25),
      value_if_launched_usd: Math.round(value),
      token_odds: round6(odds),
      token_odds_multiplier: round6(odds),
      token_odds_basis: ODDS_BASIS,
      implied_value_usd: implied,
      valuation_basis:
        `implied = value_if_launched x odds = ${fmtUsd(value)} x ${odds.toFixed(3)} = ${fmtUsd(implied)}; ` +
        `value from exp(${round4(valueModel.intercept)} + ${round4(valueModel.logTvlCoef)}*ln(TVL ${fmtUsd(p.tvl_usd)})) x ${Math.exp(valueModel.offsets[group]!).toFixed(3)} (${group} group offset).`,
      farm_steps_detail: plan.steps,
      farm_steps: plan.steps.map((s) => `${s.text} ${s.cost} ${s.time}`),
      farm_totals: totals,
      factor_details: {
        value_if_launched_usd: value,
        group,
        group_offset_log: round4(valueModel.offsets[group]!),
        group_factor: round4(Math.exp(valueModel.offsets[group]!)),
        odds,
        implied_value_usd: implied,
        formula: 'implied = value_if_launched x odds',
      },
      nearest_token_peers: nearest,
    });
    statusBySlug.set(p.slug, { status: `${verdict}; pre-token board row`, reason });
  }

  rows.sort((a, b) => b.implied_value_usd - a.implied_value_usd || (a.slug < b.slug ? -1 : 1));
  rows.forEach((row, i) => {
    row.rank = i + 1;
  });

  const statuses = snapshot.protocols.map((p) => {
    const boardStatus = statusBySlug.get(p.slug);
    if (boardStatus !== undefined) return { slug: p.slug, name: p.name, status: boardStatus.status, reason: boardStatus.reason };
    const reason = reasonBySlug.get(p.slug)!;
    return {
      slug: p.slug,
      name: p.name,
      status: reason === 'token recorded' ? 'token recorded; in the separate live table, not ranked' : 'excluded from board',
      reason,
    };
  });

  const valueWf = (valueModel.summary.walk_forward as Record<string, unknown>).with_group_offset as Record<string, number>;
  const oddsWf = oddsModel.summary.walk_forward as Record<string, number>;
  const oddsFold = oddsModel.summary.five_fold as Record<string, number>;
  const radar: Radar = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model_version: 'two-factor-6',
    watchlist_size: snapshot.watchlist.length,
    watchlist_covered: snapshot.watchlist.filter((slug) => statusBySlug.has(slug)).length,
    board_size: rows.length,
    universe,
    value_model: valueModel.summary,
    token_odds_model: oddsModel.summary,
    validation: {
      value_walk_forward_median_ratio: valueWf.median_ratio,
      value_walk_forward_log_rmse: valueWf.log_rmse,
      odds_walk_forward_brier: oddsWf.brier,
      odds_walk_forward_base_rate_brier: oddsWf.base_rate_brier,
      odds_walk_forward_auc: oddsWf.auc,
      odds_five_fold_brier: oddsFold.brier,
      odds_five_fold_base_rate_brier: oddsFold.base_rate_brier,
      odds_five_fold_auc: oddsFold.auc,
      verdict_rule: VERDICT_RULE,
    },
    already_live: alreadyLive,
    protocol_statuses: statuses,
    exclusion_counts: exclusionCounts,
    rows,
    early_size: rows.length,
    live_size: alreadyLive.length,
  };
  return { board: rows, radar };
}

/** Why the gate refuses this board, or null when the board is fit to hand in. */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  const onBoard = new Set(board.map((row) => row.slug));
  const missing = snapshot.watchlist.filter((slug) => !onBoard.has(slug));
  if (missing.length > 0) return `watchlist protocols missing from the board: ${missing.join(', ')}`;
  if (board.length < 100 || board.length > 4000) return `board has ${board.length} rows, outside 100-4000`;
  for (let i = 0; i < board.length; i++) {
    const row = board[i]!;
    if (row.rank !== i + 1) return `row ${row.slug} has rank ${row.rank}, expected ${i + 1}`;
    if (!(row.implied_value_usd > 0) || row.implied_value_usd > 1e14) return `row ${row.slug} implied value out of range`;
    if (i > 0 && board[i - 1]!.implied_value_usd < row.implied_value_usd) return 'board is not sorted by implied value descending';
    if (row.farm_steps.length < 3 || row.farm_steps.length > 12) return `row ${row.slug} farm_steps count out of range`;
    for (const step of row.farm_steps) {
      if (step.length < 20 || step.length > 600) return `row ${row.slug} farm step length ${step.length} out of range`;
    }
    if (!(row.token_odds > 0 && row.token_odds < 1)) return `row ${row.slug} odds out of (0,1)`;
    if (Math.round((row.factor_details.value_if_launched_usd as number) * row.token_odds) !== row.implied_value_usd &&
        Math.abs(Math.round((row.factor_details.value_if_launched_usd as number) * (row.factor_details.odds as number)) - row.implied_value_usd) > 1) {
      return `row ${row.slug} implied != value x odds`;
    }
  }
  return null;
}

/** The dashboard's data file: the radar as one window.RADAR assignment. */
export function dataScript(radar: Radar): string {
  const data = {
    as_of: radar.as_of,
    source: radar.source,
    floor_usd: radar.floor_usd,
    model_version: radar.model_version,
    watchlist_size: radar.watchlist_size,
    watchlist_covered: radar.watchlist_covered,
    board_size: radar.board_size,
    universe: radar.universe,
    value_model: radar.value_model,
    token_odds_model: radar.token_odds_model,
    validation: radar.validation,
    already_live: radar.already_live,
    protocol_statuses: radar.protocol_statuses,
    exclusion_counts: radar.exclusion_counts,
    rows: radar.rows,
  };
  return `window.RADAR=${JSON.stringify(data)};\n`;
}
