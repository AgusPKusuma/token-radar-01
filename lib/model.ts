// The token radar's model: one snapshot of the protocol universe in, one ranked board out.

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

export interface ModelConstants {
  base_multiple: number;
  growth_weight: number;
  growth_floor: number;
  growth_cap: number;
  maturity_floor: number;
  maturity_range: number;
  maturity_days: number;
  unknown_age_days: number;
}

export const MODEL: ModelConstants = {
  base_multiple: 0.25,
  growth_weight: 0.5,
  growth_floor: -60,
  growth_cap: 120,
  maturity_floor: 0.6,
  maturity_range: 0.4,
  maturity_days: 1095,
  unknown_age_days: 365,
};

export const MODEL_VERSION = 'radar-3';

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
  token_status: 'live' | 'pre-token';
  farm_verdict: string;
  age_days: number | null;
  years_listed: number | null;
  implied_value_usd: number;
  valuation_basis: string;
  base_multiple: number;
  growth_pct: number;
  growth_multiplier: number;
  maturity_multiplier: number;
  cap_or_anchor_applied: string;
  farm_steps_detail: FarmStep[];
  model: {
    base_multiple: number;
    growth_pct: number;
    growth_multiplier: number;
    maturity_multiplier: number;
    age_days: number | null;
    years_listed: number | null;
    cap_or_anchor_applied: string;
  };
  farm_steps: string[];
}

export interface RadarRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  age_days: number | null;
  years_listed: number | null;
  implied_value_usd: number;
  token_status: 'live' | 'pre-token';
  farm_verdict: string;
  valuation_basis: string;
  base_multiple: number;
  growth_pct: number;
  growth_multiplier: number;
  maturity_multiplier: number;
  cap_or_anchor_applied: string;
  farm_steps_detail: FarmStep[];
  model: {
    base_multiple: number;
    growth_pct: number;
    growth_multiplier: number;
    maturity_multiplier: number;
    age_days: number | null;
    years_listed: number | null;
    cap_or_anchor_applied: string;
    growth_capped: boolean;
  };
  farm_steps: string[];
}

export interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  model: ModelConstants;
  model_version: string;
  watchlist_size: number;
  watchlist_covered: number;
  board_size: number;
  calibration: { chosen: string; candidates: { name: string; loo_log_error: number; loo_multiplicative_error: number }[]; sample_size: number };
  already_live: { slug: string; name: string; category: string | null; chains: string[]; tvl_usd: number; mcap_usd: number | null; symbol: string | null; gecko_id: string | null }[];
  protocol_statuses: { slug: string; name: string; status: string; reason: string }[];
  rows: RadarRow[];
}

export class SnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotError';
  }
}

const DAY_MS = 86_400_000;

