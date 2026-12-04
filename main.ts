import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { boardIssue, buildRadar, dataScript, parseSnapshot } from './lib/model.ts';
import { buildDossier } from './vendor/makefun-board.ts';

const here = fileURLToPath(new URL('.', import.meta.url));

const TEXT_MAX_BYTES = 65_536;
const SCREENSHOT_CAPS = { max: 4, max_bytes: 524_288 };
const IMAGE_NAME = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/;

const inputArg = (() => {
  const at = process.argv.indexOf('--input');
  if (at >= 0 && at + 1 < process.argv.length) return process.argv[at + 1]!;
  const withEquals = process.argv.find((a) => a.startsWith('--input='));
  if (withEquals !== undefined) return withEquals.slice(8);
  if (process.env.MAKEFUN_INPUT_DIR) return process.env.MAKEFUN_INPUT_DIR;
  return '/input';
})();

const inputResolved = resolve(inputArg);
const inputFile = inputResolved.endsWith('.json') ? inputResolved : resolve(inputResolved, 'snapshot.json');
if (!existsSync(inputFile)) {
  process.stderr.write(`token radar: no snapshot at ${inputFile}: pass --input <snapshot.json|directory> or mount the sealed /input\n`);
  process.exit(2);
}

const outputArg = (() => {
  const at = process.argv.indexOf('--output');
  if (at >= 0 && at + 1 < process.argv.length) return process.argv[at + 1]!;
  const withEquals = process.argv.find((a) => a.startsWith('--output='));
  if (withEquals !== undefined) return withEquals.slice(9);
  if (process.env.MAKEFUN_OUTPUT_DIR) return process.env.MAKEFUN_OUTPUT_DIR;
  return '/output';
})();

const out = resolve(outputArg);

const snapshot = parseSnapshot(readFileSync(inputFile, 'utf8'));
const before = buildRadar(snapshot).board;
const { board, radar } = buildRadar(snapshot);
const beforeBySlug = new Map(before.map(row => [row.slug, row]));
if (before.length !== board.length || board.some(row => {
  const prior = beforeBySlug.get(row.slug);
  return !prior || prior.rank !== row.rank || prior.implied_value_usd !== row.implied_value_usd;
})) throw new Error('Token-odds addition changed a rank or implied value');
const expectedTop = rows => rows.slice(0, 15).map(r => `${r.rank}|${r.slug}|${r.implied_value_usd}`);
if (JSON.stringify(expectedTop(before)) !== JSON.stringify(expectedTop(board))) throw new Error('Top 15 changed after token-odds addition');
if (board.length !== 195 || snapshot.watchlist.length !== 40 || radar.watchlist_covered !== 40) throw new Error('Required board/watchlist counts changed');
const verdictCounts = ['FARM', 'THIN', 'SKIP'].map(verdict => board.filter(row => row.farm_verdict === verdict).length);
if (JSON.stringify(verdictCounts) !== JSON.stringify([33, 118, 44])) throw new Error(`Required verdict counts changed: ${verdictCounts.join('/')}`);
const issue = boardIssue(board, snapshot);
if (issue !== null) {
  process.stderr.write(`token radar: the model wrote a board the gate refuses: ${issue}\n`);
  process.exit(1);
}

mkdirSync(out, { recursive: true });
writeFileSync(join(out, 'board.json'), `${JSON.stringify({ rows: board })}\n`);
writeFileSync(join(out, 'data.js'), dataScript(radar));

function copyFiles(from: string, to: string): string[] {
  if (!existsSync(from)) return [];
  mkdirSync(to, { recursive: true });
  const copied: string[] = [];
  for (const name of readdirSync(from)) {
    if (name.startsWith('.')) continue;
    const path = join(from, name);
    if (!statSync(path).isFile()) continue;
    copyFileSync(path, join(to, name));
    copied.push(name);
  }
  return copied;
}

copyFiles(join(here, 'dashboard'), join(out, 'dashboard'));
const shots = copyFiles(join(here, 'screenshots'), join(out, 'screenshots'));
if (shots.length < 3) {
  process.stderr.write(`token radar: screenshots/ holds ${shots.length} image${shots.length === 1 ? '' : 's'}: hand in 3, the board, a detail view and a filtered view\n`);
  process.exit(1);
}
for (const name of shots) {
  if (!IMAGE_NAME.test(name)) {
    process.stderr.write(`token radar: screenshots/${name}: a name is letters, digits and _ -, 1 to 128 characters\n`);
    process.exit(1);
  }
}

writeFileSync(join(out, 'dossier.json'), buildDossier(out, { text_max_bytes: TEXT_MAX_BYTES, screenshots: SCREENSHOT_CAPS, dashboard: { max_files: 400, max_bytes: 4_194_304 } }));

