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
    candidates: { name: string; loo_log_error: number; loo_multiplicative_error: number }[];
    fitted: FittedModel;
    verdict_thresholds: { change_7d_min: number; lower_value_usd_min: number; adaptive: boolean; note: string };
  };
  already_live: { slug: string; name: string; category: string | null; chains: string[]; tvl_usd: number; mcap_usd: number | null; symbol: string | null; gecko_id: string | null }[];
  protocol_statuses: { slug: string; name: string; status: string; reason: string }[];
  rows: BoardRow[];
}

export class SnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotError';
  }
}

const DAY_MS = 86_400_000;
const MODEL_NAMES = ['TVL-only log-log', 'TVL + clipped change + log age', 'TVL + clipped change + log age + shrunk category residual'];
const EXCLUDED_CATEGORIES = /^(bridge|canonical bridge|liquid staking|liquid restaking|restaked btc|cex|chain|layer\s?1|layer\s?2|blockchain)$/i;
const VERSIONED = /\s(v\d+(\.\d+)?|\d+\.\d+)$/i;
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
  const chainNames = p.chains.map(c => c.toLowerCase());
  return VERSIONED.test(p.name) || chainNames.some(c => c === p.name.toLowerCase() || c === p.slug.toLowerCase());
}

export function isRankable(p: SnapshotProtocol): boolean {
  return !excludedCategory(p) && !structuralExclusion(p);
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

function calibrate(protocols: SnapshotProtocol[], asOf: string): { candidates: RadarData['calibration']['candidates']; fit: FitInternal; publicFit: FittedModel; sampleSize: number } {
  const rows = datum(protocols);
  const candidates = MODEL_NAMES.map((name, modelIndex) => {
    let total = 0;
    for (let i = 0; i < rows.length; i++) {
      const training = rows.filter((_, j) => j !== i);
      const foldFit = fitModel(training, modelIndex, asOf);
      total += Math.abs(predictLog(rows[i]!.protocol, foldFit, asOf) - rows[i]!.target);
    }
    const error = rows.length ? total / rows.length : 0;
    return { name, loo_log_error: round6(error), loo_multiplicative_error: round6(Math.exp(error)) };
  });
  const best = [...candidates].sort((a, b) => a.loo_log_error - b.loo_log_error || a.name.localeCompare(b.name))[0]!;
  const index = MODEL_NAMES.indexOf(best.name);
  const fit = fitModel(rows, index, asOf);
  return { candidates, fit, publicFit: publicFit(fit), sampleSize: rows.length };
}

function gasEstimate(p: SnapshotProtocol): { cost: string; dollars: number; tier: string } {
  const chain = p.chains[0] ?? 'its primary chain';
  if (/^ethereum$/i.test(chain)) return { cost: 'Ethereum mainnet estimate: $8-$18 gas', dollars: 12, tier: 'Ethereum mainnet' };
  return { cost: `Other-chain estimate (${chain}): $0.10-$2 gas`, dollars: 1, tier: 'other chains' };
}

function capitalFor(p: SnapshotProtocol): number {
  if (p.tvl_usd >= 1_000_000_000) return 150;
  if (p.tvl_usd >= 100_000_000) return 100;
  return 50;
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
  const chain = p.chains[0] ?? 'its primary chain';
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
  const step = (text: string, cost: string, time: string, capitalUsd: number, gasUsd: number, repeats = 1, minutes: number, elapsedDays = 0): FarmStep => ({ text, cost, time, capital_usd: capitalUsd, gas_usd: gasUsd, times_per_month: repeats, minutes, days: elapsedDays });
  return [
    step('Create a separate wallet for this activity, write its recovery phrase offline, and fund only the amount you intend to use.', 'Cost: $0; no on-chain action.', 'Time: 5 minutes.', 0, 0, 1, 5),
    step(setup, `Cost: $${capital} capital; ${gas.cost}.`, 'Time: about 15 minutes.', capital, gas.dollars, 1, 15),
    step(weekly, `Cost: ${gas.cost} per action.`, 'Time: about 10 minutes weekly.', 0, gas.dollars, 4, 10),
    step(`Check the ${name} position page weekly and keep the position active for ${days} days unless its published risk controls require an exit.`, `Cost: $${capital} remains committed; no extra gas to check.`, `Time: ${days} days elapsed.`, 0, 0, 1, 0, days),
    step(close, `Cost: ${gas.cost} for an on-chain exit; verify the app's displayed fee first.`, 'Time: about 10 minutes.', 0, gas.dollars, 1, 10),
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

function chooseThresholds(rows: { p: SnapshotProtocol; value: number }[]): RadarData['calibration']['verdict_thresholds'] {
  let changeMin = -10;
  let valueMin = 5_000_000;
  const rankable = rows.filter(r => isRankable(r.p));
  const classify = (c: number, v: number) => rankable.filter(r => (r.p.change_7d === null || r.p.change_7d >= c) && r.value >= v).length;
  let count = classify(changeMin, valueMin);
  const n = rankable.length;
  let adaptive = false;
  let note = 'FARM when change_7d >= -10 (or null) and implied value divided by the LOO factor >= $5,000,000.';
  if (n > 0 && (count < Math.ceil(n * 0.1) || n - count < Math.ceil(n * 0.1))) {
    adaptive = true;
    const changes = rankable.map(r => r.p.change_7d === null ? 120 : Math.max(-60, Math.min(120, r.p.change_7d)));
    const values = rankable.map(r => r.value);
    if (count < Math.ceil(n * 0.1)) {
      changeMin = quantile(changes, 0.2);
      valueMin = quantile(values, 0.2);
      note = 'Adaptive board rule: default FARM share was under 10%; change and lower-value thresholds use board 20th-percentile quantiles.';
    } else {
      changeMin = quantile(changes, 0.8);
      valueMin = quantile(values, 0.8);
      note = 'Adaptive board rule: default SKIP share was under 10%; change and lower-value thresholds use board 80th-percentile quantiles.';
    }
  }
  return { change_7d_min: changeMin, lower_value_usd_min: valueMin, adaptive, note };
}

function verdict(p: SnapshotProtocol, lowerValue: number, thresholds: RadarData['calibration']['verdict_thresholds']): { text: string; reason: string } {
  if (excludedCategory(p)) return { text: 'SKIP', reason: `Category ${p.category} is non-rankable under the category rule.` };
  if (structuralExclusion(p)) return { text: 'SKIP', reason: 'Structural rule marks this protocol as a versioned product or chain record.' };
  if (p.change_7d !== null && p.change_7d < thresholds.change_7d_min) return { text: 'SKIP', reason: `Fail: 7-day change ${p.change_7d}% is below the ${thresholds.change_7d_min}% threshold.` };
  if (lowerValue < thresholds.lower_value_usd_min) return { text: 'SKIP', reason: `Fail: implied value divided by the LOO factor is $${Math.round(lowerValue).toLocaleString('en-US')}, below the $${Math.round(thresholds.lower_value_usd_min).toLocaleString('en-US')} threshold.` };
  return { text: 'FARM', reason: 'Passes category, change, and lower-value thresholds.' };
}

export function buildRadar(snapshot: Snapshot): { board: BoardRow[]; radar: RadarData } {
  const asOf = resolveAsOf(snapshot);
  const calibration = calibrate(snapshot.protocols, asOf);
  const factor = calibration.candidates.find(c => c.name === calibration.fit.name)!.loo_multiplicative_error;
  const index = new Map(snapshot.protocols.map(p => [p.slug, p]));
  const selected = new Map<string, SnapshotProtocol>();
  for (const slug of snapshot.watchlist) {
    const p = index.get(slug);
    if (p && !hasToken(p)) selected.set(slug, p);
  }
  for (const p of snapshot.protocols) if (!hasToken(p) && isRankable(p)) selected.set(p.slug, p);
  const scored = [...selected.values()].map(p => {
    const implied = Math.max(1, Math.min(100_000_000_000_000, Math.round(Math.exp(predictLog(p, calibration.fit, asOf)))));
    return { p, implied, lower: implied / factor, age: ageDays(asOf, p.listed_at), years: yearsListed(asOf, p) };
  });
  const thresholds = chooseThresholds(scored.map(r => ({ p: r.p, value: r.lower })));
  const board = scored.map(r => {
    const decision = verdict(r.p, r.lower, thresholds);
    const effect = calibration.fit.categoryEffects.get((r.p.category ?? 'Unassigned').trim() || 'Unassigned');
    const usesExtended = calibration.fit.featureNames.length === 4;
    const x = vectorFor(r.p, asOf, usesExtended, calibration.fit.changeMedian, calibration.fit.logAgeMedian);
    const coeff = calibration.fit.coefficients;
    const equation = `${round6(coeff[0]!)} + ${round6(coeff[1]!)}*ln(TVL)`
      + (usesExtended ? ` + ${round6(coeff[2]!)}*change_7d_clipped + ${round6(coeff[3]!)}*log1p_years_listed` : '')
      + (calibration.fit.name === MODEL_NAMES[2] ? ` + category_adjustment(${round6(effect?.adjustment ?? 0)})` : '');
    const inputs = [`ln(TVL USD)=${round6(Math.log(Math.max(1, r.p.tvl_usd)))}`]
      .concat(usesExtended ? [`change_7d_clipped=${round6(x[2]!)}`, `log1p_years_listed=${round6(x[3]!)}`] : [])
      .concat(calibration.fit.name === MODEL_NAMES[2] ? [`category residual adjustment=${round6(effect?.adjustment ?? 0)}`] : []);
    const basis = `Fitted ${calibration.fit.name}: log(value)=${equation}; used inputs: ${inputs.join(', ')}; estimate=$${r.implied}.`;
    const steps = farmSteps(r.p, r.age);
    return {
      rank: 0, slug: r.p.slug, name: r.p.name, category: r.p.category, chains: r.p.chains,
      tvl_usd: r.p.tvl_usd, change_7d: r.p.change_7d, mcap_usd: r.p.mcap_usd, listed_at: r.p.listed_at,
      gecko_id: r.p.gecko_id, symbol: r.p.symbol,
      farm_verdict: decision.text, farm_reason: decision.reason, age_days: r.age,
      years_listed: r.years === null ? null : Number(r.years.toFixed(2)), implied_value_usd: r.implied,
      valuation_basis: basis, farm_steps_detail: steps, farm_steps: steps.map(farmStepText),
    };
  }).sort((a, b) => b.implied_value_usd - a.implied_value_usd || a.slug.localeCompare(b.slug));
  board.forEach((row, i) => row.rank = i + 1);
  const ranked = new Set(board.map(r => r.slug));
  const watch = new Set(snapshot.watchlist);
  const protocol_statuses = snapshot.protocols.map(p => {
    if (hasToken(p)) return { slug: p.slug, name: p.name, status: 'token recorded; excluded from estimate board', reason: 'DefiLlama records a token identifier or positive market cap.' };
    const found = board.find(r => r.slug === p.slug);
    if (found) return { slug: p.slug, name: p.name, status: `${found.farm_verdict}; records no token`, reason: found.farm_reason };
    return { slug: p.slug, name: p.name, status: 'not selected', reason: 'Outside the covered token radar rows.' };
  });
  const already_live = snapshot.protocols.filter(hasToken).map(p => ({ slug: p.slug, name: p.name, category: p.category, chains: p.chains, tvl_usd: p.tvl_usd, mcap_usd: p.mcap_usd, symbol: p.symbol, gecko_id: p.gecko_id }));
  const radar: RadarData = {
    as_of: asOf, source: snapshot.source, floor_usd: snapshot.floor_usd,
    model_version: 'loo-regression-5', watchlist_size: snapshot.watchlist.length,
    watchlist_covered: snapshot.watchlist.filter(s => ranked.has(s)).length, board_size: board.length,
    calibration: { chosen: calibration.fit.name, sample_size: calibration.sampleSize, candidates: calibration.candidates, fitted: calibration.publicFit, verdict_thresholds: thresholds },
    already_live, protocol_statuses, rows: board,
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