function finite(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function fmtNum(n: number): string {
  return Math.round(n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

export function resolveAsOf(snapshot: Snapshot): string {
  if (typeof snapshot.as_of === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(snapshot.as_of)) {
    return snapshot.as_of;
  }
  let latest = '2025-01-01';
  for (const p of snapshot.protocols) {
    if (typeof p.listed_at === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(p.listed_at)) {
      if (p.listed_at > latest) latest = p.listed_at;
    }
  }
  return latest;
}

export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const a = Date.parse(`${asOf}T00:00:00Z`);
  const b = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.floor((a - b) / DAY_MS));
}

export function impliedValue(protocol: SnapshotProtocol, asOf: string, model: ModelConstants, effectiveMultiple = model.base_multiple, valuationModel = 'fixed 0.25 baseline'): { implied: number; growthPct: number; growthMult: number; maturityMult: number; age: number | null; yearsListed: number | null; basis: string; capApplied: string; growthCapped: boolean } {
  const age = ageDays(asOf, protocol.listed_at);
  const yearsListed = age !== null ? Number((age / 365.25).toFixed(2)) : null;
  const rawGrowth = finite(protocol.change_7d, 0);
  const growthCapped = rawGrowth > model.growth_cap || rawGrowth < model.growth_floor;
  const growthPct = Math.min(model.growth_cap, Math.max(model.growth_floor, rawGrowth));
  const growthMult = 1 + (growthPct / 100) * model.growth_weight;
  const ageForModel = age ?? model.unknown_age_days;
  const maturityMult = model.maturity_floor + (Math.min(Math.max(ageForModel, 0), model.maturity_days) / model.maturity_days) * model.maturity_range;
  const base = protocol.tvl_usd * effectiveMultiple;
  const rawModelVal = Math.max(1, Math.round(base * growthMult * maturityMult));

  const hasMarketCap = protocol.mcap_usd !== null && protocol.mcap_usd > 0;
  if (hasMarketCap) {
    const mcap = protocol.mcap_usd!;
    const implied = Math.max(1, Math.min(mcap, rawModelVal));
    const basis = `Computed from TVL ($${fmtNum(protocol.tvl_usd)}), fitted TVL multiple (${effectiveMultiple.toFixed(6)} from ${valuationModel}), 7d change (${growthPct}%), and maturity (${age ?? model.unknown_age_days}d), capped by market cap ($${fmtNum(mcap)}).`;
    const capApplied = rawModelVal > mcap ? `Capped by live Market Cap ($${fmtNum(mcap)}), raw model was $${fmtNum(rawModelVal)}` : `Anchored by live Market Cap ($${fmtNum(mcap)}), model value $${fmtNum(rawModelVal)} used`;
    return { implied, growthPct, growthMult, maturityMult, age, yearsListed, basis, capApplied, growthCapped };
  } else {
    const basis = `Computed from TVL ($${fmtNum(protocol.tvl_usd)}), fitted TVL multiple (${effectiveMultiple.toFixed(6)} from ${valuationModel}), 7d change (${growthPct}%), and maturity (${age ?? model.unknown_age_days}d); no positive market cap is recorded.`;
    const capApplied = hasToken(protocol) ? 'No positive market cap recorded; token presence is indicated by symbol or Gecko ID.' : 'None (no token identifier or market cap recorded).';
    return { implied: rawModelVal, growthPct, growthMult, maturityMult, age, yearsListed, basis, capApplied, growthCapped };
  }
}

const VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
const WRAPPED_STAKED = /\b(wrapped|staked|staking|restaked|bridged)\b/i;
const EXCHANGES = /^(binance|coinbase|bybit|kraken|bitget|okx|bitfinex|gemini)\b/i;
const NON_LAUNCH_CATEGORIES = /^(bridge|canonical bridge|liquid staking|liquid restaking|restaked btc|cex|chain|layer\s?1|layer\s?2|blockchain)$/i;

function hasToken(p: SnapshotProtocol): boolean {
  return !!p.symbol || !!p.gecko_id || (p.mcap_usd !== null && p.mcap_usd > 0);
}

export function isRankable(p: SnapshotProtocol): boolean {
  const category = (p.category ?? '').trim();
  const chains = p.chains.map((c) => c.toLowerCase());
  return !NON_LAUNCH_CATEGORIES.test(category) && !VERSIONED.test(p.name) && !WRAPPED_STAKED.test(p.name) && !EXCHANGES.test(p.name) && !chains.some((c) => c === p.name.toLowerCase() || c === p.slug.toLowerCase());
}

interface CalibrationDatum { protocol: SnapshotProtocol; logTvl: number; logMcap: number; ratio: number; category: string }
interface ModelFit { name: string; alpha: number; beta: number; globalRatio: number; categoryRatios: Map<string, { ratio: number; count: number }> }
type Calibration = RadarData['calibration'] & { sample_size: number; fit: ModelFit };
const CATEGORY_SHRINKAGE = 10;
const MODEL_NAMES = ['Log-linear regression', 'Category median with global shrinkage', 'Fixed 0.25 baseline'];
const round6 = (v: number): number => Number.isFinite(v) ? Math.round(v * 1e6) / 1e6 : 0;
function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}
function calibrationData(protocols: SnapshotProtocol[]): CalibrationDatum[] {
  return protocols.filter((p) => hasToken(p) && p.tvl_usd > 0 && (p.mcap_usd ?? 0) > 0).map((protocol) => ({
    protocol,
    logTvl: Math.log(protocol.tvl_usd),
    logMcap: Math.log(protocol.mcap_usd!),
    ratio: protocol.mcap_usd! / protocol.tvl_usd,
    category: (protocol.category ?? 'Unassigned').trim() || 'Unassigned',
  })).filter((d) => Number.isFinite(d.ratio) && d.ratio > 0);
}
function fitModels(rows: CalibrationDatum[]): ModelFit[] {
  const globalRatio = rows.length ? median(rows.map((r) => r.ratio)) : 0.25;
  const categoryRatios = new Map<string, { ratio: number; count: number }>();
  const grouped = new Map<string, number[]>();
  for (const row of rows) {
    const values = grouped.get(row.category) ?? [];
    values.push(row.ratio);
    grouped.set(row.category, values);
  }
  for (const [category, ratios] of grouped) categoryRatios.set(category, { ratio: median(ratios), count: ratios.length });
  let beta = 1;
  let alpha = Math.log(globalRatio);
  if (rows.length >= 2) {
    const meanX = rows.reduce((s, r) => s + r.logTvl, 0) / rows.length;
    const meanY = rows.reduce((s, r) => s + r.logMcap, 0) / rows.length;
    const varianceX = rows.reduce((s, r) => s + (r.logTvl - meanX) ** 2, 0);
    const covariance = rows.reduce((s, r) => s + (r.logTvl - meanX) * (r.logMcap - meanY), 0);
    if (varianceX > 0) beta = covariance / varianceX;
    alpha = meanY - beta * meanX;
  }
  return MODEL_NAMES.map((name) => ({ name, alpha, beta, globalRatio, categoryRatios }));
}
function predictMarketCap(row: CalibrationDatum, fit: ModelFit): number {
  if (fit.name === MODEL_NAMES[0]) return Math.exp(fit.alpha + fit.beta * row.logTvl);
  if (fit.name === MODEL_NAMES[1]) {
    const local = fit.categoryRatios.get(row.category);
    const weight = local ? local.count / (local.count + CATEGORY_SHRINKAGE) : 0;
    return row.protocol.tvl_usd * (weight * (local?.ratio ?? fit.globalRatio) + (1 - weight) * fit.globalRatio);
  }
  return row.protocol.tvl_usd * 0.25;
}
function leaveOneOut(rows: CalibrationDatum[]): RadarData['calibration']['candidates'] {
  const totals = MODEL_NAMES.map(() => 0);
  for (let i = 0; i < rows.length; i++) {
    const training = rows.filter((_, j) => j !== i);
    const fits = fitModels(training);
    for (let m = 0; m < fits.length; m++) {
      const predicted = Math.max(1e-12, predictMarketCap(rows[i]!, fits[m]!));
      totals[m] = totals[m]! + Math.abs(Math.log(predicted / rows[i]!.protocol.mcap_usd!));
    }
  }
  return MODEL_NAMES.map((name, i) => {
    const logError = rows.length ? totals[i]! / rows.length : 0;
    return { name, loo_log_error: round6(logError), loo_multiplicative_error: round6(Math.exp(logError)) };
  });
}
function valueMultiple(protocol: SnapshotProtocol, fit: ModelFit): number {
  if (fit.name === MODEL_NAMES[0]) {
    if (protocol.tvl_usd <= 0) return fit.globalRatio;
    return Math.exp(fit.alpha + fit.beta * Math.log(protocol.tvl_usd)) / protocol.tvl_usd;
  }
  if (fit.name === MODEL_NAMES[1]) {
    const category = (protocol.category ?? 'Unassigned').trim() || 'Unassigned';
    const local = fit.categoryRatios.get(category);
    const weight = local ? local.count / (local.count + CATEGORY_SHRINKAGE) : 0;
    return weight * (local?.ratio ?? fit.globalRatio) + (1 - weight) * fit.globalRatio;
  }
  return 0.25;
}
export function fitCalibration(protocols: SnapshotProtocol[]): Calibration {
  const rows = calibrationData(protocols);
  const candidates = leaveOneOut(rows);
  const chosen = [...candidates].sort((a, b) => a.loo_log_error - b.loo_log_error || a.name.localeCompare(b.name))[0]!;
  const fit = fitModels(rows).find((m) => m.name === chosen.name)!;
  return { chosen: chosen.name, candidates, sample_size: rows.length, fit };
}

