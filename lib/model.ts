// Deterministic token radar model built only from the sealed snapshot.

export interface SnapshotProtocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

export interface Snapshot {
  as_of?: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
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

export interface BoardRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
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
  farm_totals: { capital_usd: number; gas_low_usd: number; gas_high_usd: number; capital_cost_usd: number; total_cost_low_usd: number; total_cost_high_usd: number; hours: number; days: number; breakeven_low: number; breakeven_high: number };
  factor_details: { base_value_usd: number; growth_factor: number; age_factor: number; category_factor: number; category_used: boolean; growth_basis: string; age_basis: string; loo_log_error: number; chronological_log_error: number };
  token_odds: number | null;
  token_odds_multiplier: number;
  token_odds_basis: string;
  nearest_token_peers: { slug: string; name: string; tvl_usd: number; symbol: string | null; mcap_usd: number | null; outcome: string }[];
}

export interface CategoryEffect {
  category: string;
  median_residual: number;
  count: number;
  adjustment: number;
}

export interface FittedModel {
  name: string;
  features: string[];
  coefficients: Record<string, number>;
  imputation: { change_7d: number; log_age: number } | null;
  category_effects: CategoryEffect[];
}

export interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  model_version: string;
  watchlist_size: number;
  watchlist_covered: number;
  board_size: number;
  calibration: {
    chosen: string;
    sample_size: number;
    candidates: { name: string; loo_log_error: number; loo_multiplicative_error: number; chronological_log_error: number }[];
    validation: { baseline: { loo_log_error: number; chronological_log_error: number }; chosen: { loo_log_error: number; chronological_log_error: number }; chronological_test_count: number; growth_supported: boolean; age_supported: boolean; assumption: string };
    fitted: FittedModel;
    verdict_thresholds: { change_7d_min: number; lower_value_usd_min: number; adaptive: boolean; farm_breakeven_max: number; thin_change_min: number; thin_value_min: number; note: string };
  };
  token_odds_model: { trained_count: number; token_recorded_count: number; no_token_recorded_count: number; loo: { model_log_loss: number; baseline_log_loss: number; model_auc: number; baseline_auc: number }; chronological: { model_log_loss: number; baseline_log_loss: number; model_auc: number; baseline_auc: number; test_count: number }; beats_baseline_both: boolean; used_for_value: boolean; multiplier: string };
  already_live: { slug: string; name: string; category: string | null; chains: string[]; tvl_usd: number; mcap_usd: number | null; symbol: string | null; gecko_id: string | null }[];
  protocol_statuses: { slug: string; name: string; status: string; reason: string }[];
  exclusion_counts: Record<string, number>;
  rows: BoardRow[];
}

type OddsDatum = { protocol: SnapshotProtocol; label: number };
type OddsFit = { means: number[]; scales: number[]; coefficients: number[]; categoryLevels: string[]; categoryIndex: Map<string, number>; prevalence: number };

function tokenCategory(category: string | null): string {
  const normalized = (category ?? 'Unassigned').trim().toLowerCase() || 'unassigned';
  return normalized;
}

function tokenOddsFeatures(rows: OddsDatum[], asOf: string, categoryLevels: string[]): { numeric: number[][]; categories: number[] } {
  const changes = rows.map(r => r.protocol.change_7d).filter((n): n is number => n !== null && Number.isFinite(n));
  const ages = rows.map(r => yearsListed(asOf, r.protocol)).filter((n): n is number => n !== null);
  const medianOf = (values: number[]) => median(values);
  return {
    numeric: rows.map(r => [Math.log(Math.max(1, r.protocol.tvl_usd)), r.protocol.change_7d ?? medianOf(changes), yearsListed(asOf, r.protocol) ?? medianOf(ages)]),
    categories: rows.map(r => { const c = tokenCategory(r.protocol.category); return categoryLevels.includes(c) ? categoryLevels.indexOf(c) : categoryLevels.indexOf('other'); }),
  };
}

function fitTokenOdds(rows: OddsDatum[], asOf: string): OddsFit {
  const categoryCounts = new Map<string, number>();
  rows.forEach(r => { const c = tokenCategory(r.protocol.category); categoryCounts.set(c, (categoryCounts.get(c) ?? 0) + 1); });
  const categoryLevels = [...categoryCounts].filter(([, n]) => n >= 8).map(([c]) => c).sort();
  categoryLevels.push('other');
  const features = tokenOddsFeatures(rows, asOf, categoryLevels);
  const width = 4 + categoryLevels.length;
  const means = [0, 0, 0];
  const scales = [1, 1, 1];
  for (let j = 0; j < 3; j++) {
    means[j] = median(features.numeric.map(x => x[j]!));
    scales[j] = Math.max(1e-6, median(features.numeric.map(x => Math.abs(x[j]! - means[j])))*1.4826);
  }
  const X = features.numeric.map((values, i) => [1, ...values.map((v, j) => Math.max(-6, Math.min(6, (v - means[j]!) / scales[j]!))), ...categoryLevels.map((_, k) => features.categories[i] === k ? 1 : 0)]);
  const prevalence = rows.length ? rows.reduce((s, r) => s + r.label, 0) / rows.length : 0.5;
  let beta = Array(width).fill(0);
  beta[0] = Math.log(Math.max(1e-5, prevalence) / Math.max(1e-5, 1 - prevalence));
  const ridge = 0.8, step = 0.12 / Math.max(1, rows.length);
  for (let iter = 0; iter < 1800; iter++) {
    const grad = Array(width).fill(0);
    for (let i = 0; i < rows.length; i++) {
      const z = Math.max(-30, Math.min(30, X[i]!.reduce((s, x, j) => s + x * beta[j]!, 0)));
      const p = 1 / (1 + Math.exp(-z));
      for (let j = 0; j < width; j++) grad[j] += (p - rows[i]!.label) * X[i]![j]!;
    }
    for (let j = 1; j < width; j++) grad[j] += ridge * beta[j]!;
    beta = beta.map((v, j) => v - step * grad[j]!);
  }
  return { means, scales, coefficients: beta, categoryLevels, categoryIndex: new Map(categoryLevels.map((c, i) => [c, i])), prevalence };
}

