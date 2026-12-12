// Smoke test + local gate check for a built Token Radar v6 output directory (out/ next to
// this file). Loads data.js, drives the dashboard's own helpers from out/dashboard/app.js,
// and verifies the seven gate lines: dashboard_files, board_file, sorted_by_value, coverage,
// farm_steps, screenshots, dossier_matches. Exits 0 and prints PASS with the key numbers.

import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import vm from 'node:vm';

const here = dirname(fileURLToPath(import.meta.url));
const outDir = join(here, 'out');
const require = createRequire(import.meta.url);

let failures = 0;
function check(label, ok, detail = '') {
  if (!ok) {
    failures++;
    process.stderr.write(`smoke: FAIL ${label}${detail ? `: ${detail}` : ''}\n`);
  }
}

// ---- load built data + dashboard helpers
const sandbox = { window: {} };
vm.runInNewContext(readFileSync(join(outDir, 'data.js'), 'utf8'), sandbox);
const R = sandbox.window.RADAR;
check('data.js exposes window.RADAR', R !== undefined && Array.isArray(R.rows));
const app = require(join(outDir, 'dashboard', 'app.js'));
check('dashboard helpers load', typeof app.filterRows === 'function' && typeof app.detailHtml === 'function');
const rows = R.rows;
const boardFile = JSON.parse(readFileSync(join(outDir, 'board.json'), 'utf8'));

// ---- gate 1: dashboard_files
const dashDir = join(outDir, 'dashboard');
const dashNames = readdirSync(dashDir).filter((n) => !n.startsWith('.'));
let dashBytes = 0;
for (const name of dashNames) dashBytes += statSync(join(dashDir, name)).size;
check('dashboard has index.html + css + js',
  dashNames.includes('index.html') && dashNames.some((n) => n.endsWith('.css')) && dashNames.some((n) => n.endsWith('.js')));