function bySlug(protocols: SnapshotProtocol[]): Map<string, SnapshotProtocol> {
  return new Map(protocols.map((p) => [p.slug, p]));
}

export function buildBoard(snapshot: Snapshot, model: ModelConstants = MODEL, selectedFit: ModelFit = fitModels([])[2]!): BoardRow[] {
  const asOf = resolveAsOf(snapshot);
  const index = bySlug(snapshot.protocols);
  const chosen = new Map<string, SnapshotProtocol>();

  for (const slug of snapshot.watchlist) {
    const p = index.get(slug);
    if (p !== undefined && !hasToken(p)) chosen.set(slug, p);
  }

  const others = snapshot.protocols
    .filter((p) => !chosen.has(p.slug) && !hasToken(p) && isRankable(p))
    .sort((a, b) => b.tvl_usd - a.tvl_usd || (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0));

  for (const p of others) {
    chosen.set(p.slug, p);
  }

  const scored = [...chosen.values()].map((p) => {
    const multiple = valueMultiple(p, selectedFit);
    const { implied, growthPct, growthMult, maturityMult, age, yearsListed, basis, capApplied, growthCapped } = impliedValue(p, asOf, model, multiple, selectedFit.name);
    const tokenStatus: 'live' | 'pre-token' = hasToken(p) ? 'live' : 'pre-token';
    const farmVerdict = tokenStatus === 'live' ? 'SKIP — token recorded; this is not a pre-token farm candidate.' : !isRankable(p) ? 'SKIP — bridge, wrapped/staked asset, exchange, or chain category.' : 'FARM — eligible launch candidate; actions below are category-specific.';
    const steps = farmSteps(p, age);
    return { p, implied, multiple, growthPct, growthMult, maturityMult, age, yearsListed, basis, capApplied, growthCapped, tokenStatus, farmVerdict, steps };
  });

  scored.sort((a, b) => b.implied - a.implied || (a.p.slug < b.p.slug ? -1 : a.p.slug > b.p.slug ? 1 : 0));

  return scored.map((s, i) => ({
    rank: i + 1,
    slug: s.p.slug,
    name: s.p.name,
    category: s.p.category,
    chains: s.p.chains,
    tvl_usd: s.p.tvl_usd,
    change_7d: s.p.change_7d,
    mcap_usd: s.p.mcap_usd,
    listed_at: s.p.listed_at,
    gecko_id: s.p.gecko_id,
    symbol: s.p.symbol,
    token_status: s.tokenStatus,
    farm_verdict: s.farmVerdict,
    age_days: s.age,
    years_listed: s.yearsListed,
    implied_value_usd: s.implied,
    valuation_basis: s.basis,
    base_multiple: s.multiple,
    growth_pct: s.growthPct,
    growth_multiplier: round4(s.growthMult),
    maturity_multiplier: round4(s.maturityMult),
    cap_or_anchor_applied: s.capApplied,
    farm_steps_detail: s.steps,
    model: {
      base_multiple: s.multiple,
      growth_pct: s.growthPct,
      growth_multiplier: round4(s.growthMult),
      maturity_multiplier: round4(s.maturityMult),
      age_days: s.age,
      years_listed: s.yearsListed,
      cap_or_anchor_applied: s.capApplied,
      growth_capped: s.growthCapped,
    },
    farm_steps: s.steps.map(stepText),
  }));
}