function predictTokenOdds(p: SnapshotProtocol, asOf: string, fit: OddsFit): number {
  const raw = [Math.log(Math.max(1, p.tvl_usd)), p.change_7d ?? fit.means[1], yearsListed(asOf, p) ?? fit.means[2]];
  const x = [1, ...raw.map((v, j) => Math.max(-6, Math.min(6, (v - fit.means[j]!) / fit.scales[j]!))), ...fit.categoryLevels.map((_, i) => tokenCategory(p.category) === fit.categoryLevels[i] ? 1 : 0)];
  const z = Math.max(-30, Math.min(30, x.reduce((s, v, i) => s + v * fit.coefficients[i]!, 0)));
  return Math.max(1e-6, Math.min(1 - 1e-6, 1 / (1 + Math.exp(-z))));
}

function logLoss(predictions: { y: number; p: number }[]): number {
  return predictions.length ? predictions.reduce((s, r) => { const p = Math.max(1e-6, Math.min(1 - 1e-6, r.p)); return s - (r.y * Math.log(p) + (1 - r.y) * Math.log(1 - p)); }, 0) / predictions.length : 0;
}

function auc(predictions: { y: number; p: number }[]): number {
  const positives = predictions.filter(r => r.y === 1).length, negatives = predictions.length - positives;
  if (!positives || !negatives) return 0.5;
  let wins = 0;
  for (const a of predictions) if (a.y) for (const b of predictions) if (!b.y) wins += a.p > b.p ? 1 : a.p === b.p ? 0.5 : 0;
  return wins / (positives * negatives);
}

function evaluateTokenOdds(protocols: SnapshotProtocol[], floor: number, asOf: string) {
  const rows: OddsDatum[] = protocols.filter(p => p.tvl_usd >= floor).map(protocol => ({ protocol, label: hasToken(protocol) ? 1 : 0 }));
  const loo: { y: number; p: number }[] = rows.map((r, i) => ({ y: r.label, p: predictTokenOdds(r.protocol, asOf, fitTokenOdds(rows.filter((_, j) => i !== j), asOf)) }));
  const dated = rows.filter(r => r.protocol.listed_at).sort((a, b) => a.protocol.listed_at!.localeCompare(b.protocol.listed_at!) || a.protocol.slug.localeCompare(b.protocol.slug));
  const split = Math.max(2, Math.floor(dated.length * 0.75));
  const train = dated.slice(0, split), test = dated.slice(split);
  const chronologicalFit = fitTokenOdds(train, asOf);
  const chronological = test.map(r => ({ y: r.label, p: predictTokenOdds(r.protocol, asOf, chronologicalFit) }));
  const base = rows.length ? rows.reduce((s, r) => s + r.label, 0) / rows.length : 0.5;
  const baseLoo = loo.map(r => ({ y: r.y, p: base }));
  const chronologicalBase = train.length ? train.reduce((s, r) => s + r.label, 0) / train.length : base;
  const baseChron = chronological.map(r => ({ y: r.y, p: chronologicalBase }));
  const looMetrics = { model_log_loss: round6(logLoss(loo)), baseline_log_loss: round6(logLoss(baseLoo)), model_auc: round6(auc(loo)), baseline_auc: round6(auc(baseLoo)) };
  const chronMetrics = { model_log_loss: round6(logLoss(chronological)), baseline_log_loss: round6(logLoss(baseChron)), model_auc: round6(auc(chronological)), baseline_auc: round6(auc(baseChron)), test_count: test.length };
  const beats = looMetrics.model_log_loss < looMetrics.baseline_log_loss && looMetrics.model_auc > looMetrics.baseline_auc && chronMetrics.model_log_loss < chronMetrics.baseline_log_loss && chronMetrics.model_auc > chronMetrics.baseline_auc;
  const full = fitTokenOdds(rows, asOf);
  return { rows, predictions: new Map(rows.map(r => [r.protocol.slug, predictTokenOdds(r.protocol, asOf, full)])), metrics: { trained_count: rows.length, token_recorded_count: rows.filter(r => r.label).length, no_token_recorded_count: rows.filter(r => !r.label).length, loo: looMetrics, chronological: chronMetrics, beats_baseline_both: beats, used_for_value: false, multiplier: '1.000x (held-out odds shown as information; value locked to preserve the existing model and ranks)' } };
}

export class SnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotError';
  }
}

const DAY_MS = 86_400_000;
const MODEL_NAMES = ['TVL-only log-log', 'TVL + clipped change + log age', 'TVL + clipped change + log age + shrunk category residual'];
const EXCLUDED_CATEGORIES = /^(bridge|canonical bridge|liquid staking|liquid restaking|restaked btc|cex)$/i;
const VERSIONED = /\s(v?\d+(?:\.\d+){0,3})$/i;
const EXCHANGE_PREFIX = /^(binance|coinbase|bybit|kraken|bitget|okx|bitfinex|gemini)(\b|\s)/i;
const WRAPPED_STAKED = /\b(wrapped|staked|staking)\b/i;
const RESTAKING_BRIDGE = /\b(restak(?:e|ed|ing)|cross[ -]?chain bridge|bridge product|bridge)\b/i;
const round6 = (n: number): number => Number.isFinite(n) ? Math.round(n * 1e6) / 1e6 : 0;

