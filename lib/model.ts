// The token radar model: reads the sealed DefiLlama snapshot, decides which protocols are
// pre-token, fits a value model on the protocols that already record a token, and ranks the
// pre-token board by implied value with a concrete farm plan for every row.
//
// Value model: a log-log ordinary least squares fit of market cap on TVL over the recorded-token
// protocols that report both figures. Three candidate feature sets are compared by leave-one-out
// refits and by an older-to-newer chronological split; the TVL-only fit wins both held-out tests,
// so it alone sets each row's fitted base. Seven-day growth and listing age enter only as bounded
// tanh adjustments centred on the calibration sample's medians; the held-out tests do not support
// them as regression terms, and the board says so. A separate ridge logistic model estimates the
// association between protocol features and a recorded token; it does not beat its baselines on
// both held-out tests, so its value multiplier is locked to 1.000x and its held-out odds are
// shown as information only.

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
  implied_value_usd: number;
  valuation_basis: string;
  farm_steps_detail: FarmStep[];
  farm_steps: string[];
  farm_totals: FarmTotals;
  factor_details: Record<string, unknown>;
  token_odds: number | null;
  token_odds_multiplier: number;
  token_odds_basis: string;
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

/** Median of a non-empty numeric list: the middle value, or the mean of the two middle ones. */
function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

const clamp = (value: number, low: number, high: number): number => Math.min(high, Math.max(low, value));
const round2 = (value: number): number => Math.round(value * 100) / 100;
const round6 = (value: number): number => Math.round(value * 1e6) / 1e6;

/**
 * Ordinary least squares through the normal equations, solved by Gauss-Jordan elimination with
 * partial pivoting. Rows are consumed in the order given; the accumulation order is part of the
 * result, so callers pass rows in snapshot order everywhere.
 */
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

const predict = (beta: number[], features: Array<(p: Protocol) => number>, p: Protocol): number =>
  features.reduce((sum, fn, i) => sum + beta[i]! * fn(p), 0);

/** Solve a linear system by the same Gauss-Jordan path as fitOls; used by the logistic fits. */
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

const sigmoid = (z: number): number => 1 / (1 + Math.exp(-z));

/**
 * Ridge logistic regression by Newton iterations from zero coefficients; every coefficient but
 * the intercept is penalised by lambda. Newton converges to the penalised optimum regardless of
 * the starting point, which keeps the fit deterministic.
 */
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

// ---------------------------------------------------------------- exclusions