const round4 = (n: number): number => Math.round(n * 1e4) / 1e4;

export function stepText(step: FarmStep): string {
  let s = `${step.text} Cost: ${step.cost}. Time: ${step.time}.`;
  if (s.length > 600) s = `${s.slice(0, 596)}...`;
  if (s.length < 20) s = `${s} Hold the position and check the protocol's own page for updates.`;
  return s;
}

function chainOf(p: SnapshotProtocol): string {
  return p.chains.length > 0 ? p.chains[0]! : 'its main chain';
}

function capitalFor(p: SnapshotProtocol): number {
  if (p.tvl_usd >= 5_000_000_000) return 250;
  if (p.tvl_usd >= 1_000_000_000) return 150;
  if (p.tvl_usd >= 100_000_000) return 100;
  return 50;
}

function holdDaysFor(age: number | null): number {
  if (age === null) return 30;
  if (age < 180) return 60;
  if (age < 365) return 45;
  return 30;
}

function actionFor(p: SnapshotProtocol, capital: number, chain: string): string {
  const c = (p.category ?? '').toLowerCase();
  const name = p.name;
  if (c.includes('lend') || c.includes('cdp') || c.includes('collateral')) return `Supply $${capital} of USDC to ${name} on ${chain} and keep the position open.`;
  if (c.includes('dex') || c.includes('yield') || c.includes('leveraged farm')) return `Provide $${capital} of liquidity to ${name}'s main pool on ${chain}, choose a deep stable or major-asset pair, and keep the position open.`;
  if (c.includes('bridge')) return `Bridge $${capital} of USDC to ${chain} through ${name} and use the bridged funds in its app.`;
  if (c.includes('staking') || c.includes('restak')) return `Stake $${capital} of the chain's staking asset through ${name} and keep the receipt.`;
  if (c.includes('perpetual') || c.includes('derivative')) return `Deposit $${capital} of USDC as margin on ${name} and open one small hedge.`;
  if (c.includes('prediction')) return `Fund $${capital} on ${name}, place a small position in a liquid market, then close it after recording the transaction.`;
  if (c.includes('oracle')) return `Use ${name}'s public dashboard or test environment on ${chain}; submit a sample query only if its published interface permits it.`;
  if (c.includes('privacy')) return `Complete one low-value private transfer or proof workflow in ${name} on ${chain}, and retain the transaction receipt.`;
  if (c.includes('gaming') || c.includes('nft')) return `Complete one low-cost in-app action on ${name} on ${chain} and retain the transaction receipt.`;
  if (c.includes('curator') || c.includes('allocator')) return `Deposit $${capital} into a ${name} vault on ${chain} and keep the shares.`;
  if (c.includes('stable')) return `Mint or deposit $${capital} of the stable asset through ${name} on ${chain}.`;
  if (c.includes('rwa')) return `Mint $${capital} of the protocol's yield asset on ${chain} and hold it.`;
  if (c.includes('insurance')) return `Buy $${capital} of cover from ${name} on ${chain} and keep the policy.`;
  return `Deposit $${capital} of USDC into ${name} on ${chain} and keep the position open.`;
}