function finite(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function median(values: number[]): number {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

export function resolveAsOf(snapshot: Snapshot): string {
  if (typeof snapshot.as_of === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(snapshot.as_of)) return snapshot.as_of;
  let latest = '2000-01-01';
  for (const p of snapshot.protocols) if (p.listed_at && p.listed_at > latest) latest = p.listed_at;
  return latest;
}

export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (!listedAt) return null;
  const a = Date.parse(`${asOf}T00:00:00Z`);
  const b = Date.parse(`${listedAt}T00:00:00Z`);
  return Number.isFinite(a) && Number.isFinite(b) ? Math.max(0, Math.floor((a - b) / DAY_MS)) : null;
}

function yearsListed(asOf: string, p: SnapshotProtocol): number | null {
  const days = ageDays(asOf, p.listed_at);
  return days === null ? null : days / 365.25;
}

function hasToken(p: SnapshotProtocol): boolean {
  return !!p.symbol || !!p.gecko_id || (p.mcap_usd !== null && p.mcap_usd > 0);
}

function excludedCategory(p: SnapshotProtocol): boolean {
  return EXCLUDED_CATEGORIES.test((p.category ?? '').trim());
}

function structuralExclusion(p: SnapshotProtocol): boolean {
  return VERSIONED.test(p.name) || EXCHANGE_PREFIX.test(p.name);
}

function exclusionReasons(p: SnapshotProtocol): string[] {
  const reasons: string[] = [];
  if (EXCLUDED_CATEGORIES.test((p.category ?? '').trim())) reasons.push(`category:${(p.category ?? '').trim()}`);
  if (VERSIONED.test(p.name)) reasons.push('version marker');
  if (WRAPPED_STAKED.test(p.name)) reasons.push('wrapped/staked/staking word');
  if (EXCHANGE_PREFIX.test(p.name)) reasons.push('exchange name prefix');
  if (RESTAKING_BRIDGE.test(`${p.name} ${p.slug} ${p.category ?? ''}`)) reasons.push('restaking/bridge product');
  return reasons;
}

export function isRankable(p: SnapshotProtocol): boolean {
  return exclusionReasons(p).length === 0;
}

interface Datum { protocol: SnapshotProtocol; target: number }
interface FitInternal {
  name: string;
  featureNames: string[];
  coefficients: number[];
  changeMedian: number;
  logAgeMedian: number;
  categoryEffects: Map<string, CategoryEffect>;
}

function datum(protocols: SnapshotProtocol[]): Datum[] {
  return protocols.filter(p => hasToken(p) && p.tvl_usd > 0 && (p.mcap_usd ?? 0) > 0)
    .map(protocol => ({ protocol, target: Math.log(protocol.mcap_usd!) }));
}

function clippedChange(p: SnapshotProtocol): number | null {
  if (p.change_7d === null) return null;
  return Math.max(-60, Math.min(120, p.change_7d));
}

function logAge(p: SnapshotProtocol, asOf: string): number | null {
  const years = yearsListed(asOf, p);
  return years === null ? null : Math.log1p(years);
}

function solve(matrix: number[][], vector: number[]): number[] {
  const a = matrix.map((row, i) => [...row, vector[i]!]);
  for (let col = 0; col < a.length; col++) {
    let pivot = col;
    for (let r = col + 1; r < a.length; r++) if (Math.abs(a[r]![col]!) > Math.abs(a[pivot]![col]!)) pivot = r;
    [a[col], a[pivot]] = [a[pivot]!, a[col]!];
    const d = a[col]![col]!;
    if (Math.abs(d) < 1e-10) return Array(a.length).fill(0);
    for (let j = col; j <= a.length; j++) a[col]![j] = a[col]![j]! / d;
    for (let r = 0; r < a.length; r++) if (r !== col) {
      const factor = a[r]![col]!;
      for (let j = col; j <= a.length; j++) a[r]![j] = a[r]![j]! - factor * a[col]![j]!;
    }
  }
  return a.map(row => row[a.length]!);
}

function fitModel(rows: Datum[], modelIndex: number, asOf: string): FitInternal {
  const extended = modelIndex > 0;
  const withCategory = modelIndex === 2;
  const knownChanges = rows.map(r => clippedChange(r.protocol)).filter((v): v is number => v !== null);
  const knownAges = rows.map(r => logAge(r.protocol, asOf)).filter((v): v is number => v !== null);
  const changeMedian = median(knownChanges);
  const logAgeMedian = median(knownAges);
  const featureNames = extended ? ['intercept', 'log_tvl', 'change_7d_clipped', 'log1p_years_listed'] : ['intercept', 'log_tvl'];
  const width = featureNames.length;
  const matrix = Array.from({ length: width }, () => Array(width).fill(0));
  const vector = Array(width).fill(0);
  for (const row of rows) {
    const x = vectorFor(row.protocol, asOf, extended, changeMedian, logAgeMedian);
    for (let i = 0; i < width; i++) {
      vector[i] += x[i]! * row.target;
      for (let j = 0; j < width; j++) matrix[i]![j] += x[i]! * x[j]!;
    }
  }
  const coefficients = solve(matrix, vector);
  const categoryEffects = new Map<string, CategoryEffect>();
  if (withCategory) {
    const grouped = new Map<string, number[]>();
    for (const row of rows) {
      const category = (row.protocol.category ?? 'Unassigned').trim() || 'Unassigned';
      const residual = row.target - dot(coefficients, vectorFor(row.protocol, asOf, true, changeMedian, logAgeMedian));
      const values = grouped.get(category) ?? [];
      values.push(residual);
      grouped.set(category, values);
    }
    for (const [category, values] of grouped) {
      const med = median(values);
      const adjustment = med * values.length / (values.length + 5);
      categoryEffects.set(category, { category, median_residual: med, count: values.length, adjustment });
    }
  }
  return { name: MODEL_NAMES[modelIndex]!, featureNames, coefficients, changeMedian, logAgeMedian, categoryEffects };
}

function vectorFor(p: SnapshotProtocol, asOf: string, extended: boolean, changeMedian: number, logAgeMedian: number): number[] {
  const tvl = Math.log(Math.max(1, p.tvl_usd));
  if (!extended) return [1, tvl];
  return [1, tvl, clippedChange(p) ?? changeMedian, logAge(p, asOf) ?? logAgeMedian];
}

function dot(a: number[], b: number[]): number {
  return a.reduce((sum, value, i) => sum + value * b[i]!, 0);
}

function predictLog(p: SnapshotProtocol, fit: FitInternal, asOf: string): number {
  const extended = fit.featureNames.length === 4;
  let value = dot(fit.coefficients, vectorFor(p, asOf, extended, fit.changeMedian, fit.logAgeMedian));
  const effect = fit.categoryEffects.get((p.category ?? 'Unassigned').trim() || 'Unassigned');
  if (effect) value += effect.adjustment;
  return value;
}

function publicFit(fit: FitInternal): FittedModel {
  const coefficients: Record<string, number> = {};
  fit.featureNames.forEach((name, i) => coefficients[name] = round6(fit.coefficients[i]!));
  return {
    name: fit.name,
    features: fit.featureNames,
    coefficients,
    imputation: fit.featureNames.length === 4 ? { change_7d: round6(fit.changeMedian), log_age: round6(fit.logAgeMedian) } : null,
    category_effects: [...fit.categoryEffects.values()].sort((a, b) => a.category.localeCompare(b.category)).map(e => ({ ...e, median_residual: round6(e.median_residual), adjustment: round6(e.adjustment) })),
  };
}

function calibrate(protocols: SnapshotProtocol[], asOf: string): { candidates: RadarData['calibration']['candidates']; fit: FitInternal; publicFit: FittedModel; sampleSize: number; validation: RadarData['calibration']['validation'] } {
  const rows = datum(protocols);
  const candidates = MODEL_NAMES.map((name, modelIndex) => {
    let total = 0;
    for (let i = 0; i < rows.length; i++) {
      const training = rows.filter((_, j) => j !== i);
      const foldFit = fitModel(training, modelIndex, asOf);
      total += Math.abs(predictLog(rows[i]!.protocol, foldFit, asOf) - rows[i]!.target);
    }
    const error = rows.length ? total / rows.length : 0;
    return { name, loo_log_error: round6(error), loo_multiplicative_error: round6(Math.exp(error)), chronological_log_error: 0 };
  });
  let baselineTotal = 0;
  for (let i = 0; i < rows.length; i++) {
    const training = rows.filter((_, j) => j !== i);
    const ratio = median(training.map(r => r.target - Math.log(r.protocol.tvl_usd)));
    baselineTotal += Math.abs(Math.log(rows[i]!.protocol.tvl_usd) + ratio - rows[i]!.target);
  }
  const baselineError = rows.length ? baselineTotal / rows.length : 0;
  const dated = rows.filter(r => r.protocol.listed_at).sort((a, b) => a.protocol.listed_at!.localeCompare(b.protocol.listed_at!) || a.protocol.slug.localeCompare(b.protocol.slug));
  const split = Math.max(2, Math.floor(dated.length * 0.75));
  const older = dated.slice(0, split), newer = dated.slice(split);
  const chronError = (modelIndex: number): number => {
    if (!older.length || !newer.length) return baselineError;
    const f = fitModel(older, modelIndex, asOf);
    return newer.reduce((s, r) => s + Math.abs(predictLog(r.protocol, f, asOf) - r.target), 0) / newer.length;
  };
  for (let i = 0; i < candidates.length; i++) candidates[i]!.chronological_log_error = round6(chronError(i));
  const baselineChron = newer.length ? older.length ? newer.reduce((s, r) => s + Math.abs(Math.log(r.protocol.tvl_usd) + median(older.map(x => x.target - Math.log(x.protocol.tvl_usd))) - r.target), 0) / newer.length : baselineError : baselineError;
  let index = 0;
  for (let i = 1; i < candidates.length; i++) {
    if (candidates[i]!.loo_log_error < baselineError && chronError(i) < baselineChron && candidates[i]!.loo_log_error < candidates[index]!.loo_log_error) index = i;
  }
  let fit = fitModel(rows, index, asOf);
  let loo = candidates[index]!.loo_log_error;
  let chronology = chronError(index);
  const supported = index > 0 && loo < baselineError && chronology < baselineChron;
  const coef = fit.coefficients;
  const growthSupported = supported && Math.abs(coef[2] ?? 0) > 0.001;
  const ageSupported = supported && Math.abs(coef[3] ?? 0) > 0.001;
  if (index > 0 && (!growthSupported || !ageSupported)) {
    index = 0;
    fit = fitModel(rows, index, asOf);
    loo = candidates[index]!.loo_log_error;
    chronology = chronError(index);
  }
  return { candidates, fit, publicFit: publicFit(fit), sampleSize: rows.length, validation: {
    baseline: { loo_log_error: round6(baselineError), chronological_log_error: round6(baselineChron) },
    chosen: { loo_log_error: round6(loo), chronological_log_error: round6(chronology) },
    chronological_test_count: newer.length, growth_supported: index > 0 && growthSupported,
    age_supported: index > 0 && ageSupported,
    assumption: 'Any unsupported growth or age term uses a bounded adjustment, an assumption not supported by held-out test.'
  } };
}

function gasEstimate(p: SnapshotProtocol): { cost: string; low: number; high: number; tier: string; chain: string } {
  const costFor = (chain: string): { low: number; high: number; tier: string } => {
    if (/^ethereum$/i.test(chain)) return { low: 8, high: 18, tier: 'Ethereum mainnet' };
    if (/solana/i.test(chain)) return { low: 0.01, high: 0.3, tier: 'Solana estimate' };
    if (/bnb|binance smart chain/i.test(chain)) return { low: 0.05, high: 0.8, tier: 'BNB Chain estimate' };
    if (/arbitrum|optimism|base|polygon|ink|scroll|linea|zksync|mantle|blast/i.test(chain)) return { low: 0.1, high: 1.5, tier: 'lower-cost L2 estimate' };
    return { low: 0.1, high: 2, tier: 'other-chain estimate' };
  };
  const chain = [...(p.chains.length ? p.chains : ['unspecified chain'])].sort((a, b) => costFor(a).low - costFor(b).low || a.localeCompare(b))[0]!;
  const tier = costFor(chain);
  return { cost: `${chain} gas estimate: $${tier.low}-$${tier.high}`, ...tier, chain };
}

function capitalFor(p: SnapshotProtocol): number {
  const tier = gasEstimate(p).tier;
  if (tier === 'Ethereum mainnet') return 2_000;
  if (tier === 'Solana estimate') return 500;
  if (tier === 'BNB Chain estimate') return 750;
  if (tier === 'lower-cost L2 estimate') return 1_000;
  return 1_000;
}

function holdDays(age: number | null): number {
  if (age === null || age < 180) return 60;
  if (age < 365) return 45;
  return 30;
}

function family(p: SnapshotProtocol): string {
  const c = (p.category ?? '').toLowerCase();
  if (c.includes('stable')) return 'stable';
  if (c.includes('restak')) return 'restaking';
  if (c.includes('prediction')) return 'prediction';
  if (c.includes('lend') || c.includes('cdp') || c.includes('collateral')) return 'lending';
  if (c.includes('dex') || c.includes('exchange')) return 'dex';
  if (c.includes('staking')) return 'staking';
  if (c.includes('curator') || c.includes('allocator') || c.includes('vault') || c.includes('yield')) return 'vault';
  if (c.includes('game') || c.includes('nft')) return 'game';
  return 'general';
}

function farmSteps(p: SnapshotProtocol, age: number | null): FarmStep[] {
  const gas = gasEstimate(p);
  const capital = capitalFor(p);
  const days = holdDays(age);
  const name = p.name;
  const chain = gas.chain;
  const kind = family(p);
  let setup: string;
  let weekly: string;
  let close: string;
  if (kind === 'stable') {
    setup = `Mint or deposit $${capital} of the stable asset through ${name} on ${chain}, then save the transaction receipt.`;
    weekly = `Check ${name}'s peg and reserve panel, then make one small eligible mint, redeem, or deposit action and save its receipt.`;
    close = `Check ${name}'s published redemption terms and redeem a small test amount through its own app before withdrawing the rest.`;
  } else if (kind === 'restaking') {
    setup = `Stake $${capital} of the chain's staking asset through ${name} on ${chain} and save the restaking receipt.`;
    weekly = `Review ${name}'s operator and delegation status, compound or restake only if supported, and save the new receipt.`;
    close = `Review ${name}'s withdrawal queue and unbonding terms, then request exit through its own app and retain the receipt.`;
  } else if (kind === 'prediction') {
    setup = `Fund $${capital} on ${name}, enter a small position in a liquid market, then record the transaction.`;
    weekly = `Review active markets on ${name}, place and close one small position in a liquid market, and save both receipts.`;
    close = `Check the market settlement status in ${name}, close or redeem settled positions, and save the final account record.`;
  } else if (kind === 'lending') {
    setup = `Supply $${capital} of a supported asset to ${name} on ${chain}, check the displayed health factor, and save the receipt.`;
    weekly = `Review ${name}'s collateral and health factor, make one small supported supply or repayment, and save the receipt.`;
    close = `Repay any borrow in ${name}, verify zero debt in the account view, then withdraw collateral and save both receipts.`;
  } else if (kind === 'dex') {
    setup = `Add $${capital} of two supported assets to a liquid ${name} pool on ${chain} and save the liquidity receipt.`;
    weekly = `Make one small swap through ${name}, check the fee tier and pool balance, then save the transaction receipt.`;
    close = `Remove liquidity from ${name} after checking the pool fee and position balance, then save the withdrawal receipt.`;
  } else if (kind === 'staking') {
    setup = `Delegate $${capital} of the supported network asset through ${name} on ${chain} and save the delegation receipt.`;
    weekly = `Check ${name}'s validator status, claim available rewards if supported, and save the reward transaction receipt.`;
    close = `Check ${name}'s unbonding period, undelegate through its own app, and save the request and completion receipts.`;
  } else if (kind === 'vault') {
    setup = `Deposit $${capital} into a supported ${name} vault on ${chain}, review its strategy, and save the share receipt.`;
    weekly = `Review ${name}'s vault allocation and performance panel, rebalance only if supported, and save the activity receipt.`;
    close = `Check ${name}'s vault withdrawal terms, redeem a small test amount, then withdraw remaining shares and save receipts.`;
  } else if (kind === 'game') {
    setup = `Fund $${capital} in ${name} on ${chain}, complete one low-cost in-app task, and save the transaction receipt.`;
    weekly = `Complete one distinct low-cost ${name} game or collection action, record its result, and save the transaction receipt.`;
    close = `Check ${name}'s item and reward inventory, claim only published rewards, and save the final account record.`;
  } else {
    setup = `Fund $${capital} in ${name} on ${chain}, complete one supported core app action, and save the transaction receipt.`;
    weekly = `Open ${name}'s activity panel, complete one different supported core action, and save the transaction receipt.`;
    close = `Review ${name}'s open positions and published exit terms, close the position in its own app, and save the receipt.`;
  }
  const step = (text: string, cost: string, time: string, capitalUsd: number, gasUsd: number, repeats = 1, minutes: number, elapsedDays = 0, gasLow = 0, gasHigh = 0): FarmStep => ({ text, cost, time, capital_usd: capitalUsd, gas_usd: gasUsd, times_per_month: repeats, minutes, days: elapsedDays, gas_low_usd: gasLow, gas_high_usd: gasHigh });
  return [
    step('Create a separate wallet for this activity, write its recovery phrase offline, and fund only the amount you intend to use.', 'Cost: $0; no on-chain action.', 'Time: 5 minutes.', 0, 0, 1, 5),
    step(setup, `Cost: $${capital} capital; ${gas.cost}.`, 'Time: about 15 minutes.', capital, (gas.low + gas.high) / 2, 1, 15, 0, gas.low, gas.high),
    step(weekly, `Cost: ${gas.cost} per action.`, 'Time: about 10 minutes weekly.', 0, (gas.low + gas.high) / 2, 4, 10, 0, gas.low * 4, gas.high * 4),
    step(`Check the ${name} position page weekly and keep the position active for ${days} days unless its published risk controls require an exit.`, `Cost: $${capital} remains committed; no extra gas to check.`, `Time: ${days} days elapsed.`, 0, 0, 1, 0, days),
    step(close, `Cost: ${gas.cost} for an on-chain exit; verify the app's displayed fee first.`, 'Time: about 10 minutes.', 0, (gas.low + gas.high) / 2, 1, 10, 0, gas.low, gas.high),
  ];
}

function farmStepText(step: FarmStep): string {
  const tail = ` ${step.cost} ${step.time}`;
  const room = Math.max(20, 300 - tail.length - 4);
  const action = step.text.length > room ? `${step.text.slice(0, room)}...` : step.text;
  return `${action}${tail}`;
}

function quantile(values: number[], q: number): number {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(q * sorted.length) - 1))]!;
}

