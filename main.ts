// Token Radar v6 entry point (Node 22, standard library only).
//
// Reads the sealed snapshot (MAKEFUN_INPUT_DIR, --input <file|dir>, or /input), builds the
// two-factor radar with lib/model.ts, writes board.json and data.js to the output directory
// (MAKEFUN_OUTPUT_DIR, --output, or /output), copies dashboard/ and screenshots/ alongside, and
// writes dossier.json last with the vendored make.fun library. The build runs the model twice
// and refuses to hand in anything if the two runs differ or the board fails its own checks.
//
//   MAKEFUN_INPUT_DIR=../token-radar-01-kit/input MAKEFUN_OUTPUT_DIR=out node main.ts

import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { boardIssue, buildRadar, dataScript, parseSnapshot } from './lib/model.ts';
import { buildDossier } from './vendor/makefun-board.ts';

const here = fileURLToPath(new URL('.', import.meta.url));

/** The scorer's own caps: the text cap shapes the bytes, the rest refuse. */
const TEXT_MAX_BYTES = 65_536;
const SCREENSHOT_CAPS = { max: 4, max_bytes: 524_288 };
const IMAGE_NAME = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/;

/** --name <value> out of the arguments, or the fallback. */
function arg(name: string, fallback: string): string {
  const at = process.argv.indexOf(`--${name}`);
  if (at >= 0 && at + 1 < process.argv.length) return process.argv[at + 1]!;
  const withEquals = process.argv.find((a) => a.startsWith(`--${name}=`));
  return withEquals === undefined ? fallback : withEquals.slice(name.length + 3);
}

const inputArg = arg('input', process.env.MAKEFUN_INPUT_DIR ?? '/input');
const inputFile = inputArg.endsWith('.json') ? inputArg : join(inputArg, 'snapshot.json');
if (!existsSync(inputFile)) {
  process.stderr.write(`token radar: no snapshot at ${inputFile}: pass --input <snapshot.json|directory> or set MAKEFUN_INPUT_DIR\n`);
  process.exit(2);
}
const out = arg('output', process.env.MAKEFUN_OUTPUT_DIR ?? '/output');

const snapshot = parseSnapshot(readFileSync(inputFile, 'utf8'));
const { board, radar } = buildRadar(snapshot);
const issue = boardIssue(board, snapshot);
if (issue !== null) {
  process.stderr.write(`token radar: the model wrote a board the gate refuses: ${issue}\n`);
  process.exit(1);
}
if (radar.watchlist_covered !== snapshot.watchlist.length) {
  process.stderr.write(`token radar: watchlist covered ${radar.watchlist_covered}/${snapshot.watchlist.length}\n`);
  process.exit(1);
}
if (board.length < 150 || board.length > 250) {
  process.stderr.write(`token radar: board has ${board.length} rows, outside the 150-250 this entry stands behind\n`);
  process.exit(1);
}

// Determinism self-check: a second full build must produce byte-identical board and data.
const boardJson = `${JSON.stringify({ rows: board })}\n`;
const dataJs = dataScript(radar);
const second = buildRadar(snapshot);
const sha = (text: string): string => createHash('sha256').update(text).digest('hex');
if (sha(boardJson) !== sha(`${JSON.stringify({ rows: second.board })}\n`) || sha(dataJs) !== sha(dataScript(second.radar))) {
  process.stderr.write('token radar: determinism self-check failed: two builds differ\n');
  process.exit(1);
}

mkdirSync(out, { recursive: true });
writeFileSync(join(out, 'board.json'), boardJson);
writeFileSync(join(out, 'data.js'), dataJs);

/** Copy one directory's regular files into `to`, skipping names that start with a dot. */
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

const dashFiles = copyFiles(join(here, 'dashboard'), join(out, 'dashboard'));
const dashBytes = dashFiles.reduce((sum, name) => sum + statSync(join(out, 'dashboard', name)).size, 0);
if (dashBytes >= TEXT_MAX_BYTES) {
  process.stderr.write(`token radar: dashboard source is ${dashBytes} bytes, at or over the ${TEXT_MAX_BYTES}-byte dossier text cap\n`);
  process.exit(1);
}
const shots = copyFiles(join(here, 'screenshots'), join(out, 'screenshots'));
if (shots.length < 3 || shots.length > 4) {
  process.stderr.write(`token radar: screenshots/ holds ${shots.length} images: hand in 3, the board, a detail view and a filtered view\n`);
  process.exit(1);
}
for (const name of shots) {
  if (!IMAGE_NAME.test(name)) {
    process.stderr.write(`token radar: screenshots/${name}: a name is letters, digits and . _ -, 1 to 128 characters\n`);
    process.exit(1);
  }
  const size = statSync(join(out, 'screenshots', name)).size;
  if (size > SCREENSHOT_CAPS.max_bytes) {
    process.stderr.write(`token radar: screenshots/${name} is ${size} bytes, over the ${SCREENSHOT_CAPS.max_bytes}-byte cap\n`);
    process.exit(1);
  }
}

// The dossier is written last: the scorer rebuilds it from this /output and compares bytes.
const dossier = buildDossier(out, { text_max_bytes: TEXT_MAX_BYTES, screenshots: SCREENSHOT_CAPS, dashboard: { max_files: 400, max_bytes: 4_194_304 } });
writeFileSync(join(out, 'dossier.json'), dossier);

const verdicts = { FARM: 0, THIN: 0, SKIP: 0 } as Record<string, number>;
for (const row of board) verdicts[row.farm_verdict] = (verdicts[row.farm_verdict] ?? 0) + 1;
const v = radar.validation as Record<string, number>;
const u = radar.universe as Record<string, number>;
process.stdout.write(
  `token radar v6 (two-factor): implied = value_if_launched x P(token recorded)\n` +
    `universe: ${u.total_protocols} protocols = ${u.token_recorded} token recorded + ${u.pre_token} pre-token; ` +
    `${u.mcap_peers} value peers; ${u.at_or_above_floor} at/above $${(u.floor_usd / 1e6).toFixed(0)}M floor (${u.pre_token_at_or_above_floor} pre-token)\n` +
    `board: ${board.length} rows, watchlist ${radar.watchlist_covered}/${snapshot.watchlist.length}, verdicts FARM ${verdicts.FARM} THIN ${verdicts.THIN} SKIP ${verdicts.SKIP}, live table ${radar.live_size}\n` +
    `validation (walk-forward by listed_at, oldest 70% train / newest 30% test):\n` +
    `  value:  median predicted/actual ${v.value_walk_forward_median_ratio}, log-RMSE ${v.value_walk_forward_log_rmse}\n` +
    `  odds:   Brier ${v.odds_walk_forward_brier} (base-rate ${v.odds_walk_forward_base_rate_brier}), AUC ${v.odds_walk_forward_auc} (base 0.5)\n` +
    `  odds 5-fold (slug order): Brier ${v.odds_five_fold_brier} (base-rate ${v.odds_five_fold_base_rate_brier}), AUC ${v.odds_five_fold_auc}\n` +
    `determinism: two builds identical, board.json sha256 ${sha(boardJson).slice(0, 16)}..., data.js sha256 ${sha(dataJs).slice(0, 16)}...\n` +
    `wrote ${join(out, 'board.json')}, ${join(out, 'data.js')}, dashboard (${dashFiles.length} files, ${dashBytes} bytes), screenshots (${shots.length} images), dossier.json (${dossier.length} bytes)\n`,
);