export function farmSteps(p: SnapshotProtocol, age: number | null): FarmStep[] {
  const chain = chainOf(p);
  const capital = capitalFor(p);
  const hold = holdDaysFor(age);
  const action = actionFor(p, capital, chain);
  return [
    {
      text: `Use a fresh wallet that holds only the funds you plan to farm, and keep its seed phrase offline.`,
      cost: 'under $3 of gas for the first transaction',
      time: '5 minutes',
      capital_usd: 0,
      gas_usd: 3,
      times_per_month: 1,
      minutes: 5,
      days: 0,
    },
    {
      text: action,
      cost: `$${capital} of capital and about $${capital >= 150 ? 8 : 4} of gas`,
      time: '15 minutes to set up',
      capital_usd: capital,
      gas_usd: capital >= 150 ? 8 : 4,
      times_per_month: 1,
      minutes: 15,
      days: 0,
    },
    {
      text: `Make one qualifying action each week, such as a deposit, a borrow, a swap or a vote.`,
      cost: 'about $2 of gas a week',
      time: '10 minutes a week',
      capital_usd: 0,
      gas_usd: 2,
      times_per_month: 4,
      minutes: 10,
      days: 0,
    },
    {
      text: `Hold the position for at least ${hold} days so the activity is counted in more than one snapshot.`,
      cost: `the $${capital} stays in the position`,
      time: `${hold} days`,
      capital_usd: 0,
      gas_usd: 0,
      times_per_month: 1,
      minutes: 0,
      days: hold,
    },
    {
      text: `Before you withdraw, open the protocol's own points or rewards page and claim only from the link it publishes.`,
      cost: 'no fee to check, and never pay to claim',
      time: '10 minutes',
      capital_usd: 0,
      gas_usd: 0,
      times_per_month: 1,
      minutes: 10,
      days: 0,
    },
  ];
}