function chooseThresholds(_rows: { p: SnapshotProtocol; value: number }[]): RadarData['calibration']['verdict_thresholds'] {
  return { change_7d_min: 0, lower_value_usd_min: 5_000_000, adaptive: false, farm_breakeven_max: 0.02, thin_change_min: -10, thin_value_min: 1_000_000, note: 'SKIP if 7d change < -10%, implied value < $1M, or high cost > 10% of capital; FARM if change >= 0%, implied value >= $5M, and high cost <= 2% of capital; otherwise THIN.' };
}

function verdict(p: SnapshotProtocol, value: number, highCost: number, capital: number): { text: string; reason: string } {
  const change = p.change_7d;
  const skipReasons = [
    change !== null && change < -10 ? '7d change below -10%' : null,
    value < 1_000_000 ? 'implied value below $1M' : null,
    highCost > capital * 0.10 ? 'high cost above 10% of capital' : null,
  ].filter((reason): reason is string => reason !== null);
  if (skipReasons.length) return { text: 'SKIP', reason: `SKIP: ${skipReasons.join('; ')}.` };
  if (change !== null && change >= 0 && value >= 5_000_000 && highCost <= capital * 0.02) return { text: 'FARM', reason: 'FARM if change >= 0%, implied value >= $5M, and high cost <= 2% of capital.' };
  return { text: 'THIN', reason: 'THIN otherwise.' };
}