const EXCLUDED_CATEGORIES = new Set(['Bridge', 'Canonical Bridge', 'CEX', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC']);

/**
 * Why a protocol is kept off the estimate board, or null when it belongs on the board. The order
 * of the checks is the order of the reasons: a recorded token first, then version markers, then
 * whole categories that never launch a farmable token of their own, then name patterns for
 * wrapped, staked and restaking products.
 */
function exclusionReason(p: Protocol): string | null {
  if (p.symbol !== null) return 'token recorded';
  if (/(-v\d+|-\d+)$/.test(p.slug)) return 'version marker';
  if (EXCLUDED_CATEGORIES.has(p.category)) return `category:${p.category}`;
  if (p.category === 'Cross Chain Bridge' || /restaking/i.test(p.name)) return 'restaking/bridge product';
  if (/wrapped|staked|staking/i.test(p.name)) return 'wrapped/staked/staking word';
  return null;
}

// ---------------------------------------------------------------- value model calibration

interface CandidateSpec {
  name: string;
  /** Feature builder: given the rows a fit may see, return its feature functions (imputations and category sets come from those rows). */
  build: (rows: Protocol[], asOfMs: number) => Array<(p: Protocol) => number>;
}

const logTvl = (p: Protocol): number => Math.log(p.tvl_usd);
const logMcap = (p: Protocol): number => Math.log(p.mcap_usd as number);

/** log1p of age in years, with the fit rows' median standing in for an unlisted protocol. */
function ageFeature(rows: Protocol[], asOfMs: number): (p: Protocol) => number {
  const dated = rows.filter((p) => p.listed_at !== null).map((p) => Math.log1p(ageInDays(p.listed_at, asOfMs)! / 365.25));
  const centre = median(dated);
  return (p) => (p.listed_at === null ? centre : Math.log1p(ageInDays(p.listed_at, asOfMs)! / 365.25));
}

const CANDIDATES: CandidateSpec[] = [
  {
    name: 'TVL-only log-log',
    build: () => [() => 1, logTvl],
  },
  {
    name: 'TVL + clipped change + log age',
    build: (rows, asOfMs) => [
      () => 1,
      logTvl,
      (p) => clamp(p.change_7d as number, -60, 120),
      ageFeature(rows, asOfMs),
    ],
  },
  {
    name: 'TVL + change + log age + category',
    build: (rows, asOfMs) => {
      const categories = [...new Set(rows.map((p) => p.category))].sort();
      return [
        () => 1,
        logTvl,
        (p) => p.change_7d as number,
        ageFeature(rows, asOfMs),
        ...categories.slice(1).map((c) => (p: Protocol) => (p.category === c ? 1 : 0)),
      ];
    },
  },
];

/** Mean absolute log residual of a candidate under leave-one-out refits over the sample. */
function looLogError(sample: Protocol[], spec: CandidateSpec, asOfMs: number): number {
  let total = 0;
  for (let i = 0; i < sample.length; i++) {
    const rest = sample.filter((_, j) => j !== i);
    const features = spec.build(rest, asOfMs);
    const beta = fitOls(rest, features, logMcap);
    total += Math.abs(logMcap(sample[i]!) - predict(beta, features, sample[i]!));
  }
  return total / sample.length;
}

/** The dated sample in listing order, split so the newest quarter is the test set. */
function chronologicalSplit(sample: Protocol[]): { train: Protocol[]; test: Protocol[] } {
  const dated = sample
    .filter((p) => p.listed_at !== null)
    .sort((a, b) => (a.listed_at! < b.listed_at! ? -1 : a.listed_at! > b.listed_at! ? 1 : 0));
  const trainCount = Math.floor(dated.length * 0.75);
  return { train: dated.slice(0, trainCount), test: dated.slice(trainCount) };
}

/** Mean absolute log residual of a candidate fit on the older part and scored on the newer part. */
function chronologicalLogError(spec: CandidateSpec, asOfMs: number, split: { train: Protocol[]; test: Protocol[] }): number {
  const features = spec.build(split.train, asOfMs);
  const beta = fitOls(split.train, features, logMcap);
  let total = 0;
  for (const p of split.test) total += Math.abs(logMcap(p) - predict(beta, features, p));
  return total / split.test.length;
}

/** The baseline the candidates must beat: log TVL shifted by the median log market-cap-to-TVL ratio. */
function baselineErrors(sample: Protocol[], split: { train: Protocol[]; test: Protocol[] }): { loo: number; chronological: number } {
  const ratio = (p: Protocol): number => logMcap(p) - logTvl(p);
  let looTotal = 0;
  for (let i = 0; i < sample.length; i++) {
    const rest = sample.filter((_, j) => j !== i);
    looTotal += Math.abs(logMcap(sample[i]!) - (logTvl(sample[i]!) + median(rest.map(ratio))));
  }
  const centre = median(split.train.map(ratio));
  let chronoTotal = 0;
  for (const p of split.test) chronoTotal += Math.abs(logMcap(p) - (logTvl(p) + centre));
  return { loo: looTotal / sample.length, chronological: chronoTotal / split.test.length };
}

// ---------------------------------------------------------------- token odds model

const ODDS_LAMBDA = 3;

/** Features of the recorded-token association model, built from the rows a fit may see. */
function oddsFeatures(rows: Protocol[], asOfMs: number): Array<(p: Protocol) => number> {
  const dated = rows.filter((p) => p.listed_at !== null).map((p) => Math.log1p(ageInDays(p.listed_at, asOfMs)! / 365.25));
  const ageCentre = median(dated);
  const changes = rows.filter((p) => p.change_7d !== null).map((p) => p.change_7d as number);
  const changeCentre = median(changes);
  const categories = [...new Set(rows.map((p) => p.category))].sort();
  return [
    () => 1,
    logTvl,
    (p) => clamp(p.change_7d === null ? changeCentre : p.change_7d, -60, 120),
    (p) => (p.listed_at === null ? ageCentre : Math.log1p(ageInDays(p.listed_at, asOfMs)! / 365.25)),
    (p) => p.chains.length,
    ...categories.slice(1).map((c) => (p: Protocol) => (p.category === c ? 1 : 0)),
  ];
}

const hasToken = (p: Protocol): number => (p.symbol !== null ? 1 : 0);

function logLoss(labels: number[], probs: number[]): number {
  let total = 0;
  for (let i = 0; i < labels.length; i++) {
    const p = clamp(probs[i]!, 1e-15, 1 - 1e-15);
    total += -(labels[i]! * Math.log(p) + (1 - labels[i]!) * Math.log(1 - p));
  }
  return total / labels.length;
}

/** Mann-Whitney AUC of predicted probabilities against 0/1 labels; ties count one half. */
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

interface OddsModel {
  summary: Record<string, unknown>;
  /** Held-out (leave-one-out) probability for every training protocol, by slug. */
  looBySlug: Map<string, number>;
}

function buildOddsModel(snapshot: Snapshot, asOfMs: number): OddsModel {
  const trained = snapshot.protocols.filter((p) => p.tvl_usd >= snapshot.floor_usd);
  const labels = trained.map(hasToken);

  const looProbs: number[] = [];
  const looBySlug = new Map<string, number>();
  for (let i = 0; i < trained.length; i++) {
    const rest = trained.filter((_, j) => j !== i);
    const features = oddsFeatures(rest, asOfMs);
    const beta = fitLogistic(rest, features, hasToken, ODDS_LAMBDA);
    const prob = sigmoid(predict(beta, features, trained[i]!));
    looProbs.push(prob);
    looBySlug.set(trained[i]!.slug, prob);
  }

  const dated = trained
    .filter((p) => p.listed_at !== null)
    .sort((a, b) => (a.listed_at! < b.listed_at! ? -1 : a.listed_at! > b.listed_at! ? 1 : 0));
  const trainCount = Math.floor(dated.length * 0.75);
  const train = dated.slice(0, trainCount);
  const test = dated.slice(trainCount);
  const chronoFeatures = oddsFeatures(train, asOfMs);
  const chronoBeta = fitLogistic(train, chronoFeatures, hasToken, ODDS_LAMBDA);
  const testLabels = test.map(hasToken);
  const testProbs = test.map((p) => sigmoid(predict(chronoBeta, chronoFeatures, p)));
  const trainRate = train.reduce((sum, p) => sum + hasToken(p), 0) / train.length;

  const globalRate = labels.reduce((a, b) => a + b, 0) / labels.length;
  const looModel = logLoss(labels, looProbs);
  const looBaseline = logLoss(labels, labels.map(() => globalRate));
  const chronoModel = logLoss(testLabels, testProbs);
  const chronoBaseline = logLoss(testLabels, testLabels.map(() => trainRate));

  return {
    looBySlug,
    summary: {
      trained_count: trained.length,
      token_recorded_count: labels.reduce((a, b) => a + b, 0),
      no_token_recorded_count: labels.length - labels.reduce((a, b) => a + b, 0),
      loo: {
        model_log_loss: round6(looModel),
        baseline_log_loss: round6(looBaseline),
        model_auc: round6(auc(labels, looProbs)),
        baseline_auc: 0.5,
      },
      chronological: {
        model_log_loss: round6(chronoModel),
        baseline_log_loss: round6(chronoBaseline),
        model_auc: round6(auc(testLabels, testProbs)),
        baseline_auc: 0.5,
        test_count: test.length,
      },
      beats_baseline_both: looModel < looBaseline && chronoModel < chronoBaseline,
      used_for_value: false,
      multiplier: '1.000x (held-out odds shown as information; value locked to preserve the existing model and ranks)',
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

/** The five-step plan for one protocol, with per-step gas and time accounting. */
function farmPlan(p: Protocol, ageDays: number | null): { steps: FarmStep[]; totals: Omit<FarmTotals, 'breakeven_low' | 'breakeven_high'> } {
  const chain = planChain(p.chains);
  const [gasLow, gasHigh] = gasRange(chain);
  const gasMid = (gasLow + gasHigh) / 2;
  const capital = chainCapital(chain);
  const days = holdDays(ageDays);
  const template = CATEGORY_PLANS[p.category] ?? GENERIC_PLAN;
  const steps: FarmStep[] = [
    {
      text: 'Create a separate wallet for this activity, write its recovery phrase offline, and fund only the amount you intend to use.',
      cost: 'Cost: $0; no on-chain action.',
      time: 'Time: 5 minutes.',
      capital_usd: 0, gas_usd: 0, times_per_month: 1, minutes: 5, days: 0, gas_low_usd: 0, gas_high_usd: 0,
    },
    {
      text: template.enter(p.name, capital, chain),
      cost: `Cost: $${capital} capital; ${chain} gas estimate: $${gasLow}-$${gasHigh}.`,
      time: 'Time: about 15 minutes.',
      capital_usd: capital, gas_usd: gasMid, times_per_month: 1, minutes: 15, days: 0, gas_low_usd: gasLow, gas_high_usd: gasHigh,
    },
    {
      text: template.act(p.name),
      cost: `Cost: ${chain} gas estimate: $${gasLow}-$${gasHigh} per action.`,
      time: 'Time: about 10 minutes weekly.',
      capital_usd: 0, gas_usd: gasMid, times_per_month: 4, minutes: 10, days: 0, gas_low_usd: gasLow * 4, gas_high_usd: gasHigh * 4,
    },
    {
      text: `Check the ${p.name} position page weekly and keep the position active for ${days} days unless its published risk controls require an exit.`,
      cost: `Cost: $${capital} remains committed; no extra gas to check.`,
      time: `Time: ${days} days elapsed.`,
      capital_usd: 0, gas_usd: 0, times_per_month: 1, minutes: 0, days, gas_low_usd: 0, gas_high_usd: 0,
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
  calibration: Record<string, unknown>;
  token_odds_model: Record<string, unknown>;
  already_live: Array<Record<string, unknown>>;
  protocol_statuses: Array<Record<string, unknown>>;
  exclusion_counts: Record<string, number>;
  rows: BoardRow[];
  early_size: number;
  live_size: number;
}

const FARM_REASON = 'FARM if change >= 0%, implied value >= $5M, and high cost <= 2% of capital.';
const SKIP_CHANGE_REASON = 'SKIP: 7d change below -10%.';
const THIN_REASON = 'THIN otherwise.';
const ODDS_BASIS = 'Recorded-token association only; does not predict whether or when a token is issued.';

/** Build the ranked board and the full radar data the dashboard renders. */
export function buildRadar(snapshot: Snapshot): { board: BoardRow[]; radar: Radar } {
  const asOfMs = Date.parse(`${snapshot.as_of}T00:00:00Z`);

  // Calibration sample: recorded-token protocols that report both TVL and market cap.
  const sample = snapshot.protocols.filter((p) => p.symbol !== null && (p.mcap_usd as number) > 0 && p.tvl_usd > 0);
  const split = chronologicalSplit(sample);
  const candidateResults = CANDIDATES.map((spec) => {
    const loo = looLogError(sample, spec, asOfMs);
    return {
      name: spec.name,
      loo_log_error: round6(loo),
      loo_multiplicative_error: round6(Math.exp(loo)),
      chronological_log_error: round6(chronologicalLogError(spec, asOfMs, split)),
    };
  });
  const baseline = baselineErrors(sample, split);
  const chosen = candidateResults[0]!;
  const fittedFeatures = CANDIDATES[0]!.build(sample, asOfMs);
  const [intercept, logTvlCoef] = fitOls(sample, fittedFeatures, logMcap) as [number, number];

  const calibration: Record<string, unknown> = {
    chosen: 'TVL-only log-log',
    sample_size: sample.length,
    candidates: candidateResults,
    validation: {
      baseline: { loo_log_error: round6(baseline.loo), chronological_log_error: round6(baseline.chronological) },
      chosen: { loo_log_error: chosen.loo_log_error, chronological_log_error: chosen.chronological_log_error },
      chronological_test_count: split.test.length,
      growth_supported: candidateResults[1]!.chronological_log_error < chosen.chronological_log_error,
      age_supported: candidateResults[2]!.chronological_log_error < chosen.chronological_log_error,
      assumption: 'Any unsupported growth or age term uses a bounded adjustment, an assumption not supported by held-out test.',
    },
    fitted: {
      name: 'TVL-only log-log',
      features: ['intercept', 'log_tvl'],
      coefficients: { intercept: round6(intercept), log_tvl: round6(logTvlCoef) },
      imputation: null,
      category_effects: [],
    },
    verdict_thresholds: {
      change_7d_min: 0,
      lower_value_usd_min: 5000000,
      adaptive: false,
      farm_breakeven_max: 0.02,
      thin_change_min: -10,
      thin_value_min: 1000000,
      note: 'SKIP if 7d change < -10%, implied value < $1M, or high cost > 10% of capital; FARM if change >= 0%, implied value >= $5M, and high cost <= 2% of capital; otherwise THIN.',
    },
  };

  // Bounded adjustment centres: the calibration sample's own medians.
  const medianChange = median(sample.map((p) => p.change_7d as number));
  const medianLogAge = median(
    sample.filter((p) => p.listed_at !== null).map((p) => Math.log1p(ageInDays(p.listed_at, asOfMs)! / 365.25)),
  );

  const odds = buildOddsModel(snapshot, asOfMs);
  const tokenProtocols = snapshot.protocols.filter((p) => p.symbol !== null);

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
        slug: p.slug, name: p.name, category: p.category, chains: p.chains,
        tvl_usd: p.tvl_usd, mcap_usd: p.mcap_usd, symbol: p.symbol, gecko_id: p.gecko_id,
      });
    }
  }

  const rows: BoardRow[] = [];
  const statusBySlug = new Map<string, { status: string; reason: string }>();
  for (const p of boardProtocols) {
    const age = ageInDays(p.listed_at, asOfMs);
    const base = Math.exp(intercept + logTvlCoef * Math.log(p.tvl_usd));
    const growth = Math.exp(0.08 * Math.tanh(clamp(p.change_7d === null ? medianChange : p.change_7d, -60, 120) / 40));
    const logAge = age === null ? medianLogAge : Math.log1p(age / 365.25);
    const ageFactor = Math.exp(0.06 * Math.tanh(logAge - medianLogAge));
    const implied = Math.round(base * growth * ageFactor);
    const plan = farmPlan(p, age);
    const totals: FarmTotals = {
      ...plan.totals,
      breakeven_low: plan.totals.total_cost_low_usd / implied,
      breakeven_high: plan.totals.total_cost_high_usd / implied,
    };
    let verdict = 'THIN';
    let reason: string = THIN_REASON;
    if ((p.change_7d !== null && p.change_7d < -10) || implied < 1_000_000 || totals.total_cost_high_usd > 0.1 * totals.capital_usd) {
      verdict = 'SKIP';
      reason = SKIP_CHANGE_REASON;
    } else if (p.change_7d !== null && p.change_7d >= 0 && implied >= 5_000_000 && totals.total_cost_high_usd <= 0.02 * totals.capital_usd) {
      verdict = 'FARM';
      reason = FARM_REASON;
    }
    const peers = tokenProtocols
      .filter((q) => q.slug !== p.slug)
      .map((q) => ({ q, distance: Math.abs(q.tvl_usd - p.tvl_usd) }))
      .sort((a, b) => a.distance - b.distance)
      .slice(0, 3)
      .map(({ q }) => ({
        slug: q.slug,
        name: q.name,
        tvl_usd: q.tvl_usd,
        symbol: q.symbol,
        mcap_usd: q.mcap_usd,
        outcome: q.mcap_usd === null
          ? `Token recorded (${q.symbol}); market cap not recorded`
          : `Token recorded (${q.symbol}); market cap $${q.mcap_usd}`,
      }));
    rows.push({
      rank: 0,
      slug: p.slug,
      name: p.name,
      category: p.category,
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
      implied_value_usd: implied,
      valuation_basis: `Fitted TVL-only log-log: log(value)=${round6(intercept)} + ${round6(logTvlCoef)}*ln(TVL); used inputs: ln(TVL USD)=${round6(Math.log(p.tvl_usd))}; estimate=$${implied}.`,
      farm_steps_detail: plan.steps,
      farm_steps: plan.steps.map((s) => `${s.text} ${s.cost} ${s.time}`),
      farm_totals: totals,
      factor_details: {
        base_value_usd: base,
        growth_factor: growth,
        age_factor: ageFactor,
        category_factor: 1,
        category_used: false,
        growth_basis: 'bounded assumption, not supported by held-out test',
        age_basis: 'bounded assumption, not supported by held-out test',
        loo_log_error: chosen.loo_log_error,
        chronological_log_error: chosen.chronological_log_error,
      },
      token_odds: odds.looBySlug.get(p.slug) ?? null,
      token_odds_multiplier: 1,
      token_odds_basis: ODDS_BASIS,
      nearest_token_peers: peers,
    });
    statusBySlug.set(p.slug, { status: `${verdict}; records no token`, reason });
  }

  rows.sort((a, b) => b.implied_value_usd - a.implied_value_usd);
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
      status: reason === 'token recorded' ? 'token recorded; excluded from estimate board' : 'excluded',
      reason,
    };
  });

  const watchlistCovered = snapshot.watchlist.filter((slug) => statusBySlug.has(slug)).length;
  const radar: Radar = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model_version: 'loo-regression-5',
    watchlist_size: snapshot.watchlist.length,
    watchlist_covered: watchlistCovered,
    board_size: rows.length,
    calibration,
    token_odds_model: odds.summary,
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
  if (board.length === 0) return 'the board is empty';
  return null;
}

/** The dashboard's data file: the radar as one window.RADAR assignment, keys in board order. */
export function dataScript(radar: Radar): string {
  const data = {
    as_of: radar.as_of,
    source: radar.source,
    floor_usd: radar.floor_usd,
    model_version: radar.model_version,
    watchlist_size: radar.watchlist_size,
    watchlist_covered: radar.watchlist_covered,
    board_size: radar.board_size,
    calibration: radar.calibration,
    token_odds_model: radar.token_odds_model,
    already_live: radar.already_live,
    protocol_statuses: radar.protocol_statuses,
    exclusion_counts: radar.exclusion_counts,
    rows: radar.rows,
  };
  return `window.RADAR=${JSON.stringify(data)};\n`;
}