export function radarRow(row: BoardRow): RadarRow {
  return {
    rank: row.rank,
    slug: row.slug,
    name: row.name,
    category: row.category,
    chains: row.chains,
    tvl_usd: row.tvl_usd,
    change_7d: row.change_7d,
    mcap_usd: row.mcap_usd,
    listed_at: row.listed_at,
    age_days: row.age_days,
    years_listed: row.years_listed,
    implied_value_usd: row.implied_value_usd,
    token_status: row.token_status,
    farm_verdict: row.farm_verdict,
    valuation_basis: row.valuation_basis,
    base_multiple: row.base_multiple,
    growth_pct: row.growth_pct,
    growth_multiplier: row.growth_multiplier,
    maturity_multiplier: row.maturity_multiplier,
    cap_or_anchor_applied: row.cap_or_anchor_applied,
    farm_steps_detail: row.farm_steps_detail,
    model: row.model,
    farm_steps: row.farm_steps,
  };
}

export function buildRadar(snapshot: Snapshot, model: ModelConstants = MODEL): { board: BoardRow[]; radar: RadarData } {
  const calibration = fitCalibration(snapshot.protocols);
  const board = buildBoard(snapshot, model, calibration.fit);
  const asOf = resolveAsOf(snapshot);
  const ranked = new Set(board.map((row) => row.slug));
  const watchlist = new Set(snapshot.watchlist);
  const protocol_statuses = snapshot.protocols.map((p) => {
    if (hasToken(p)) return { slug: p.slug, name: p.name, status: 'already live · excluded from launch ranking', reason: `A token identifier or positive market cap is recorded (${[p.symbol, p.gecko_id, p.mcap_usd && p.mcap_usd > 0 ? 'positive market cap' : null].filter(Boolean).join(', ')}); shown in the separate already-live table.` };
    if (ranked.has(p.slug)) return { slug: p.slug, name: p.name, status: 'ranked · no token recorded', reason: watchlist.has(p.slug) ? 'Required watchlist slug; included in the pre-token launch board.' : 'Eligible pre-token launch candidate; included in the ranked board.' };
    if (!isRankable(p)) return { slug: p.slug, name: p.name, status: 'skipped · non-launch asset', reason: `Category/name/chain identifies a bridge, wrapped or staked asset, exchange, or chain (${p.category ?? 'uncategorized'}).` };
    return { slug: p.slug, name: p.name, status: 'skipped · not selected', reason: 'Eligible, but outside the ranked board selection.' };
  });
  const already_live = snapshot.protocols.filter(hasToken).map((p) => ({ slug: p.slug, name: p.name, category: p.category, chains: p.chains, tvl_usd: p.tvl_usd, mcap_usd: p.mcap_usd, symbol: p.symbol, gecko_id: p.gecko_id }));
  const radar: RadarData = {
    as_of: asOf,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model,
    model_version: MODEL_VERSION,
    watchlist_size: snapshot.watchlist.length,
    watchlist_covered: snapshot.watchlist.filter((slug) => ranked.has(slug)).length,
    board_size: board.length,
    calibration: { chosen: calibration.chosen, candidates: calibration.candidates, sample_size: calibration.sample_size },
    already_live,
    protocol_statuses,
    rows: board.map(radarRow),
  };
  return { board, radar };
}