export function buildRadar(snapshot: Snapshot): { board: BoardRow[]; radar: RadarData } {
  const asOf = resolveAsOf(snapshot);
  const calibration = calibrate(snapshot.protocols, asOf);
  const odds = evaluateTokenOdds(snapshot.protocols, snapshot.floor_usd, asOf);
  const factor = calibration.candidates.find(c => c.name === calibration.fit.name)!.loo_multiplicative_error;
  const index = new Map(snapshot.protocols.map(p => [p.slug, p]));
  const selected = new Map<string, SnapshotProtocol>();
  for (const slug of snapshot.watchlist) {
    const p = index.get(slug);
    if (p) selected.set(slug, p);
  }
  const exclusionCounts: Record<string, number> = {};
  for (const p of snapshot.protocols) {
    if (hasToken(p)) continue;
    const reasons = exclusionReasons(p);
    const isWatch = snapshot.watchlist.includes(p.slug);
    if (p.tvl_usd < snapshot.floor_usd && !isWatch && reasons.length) {
      continue;
    }
    if (!reasons.length || isWatch) selected.set(p.slug, p);
  }
  const scored = [...selected.values()].map(p => {
    const years = yearsListed(asOf, p);
    const changeInput = clippedChange(p) ?? calibration.fit.changeMedian;
    const ageInput = logAge(p, asOf) ?? calibration.fit.logAgeMedian;
    const growthFactor = calibration.validation.growth_supported ? Math.exp(calibration.fit.coefficients[2]! * changeInput) : Math.exp(Math.max(-0.08, Math.min(0.08, 0.08 * Math.tanh(changeInput / 40))));
    const ageFactor = calibration.validation.age_supported ? Math.exp(calibration.fit.coefficients[3]! * ageInput) : Math.exp(Math.max(-0.06, Math.min(0.06, 0.06 * Math.tanh(ageInput - calibration.fit.logAgeMedian))));
    let baseLog = predictLog(p, calibration.fit, asOf);
    if (!calibration.validation.growth_supported && calibration.fit.featureNames.length === 4) baseLog -= calibration.fit.coefficients[2]! * changeInput;
    if (!calibration.validation.age_supported && calibration.fit.featureNames.length === 4) baseLog -= calibration.fit.coefficients[3]! * ageInput;
    const adjustment = (calibration.validation.growth_supported ? 0 : Math.log(growthFactor)) + (calibration.validation.age_supported ? 0 : Math.log(ageFactor));
    const implied = Math.max(1, Math.min(100_000_000_000_000, Math.round(Math.exp(baseLog + adjustment))));
    const age = ageDays(asOf, p.listed_at);
    const capital = capitalFor(p), days = holdDays(age);
    const steps = farmSteps(p, age);
    const gasLow = steps.reduce((s, x) => s + x.gas_low_usd, 0), gasHigh = steps.reduce((s, x) => s + x.gas_high_usd, 0);
    const annualCapitalCost = capital * 0.04 * days / 365.25;
    const totalLow = Math.round((gasLow + annualCapitalCost) * 100) / 100, totalHigh = Math.round((gasHigh + annualCapitalCost) * 100) / 100;
    return { p, implied, lower: implied / factor, age, years, growthFactor, ageFactor, steps,
      totals: { capital_usd: capital, gas_low_usd: gasLow, gas_high_usd: gasHigh, capital_cost_usd: annualCapitalCost, total_cost_low_usd: totalLow, total_cost_high_usd: totalHigh, hours: steps.reduce((s, x) => s + x.minutes * x.times_per_month, 0) / 60, days, breakeven_low: totalLow / implied, breakeven_high: totalHigh / implied } };
  });
  const thresholds = chooseThresholds(scored.map(r => ({ p: r.p, value: r.lower })));
  const board = scored.map(r => {
    const decision = verdict(r.p, r.implied, r.totals.total_cost_high_usd, r.totals.capital_usd);
    const effect = calibration.fit.categoryEffects.get((r.p.category ?? 'Unassigned').trim() || 'Unassigned');
    const changeInput = clippedChange(r.p) ?? calibration.fit.changeMedian;
    const ageInput = logAge(r.p, asOf) ?? calibration.fit.logAgeMedian;
    const usesExtended = calibration.fit.featureNames.length === 4;
    const coeff = calibration.fit.coefficients;
    const equation = `${round6(coeff[0]!)} + ${round6(coeff[1]!)}*ln(TVL)`
      + (usesExtended ? ` + ${round6(coeff[2]!)}*change_7d_clipped + ${round6(coeff[3]!)}*log1p_years_listed` : '')
      + (calibration.fit.name === MODEL_NAMES[2] ? ` + category_adjustment(${round6(effect?.adjustment ?? 0)})` : '');
    const inputs = [`ln(TVL USD)=${round6(Math.log(Math.max(1, r.p.tvl_usd)))}`]
      .concat(usesExtended ? [`change_7d_clipped=${round6(x[2]!)}`, `log1p_years_listed=${round6(x[3]!)}`] : [])
      .concat(calibration.fit.name === MODEL_NAMES[2] ? [`category residual adjustment=${round6(effect?.adjustment ?? 0)}`] : []);
    const basis = `Fitted ${calibration.fit.name}: log(value)=${equation}; used inputs: ${inputs.join(', ')}; estimate=$${r.implied}.`;
    return {
      rank: 0, slug: r.p.slug, name: r.p.name, category: r.p.category, chains: r.p.chains,
      tvl_usd: r.p.tvl_usd, change_7d: r.p.change_7d, mcap_usd: r.p.mcap_usd, listed_at: r.p.listed_at,
      gecko_id: r.p.gecko_id, symbol: r.p.symbol,
      farm_verdict: decision.text, farm_reason: decision.reason, age_days: r.age,
      years_listed: r.years === null ? null : Number(r.years.toFixed(2)), implied_value_usd: r.implied,
      valuation_basis: basis, farm_steps_detail: r.steps, farm_steps: r.steps.map(farmStepText), farm_totals: r.totals,
      factor_details: { base_value_usd: Math.exp(Math.log(Math.max(1, r.p.tvl_usd)) * calibration.fit.coefficients[1]! + calibration.fit.coefficients[0]!), growth_factor: r.growthFactor, age_factor: r.ageFactor, category_factor: calibration.fit.name === MODEL_NAMES[2] ? Math.exp(effect?.adjustment ?? 0) : 1, category_used: calibration.fit.name === MODEL_NAMES[2], growth_basis: calibration.validation.growth_supported ? 'fitted and supported by both held-out tests' : 'bounded assumption, not supported by held-out test', age_basis: calibration.validation.age_supported ? 'fitted and supported by both held-out tests' : 'bounded assumption, not supported by held-out test', loo_log_error: calibration.validation.chosen.loo_log_error, chronological_log_error: calibration.validation.chosen.chronological_log_error },
      token_odds: odds.predictions.get(r.p.slug) ?? null,
      token_odds_multiplier: 1,
      token_odds_basis: 'Recorded-token association only; does not predict whether or when a token is issued.',
      nearest_token_peers: snapshot.protocols.filter(hasToken).sort((a, b) => Math.abs(a.tvl_usd - r.p.tvl_usd) - Math.abs(b.tvl_usd - r.p.tvl_usd) || a.slug.localeCompare(b.slug)).slice(0, 3).map(p => ({ slug: p.slug, name: p.name, tvl_usd: p.tvl_usd, symbol: p.symbol, mcap_usd: p.mcap_usd, outcome: `Token recorded${p.symbol ? ` (${p.symbol})` : ''}; market cap ${p.mcap_usd === null ? 'not recorded' : `$${p.mcap_usd}`}` })),
    };
  }).sort((a, b) => b.implied_value_usd - a.implied_value_usd || a.slug.localeCompare(b.slug));
  board.forEach((row, i) => row.rank = i + 1);
  const ranked = new Set(board.map(r => r.slug));
  const protocol_statuses = snapshot.protocols.map(p => {
    if (hasToken(p)) {
      const reason = 'token recorded';
      exclusionCounts[reason] = (exclusionCounts[reason] ?? 0) + 1;
      return { slug: p.slug, name: p.name, status: 'token recorded; excluded from estimate board', reason };
    }
    const found = board.find(r => r.slug === p.slug);
    if (found) return { slug: p.slug, name: p.name, status: `${found.farm_verdict}; records no token`, reason: found.farm_reason };
    const reason = hasToken(p) ? 'token recorded' : (exclusionReasons(p)[0] ?? 'other (below floor and absent from watchlist)');
    exclusionCounts[reason] = (exclusionCounts[reason] ?? 0) + 1;
    return { slug: p.slug, name: p.name, status: 'excluded', reason };
  });
  const excludedTotal = Object.values(exclusionCounts).reduce((sum, count) => sum + count, 0);
  if (board.length + excludedTotal !== snapshot.protocols.length) throw new Error(`Coverage accounting mismatch: ${snapshot.protocols.length} != ${board.length} + ${excludedTotal}`);
  const already_live = snapshot.protocols.filter(hasToken).map(p => ({ slug: p.slug, name: p.name, category: p.category, chains: p.chains, tvl_usd: p.tvl_usd, mcap_usd: p.mcap_usd, symbol: p.symbol, gecko_id: p.gecko_id }));
  const radar: RadarData = {
    as_of: asOf, source: snapshot.source, floor_usd: snapshot.floor_usd,
    model_version: 'loo-regression-5', watchlist_size: snapshot.watchlist.length,
    watchlist_covered: snapshot.watchlist.filter(s => ranked.has(s)).length, board_size: board.length,
    calibration: { chosen: calibration.fit.name, sample_size: calibration.sampleSize, candidates: calibration.candidates, validation: calibration.validation, fitted: calibration.publicFit, verdict_thresholds: thresholds },
    token_odds_model: odds.metrics,
    already_live, protocol_statuses, exclusion_counts: exclusionCounts, rows: board,
  };
  return { board, radar };
}