check('dashboard <=400 files / 4MiB', dashNames.length <= 400 && dashBytes <= 4_194_304, `${dashNames.length} files ${dashBytes} bytes`);
check('dashboard source under 60KB dossier cap', dashBytes < 60_000, `${dashBytes} bytes`);
for (const name of dashNames) {
  const text = readFileSync(join(dashDir, name), 'utf8');
  check(`no external URL in dashboard/${name}`, !/https?:\/\//.test(text));
}
const indexHtml = readFileSync(join(dashDir, 'index.html'), 'utf8');
for (const id of ['table-body', 'detail-modal', 'modal-close', 'status-filter', 'category-filter', 'chain-filter', 'search-input', 'validation-grid', 'peer-ratio-body']) {
  check(`index.html has #${id}`, indexHtml.includes(`id="${id}"`));
}

// ---- gate 2: board_file
check('board.json rows match data.js rows', boardFile.rows.length === rows.length);
check('board 100-4000 rows', rows.length >= 100 && rows.length <= 4000, `${rows.length}`);
check('board 150-250 rows (entry target)', rows.length >= 150 && rows.length <= 250, `${rows.length}`);
const snapshotSlugs = new Set(R.protocol_statuses.map((s) => s.slug));
check('every slug from snapshot', rows.every((r) => snapshotSlugs.has(r.slug)));
check('rank positive', rows.every((r) => r.rank > 0));
check('implied positive <=1e14', rows.every((r) => r.implied_value_usd > 0 && r.implied_value_usd <= 1e14));
check('two-factor: implied = round(value x odds) every row',
  rows.every((r) => app.recompute(r) === r.implied_value_usd));
check('odds in (0,1) every row, multiplier = odds (not 1.000x)',
  rows.every((r) => r.token_odds > 0 && r.token_odds < 1 && Math.abs(r.token_odds_multiplier - r.token_odds) < 1e-9));
check('value_if_launched positive every row', rows.every((r) => r.value_if_launched_usd > 0));

// ---- gate 3: sorted_by_value
check('ranks 1..N in order', rows.every((r, i) => r.rank === i + 1));
check('implied non-increasing', rows.every((r, i) => i === 0 || rows[i - 1].implied_value_usd >= r.implied_value_usd));

// ---- gate 4: coverage
check('watchlist 40/40', R.watchlist_covered === 40 && R.watchlist_size === 40, `${R.watchlist_covered}/${R.watchlist_size}`);
check('universe accounting 758=416+342, 128 peers',
  R.universe.total_protocols === 758 && R.universe.token_recorded === 416 &&
  R.universe.pre_token === 342 && R.universe.mcap_peers === 128);
check('live table separate, 416 token-recorded', R.already_live.length === 416 &&
  R.already_live.every((p) => !rows.some((r) => r.slug === p.slug)));

// ---- gate 5: farm_steps
check('farm_steps 3-12 per row', rows.every((r) => r.farm_steps.length >= 3 && r.farm_steps.length <= 12));
check('farm step length 20-600 chars',
  rows.every((r) => r.farm_steps.every((s) => s.length >= 20 && s.length <= 600)),
  (() => { const bad = rows.flatMap((r) => r.farm_steps.map((s) => s.length)).filter((n) => n < 20 || n > 600); return bad.join(','); })());
check('farm steps not identical across rows',
  new Set(rows.map((r) => r.farm_steps.join('|'))).size === rows.length);

// ---- gate 6: screenshots (PNG/JPEG, <=512KiB, long side <=1440, short side >=800)
const shotDir = join(outDir, 'screenshots');
const shots = readdirSync(shotDir).filter((n) => !n.startsWith('.')).sort();
check('3-4 screenshots', shots.length >= 3 && shots.length <= 4, `${shots.length}`);
const shotInfo = [];
for (const name of shots) {
  const bytes = readFileSync(join(shotDir, name));
  check(`screenshot ${name} <=512KiB`, bytes.length <= 524_288, `${bytes.length}`);
  let width = 0; let height = 0;
  if (bytes[0] === 0x89 && bytes[1] === 0x50) { // PNG IHDR
    width = bytes.readUInt32BE(16); height = bytes.readUInt32BE(20);
  }
  check(`screenshot ${name} is PNG with sides in range`,
    width > 0 && Math.max(width, height) <= 1440 && Math.min(width, height) >= 800, `${width}x${height}`);
  shotInfo.push(`${name} ${width}x${height} ${bytes.length}B`);
}

// ---- gate 7: dossier_matches (rebuild via vendored buildDossier, byte-identical, <=1.5MiB)
const dossierPath = join(outDir, 'dossier.json');
const dossierBytes = readFileSync(dossierPath);
check('dossier <=1.5MiB', dossierBytes.length <= 1_572_864, `${dossierBytes.length}`);
// buildDossier is TypeScript; compare through a fresh node run of the vendored module.
const { execFileSync } = await import('node:child_process');
const rebuilt = execFileSync(process.execPath, [
  '--input-type=module', '-e',
  `import { buildDossier } from ${JSON.stringify(join(here, 'vendor', 'makefun-board.ts'))};` +
  `process.stdout.write(buildDossier(${JSON.stringify(outDir)}, { text_max_bytes: 65536, screenshots: { max: 4, max_bytes: 524288 }, dashboard: { max_files: 400, max_bytes: 4194304 } }));`,
], { maxBuffer: 8 * 1024 * 1024 });
check('dossier byte-identical to rebuild', rebuilt.equals(dossierBytes),
  `rebuilt ${rebuilt.length} vs file ${dossierBytes.length}`);

// ---- dashboard behaviour: detail views, filters, sorting
let rendered = 0;
for (const row of rows) {
  const html = app.detailHtml(row);
  if (html.includes(row.name) && html.includes('MATCH with recorded')) rendered++;
}
check('all detail views render with recompute MATCH', rendered === rows.length, `${rendered}/${rows.length}`);
check('empty filter keeps all rows', app.filterRows(rows, {}).length === rows.length);
for (const category of [...new Set(rows.map((r) => r.category))]) {
  const got = app.filterRows(rows, { category });
  check(`category filter ${category}`, got.length === rows.filter((r) => r.category === category).length);
}
const verdicts = { FARM: 0, THIN: 0, SKIP: 0 };
for (const row of rows) verdicts[row.farm_verdict]++;
for (const status of ['FARM', 'THIN', 'SKIP']) {
  check(`verdict filter ${status}`, app.filterRows(rows, { status }).length === verdicts[status]);
}
for (const chain of [...new Set(rows.flatMap((r) => r.chains))]) {
  check(`chain filter ${chain}`,
    app.filterRows(rows, { chain }).length === rows.filter((r) => r.chains.includes(chain)).length);
}
for (const row of rows) {
  check(`search ${row.slug}`, app.filterRows(rows, { search: row.slug }).some((r) => r.slug === row.slug));
}
check('search no match empty', app.filterRows(rows, { search: 'zzz-no-such-protocol' }).length === 0);
const byImplied = app.sortRows(rows, 'implied', -1);
check('sort by implied descends', byImplied.every((r, i) => i === 0 || byImplied[i - 1].implied_value_usd >= r.implied_value_usd));
const byOdds = app.sortRows(rows, 'odds', -1);
check('sort by odds descends', byOdds.every((r, i) => i === 0 || byOdds[i - 1].token_odds >= r.token_odds));

// ---- validation numbers present and sane
const v = R.validation;
check('odds WF Brier beats base rate', v.odds_walk_forward_brier < v.odds_walk_forward_base_rate_brier,
  `${v.odds_walk_forward_brier} vs ${v.odds_walk_forward_base_rate_brier}`);
check('odds 5-fold Brier beats base rate', v.odds_five_fold_brier < v.odds_five_fold_base_rate_brier);
check('odds AUC above 0.5 both', v.odds_walk_forward_auc > 0.5 && v.odds_five_fold_auc > 0.5);

if (failures > 0) {
  process.stderr.write(`smoke: ${failures} check(s) failed\n`);
  process.exit(1);
}
process.stdout.write(
  `SMOKE PASS: gate 7/7 lines ok; ${rows.length} rows (FARM ${verdicts.FARM} THIN ${verdicts.THIN} SKIP ${verdicts.SKIP}), ` +
  `watchlist ${R.watchlist_covered}/${R.watchlist_size}, dashboard ${dashBytes} bytes, dossier ${dossierBytes.length} bytes; ` +
  `screenshots: ${shotInfo.join('; ')}; ` +
  `odds WF Brier ${v.odds_walk_forward_brier} (base ${v.odds_walk_forward_base_rate_brier}) AUC ${v.odds_walk_forward_auc}, ` +
  `5-fold Brier ${v.odds_five_fold_brier} (base ${v.odds_five_fold_base_rate_brier}) AUC ${v.odds_five_fold_auc}, ` +
  `value WF median ratio ${v.value_walk_forward_median_ratio} log-RMSE ${v.value_walk_forward_log_rmse}\n`,
);