export function parseSnapshot(text: string): Snapshot {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new SnapshotError('snapshot.json is not JSON');
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new SnapshotError('snapshot.json is not a JSON object');
  const o = raw as Record<string, unknown>;
  const as_of = typeof o.as_of === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(o.as_of) ? o.as_of : undefined;
  if (typeof o.source !== 'string') throw new SnapshotError('snapshot.json has no source');
  if (typeof o.floor_usd !== 'number' || !Number.isSafeInteger(o.floor_usd) || o.floor_usd <= 0) throw new SnapshotError('snapshot.json has no floor_usd');
  if (!Array.isArray(o.protocols)) throw new SnapshotError('snapshot.json has no protocols array');
  if (!Array.isArray(o.watchlist) || o.watchlist.some((s) => typeof s !== 'string')) throw new SnapshotError('snapshot.json has no watchlist of slugs');
  const protocols = o.protocols.map((v, i) => {
    if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new SnapshotError(`snapshot.json's protocol ${i} is not an object`);
    const p = v as Record<string, unknown>;
    if (typeof p.slug !== 'string' || typeof p.name !== 'string' || typeof p.tvl_usd !== 'number' || !Number.isFinite(p.tvl_usd)) {
      throw new SnapshotError(`snapshot.json's protocol ${i} lacks a slug, a name or a TVL`);
    }
    return {
      slug: p.slug,
      name: p.name,
      category: typeof p.category === 'string' ? p.category : null,
      chains: Array.isArray(p.chains) ? p.chains.filter((c): c is string => typeof c === 'string') : [],
      tvl_usd: p.tvl_usd,
      change_7d: typeof p.change_7d === 'number' && Number.isFinite(p.change_7d) ? p.change_7d : null,
      mcap_usd: typeof p.mcap_usd === 'number' && Number.isFinite(p.mcap_usd) ? p.mcap_usd : null,
      listed_at: typeof p.listed_at === 'string' ? p.listed_at : null,
      gecko_id: typeof p.gecko_id === 'string' ? p.gecko_id : null,
      symbol: typeof p.symbol === 'string' ? p.symbol : null,
    };
  });
  return {
    as_of,
    source: o.source,
    floor_usd: o.floor_usd,
    protocols,
    watchlist: o.watchlist as string[],
  };
}

export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  const slugs = new Set(board.map((r) => r.slug));
  const missing = snapshot.watchlist.filter((s) => !slugs.has(s));
  if (missing.length > 0) return `the board misses ${missing.length} watchlist slug${missing.length === 1 ? '' : 's'}: ${missing.slice(0, 5).join(', ')}`;
  const ranks = board.map((r) => r.rank).sort((a, b) => a - b);
  for (let i = 0; i < ranks.length; i++) if (ranks[i] !== i + 1) return `rank ${i + 1} is ${ranks[i]}`;
  for (let i = 1; i < board.length; i++) if (board[i]!.implied_value_usd > board[i - 1]!.implied_value_usd) return `row ${i + 1} outranks row ${i} on implied value`;
  if (board.length >= 2 && board[0]!.implied_value_usd === board[board.length - 1]!.implied_value_usd) {
    return `all ${board.length} rows share the same implied value $${board[0]!.implied_value_usd}: a board that ranks nothing by value is not a ranking`;
  }
  for (const r of board) {
    const steps = r.farm_steps;
    if (steps.length < 3 || steps.length > 12) return `${r.slug} has ${steps.length} farm steps`;
    for (const s of steps) {
      if (s.length < 20 || s.length > 600) return `${r.slug} has a farm step of ${s.length} characters`;
      if (!s.toLowerCase().includes('cost:') || !s.toLowerCase().includes('time:')) return `${r.slug} farm step lacks cost or time specification`;
    }
    if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0) return `${r.slug} has implied value ${r.implied_value_usd}`;
  }
  return null;
}

export function dataScript(radar: RadarData): string {
  return `window.RADAR=${JSON.stringify(radar)};\n`;
}