const farmCount = board.filter((r) => r.farm_verdict === 'FARM').length;
const thinCount = board.filter((r) => r.farm_verdict === 'THIN').length;
const skipCount = board.length - farmCount - thinCount;
const samplePlans = new Map<string, typeof board[number]>();
for (const row of board) if (row.category && !samplePlans.has(row.category)) samplePlans.set(row.category, row);

process.stdout.write(
  `token radar: ${snapshot.protocols.length} protocols, ${snapshot.watchlist.length} on the watchlist, ${board.length} rows scored; FARM ${farmCount}, THIN ${thinCount}, SKIP ${skipCount}\n` +
    `token radar: wrote ${join(out, 'board.json')}, ${join(out, 'data.js')}, ${join(out, 'dashboard')} (3 files), ${join(out, 'screenshots')} (${shots.length} images) and ${join(out, 'dossier.json')}\n`,
);
const oddsUnavailableCount = board.filter(row => row.token_odds === null).length;
process.stdout.write(`token radar: ${oddsUnavailableCount} rows show n/a for token odds (below the floor, not in the odds fit)\n`);
for (const [category, row] of [...samplePlans].slice(0, 4)) process.stdout.write(`sample plan [${category}] ${row.name}:\n${row.farm_steps.map((step, i) => `  ${i + 1}. ${step}`).join('\n')}\n`);
process.stdout.write(`token radar: top 15 before odds\n${before.slice(0, 15).map(r => `  ${r.rank}. ${r.name} (${r.slug}) $${r.implied_value_usd}`).join('\n')}\n`);
process.stdout.write(`token radar: top 15 after odds (asserted unchanged)\n${board.slice(0, 15).map(r => `  ${r.rank}. ${r.name} (${r.slug}) $${r.implied_value_usd}`).join('\n')}\n`);
const sentora = board.find(r => r.slug === 'sentora-curator');
if (sentora) {
  const f = sentora.factor_details, t = sentora.farm_totals;
  const exactCategory = f.category_used ? ` x ${f.category_factor.toFixed(6)}` : '';
  process.stdout.write(`Sentora full calculation: $${f.base_value_usd.toFixed(2)} x ${f.growth_factor.toFixed(6)} x ${f.age_factor.toFixed(6)}${exactCategory} = $${sentora.implied_value_usd} (recorded); detail factors rounded to 3 decimals\n`);
  process.stdout.write(`Sentora costs: gas $${t.gas_low_usd.toFixed(2)}-$${t.gas_high_usd.toFixed(2)} + 4% yearly charge $${t.capital_cost_usd.toFixed(2)} = $${t.total_cost_low_usd.toFixed(2)}-$${t.total_cost_high_usd.toFixed(2)}; capital $${t.capital_usd} excluded; breakeven 1 in ${Math.round(1 / t.breakeven_high)} to 1 in ${Math.round(1 / t.breakeven_low)} of implied value\n`);
}
process.stdout.write(`token radar: excluded counts ${JSON.stringify(radar.exclusion_counts)}\n`);
const odds = radar.token_odds_model;
process.stdout.write(
  `token odds held-out table (log loss lower is better; AUC higher is better)\n` +
  `test                 model loss  base loss  model AUC  base AUC\n` +
  `leave-one-out        ${odds.loo.model_log_loss.toFixed(3).padStart(10)}  ${odds.loo.baseline_log_loss.toFixed(3).padStart(9)}  ${odds.loo.model_auc.toFixed(3).padStart(9)}  ${odds.loo.baseline_auc.toFixed(3).padStart(8)}\n` +
  `older-to-newer       ${odds.chronological.model_log_loss.toFixed(3).padStart(10)}  ${odds.chronological.baseline_log_loss.toFixed(3).padStart(9)}  ${odds.chronological.model_auc.toFixed(3).padStart(9)}  ${odds.chronological.baseline_auc.toFixed(3).padStart(8)}\n` +
  `token odds beats both baseline tests: ${odds.beats_baseline_both}\n`,
);
const skipReasons = new Map<string, number>();
for (const row of board) if (row.farm_verdict === 'SKIP') skipReasons.set(row.farm_reason, (skipReasons.get(row.farm_reason) ?? 0) + 1);
process.stdout.write(`token radar: SKIP counts by reason ${JSON.stringify(Object.fromEntries(skipReasons))}\n`);
process.stdout.write('token radar: capital table (assumption): Ethereum $2,000 | Solana $500 | BNB Chain $750 | Lower-cost L2 $1,000 | Other chains $1,000\n');