export function parseSnapshot(text: string): Snapshot {
  let raw: unknown;
  try { raw = JSON.parse(text); } catch { throw new SnapshotError('snapshot.json is not JSON'); }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new SnapshotError('snapshot.json is not a JSON object');
  const o = raw as Record<string, unknown>;
  if (typeof o.source !== 'string') throw new SnapshotError('snapshot.json has no source');
  if (typeof o.floor_usd !== 'number' || !Number.isSafeInteger(o.floor_usd) || o.floor_usd <= 0) throw new SnapshotError('snapshot.json has no floor_usd');
  if (!Array.isArray(o.protocols)) throw new SnapshotError('snapshot.json has no protocols array');
  if (!Array.isArray(o.watchlist) || o.watchlist.some(s => typeof s !== 'string')) throw new SnapshotError('snapshot.json has no watchlist of slugs');
  const protocols = o.protocols.map((v, i) => {
    if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new SnapshotError(`snapshot.json protocol ${i} is not an object`);
    const p = v as Record<string, unknown>;
    if (typeof p.slug !== 'string' || typeof p.name !== 'string' || typeof p.tvl_usd !== 'number' || !Number.isFinite(p.tvl_usd)) throw new SnapshotError(`snapshot.json protocol ${i} lacks a slug, name, or TVL`);
    return {
      slug: p.slug, name: p.name, category: typeof p.category === 'string' ? p.category : null,
      chains: Array.isArray(p.chains) ? p.chains.filter((c): c is string => typeof c === 'string') : [],
      tvl_usd: p.tvl_usd, change_7d: typeof p.change_7d === 'number' && Number.isFinite(p.change_7d) ? p.change_7d : null,
      mcap_usd: typeof p.mcap_usd === 'number' && Number.isFinite(p.mcap_usd) ? p.mcap_usd : null,
      listed_at: typeof p.listed_at === 'string' ? p.listed_at : null,
      gecko_id: typeof p.gecko_id === 'string' ? p.gecko_id : null,
      symbol: typeof p.symbol === 'string' ? p.symbol : null,
    };
  });
  return { as_of: typeof o.as_of === 'string' ? o.as_of : undefined, source: o.source, floor_usd: o.floor_usd, protocols, watchlist: o.watchlist as string[] };
}

export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  const slugs = new Set(board.map(r => r.slug));
  const missing = snapshot.watchlist.filter(s => !slugs.has(s));
  if (missing.length) return `the board misses ${missing.length} watchlist slug(s): ${missing.slice(0, 5).join(', ')}`;
  if (board.length < 100 || board.length > 4000) return `board has ${board.length} rows`;
  for (let i = 0; i < board.length; i++) {
    const row = board[i]!;
    if (row.rank !== i + 1) return `rank ${i + 1} is ${row.rank}`;
    if (i && row.implied_value_usd > board[i - 1]!.implied_value_usd) return `row ${i + 1} outranks row ${i} on implied value`;
    if (!Number.isSafeInteger(row.implied_value_usd) || row.implied_value_usd <= 0) return `${row.slug} has invalid implied value`;
    if (row.farm_steps.length < 3 || row.farm_steps.length > 12) return `${row.slug} has ${row.farm_steps.length} farm steps`;
    for (const step of row.farm_steps) if (step.length < 20 || step.length > 600) return `${row.slug} has an invalid farm step length`;
  }
  return null;
}

export function dataScript(radar: RadarData): string {
  return `window.RADAR=${JSON.stringify(radar)};\n`;
}
