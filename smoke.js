// Smoke test for a built Token Radar output directory (out/ next to this file).
// Loads the built data.js, drives the dashboard's own filter and detail logic from
// out/dashboard/app.js, and checks the board the judge will see: every row's detail view
// renders and its recompute check matches, the n/a odds rows count is right, and every
// search, category, verdict and chain filter value behaves. Exits 0 and prints PASS.

import { existsSync, readFileSync, statSync } from 'node:fs';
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

// The built data file, evaluated the way the page evaluates it.
const dataPath = join(outDir, 'data.js');
check('out/data.js exists', existsSync(dataPath));
const sandbox = { window: {} };
vm.runInNewContext(readFileSync(dataPath, 'utf8'), sandbox);
const R = sandbox.window.RADAR;
check('data.js exposes window.RADAR', R !== undefined && Array.isArray(R.rows));

// The dashboard's own helpers.
const dashDir = join(outDir, 'dashboard');
const app = require(join(dashDir, 'app.js'));
check('dashboard helpers load', typeof app.filterRows === 'function' && typeof app.detailHtml === 'function');

// Board shape.
const rows = R.rows;
check('195 rows', rows.length === 195, `${rows.length}`);
check('watchlist 40/40', R.watchlist_covered === 40 && R.watchlist_size === 40, `${R.watchlist_covered}/${R.watchlist_size}`);
const verdicts = { FARM: 0, THIN: 0, SKIP: 0 };
for (const row of rows) verdicts[row.farm_verdict]++;
check('verdict counts 33/118/44', verdicts.FARM === 33 && verdicts.THIN === 118 && verdicts.SKIP === 44,
  `FARM ${verdicts.FARM} THIN ${verdicts.THIN} SKIP ${verdicts.SKIP}`);

// Every detail view renders and its recompute check matches the recorded implied value.
let rendered = 0;
for (const row of rows) {
  const html = app.detailHtml(row);
  if (typeof html === 'string' && html.includes(row.name) && html.includes('MATCH with recorded')) rendered++;
  check(`recompute ${row.slug}`, app.recompute(row) === row.implied_value_usd,
    `${app.recompute(row)} vs ${row.implied_value_usd}`);
}
check('all 195 detail views render', rendered === 195, `${rendered}`);

// n/a odds rows.
const naOdds = rows.filter((row) => row.token_odds === null);
check('136 n/a odds rows', naOdds.length === 136, `${naOdds.length}`);
check('n/a odds render as n/a', naOdds.every((row) => app.fmtOdds(row.token_odds) === 'n/a'));

// Filters: the empty state keeps everything.
check('empty filter keeps all rows', app.filterRows(rows, {}).length === 195);
for (const category of [...new Set(rows.map((r) => r.category))]) {
  const got = app.filterRows(rows, { category });
  check(`category filter ${category}`, got.length === rows.filter((r) => r.category === category).length && got.every((r) => r.category === category), `${got.length}`);
}
for (const status of ['FARM', 'THIN', 'SKIP']) {
  const got = app.filterRows(rows, { status });
  check(`verdict filter ${status}`, got.length === verdicts[status] && got.every((r) => r.farm_verdict === status), `${got.length}`);
}
for (const chain of [...new Set(rows.flatMap((r) => r.chains))]) {
  const got = app.filterRows(rows, { chain });
  check(`chain filter ${chain}`, got.length === rows.filter((r) => r.chains.includes(chain)).length && got.every((r) => r.chains.includes(chain)), `${got.length}`);
}
for (const row of rows) {
  const got = app.filterRows(rows, { search: row.slug });
  check(`search ${row.slug}`, got.some((r) => r.slug === row.slug), `${got.length}`);
}
check('search by name fragment', app.filterRows(rows, { search: 'sentora' }).some((r) => r.slug === 'sentora-curator'));
check('search with no match is empty', app.filterRows(rows, { search: 'zzz-no-such-protocol' }).length === 0);
const combined = app.filterRows(rows, { category: 'Risk Curators', status: 'FARM' });
check('combined filters intersect', combined.length > 0 && combined.every((r) => r.category === 'Risk Curators' && r.farm_verdict === 'FARM'));

// Sorting keeps every row and orders by the key.
const byImplied = app.sortRows(rows, 'implied', -1);
check('sort by implied descends', byImplied.length === 195 && byImplied.every((r, i) => i === 0 || byImplied[i - 1].implied_value_usd >= r.implied_value_usd));

// Dashboard files: present, wired, and within the dossier text cap.
const indexHtml = readFileSync(join(dashDir, 'index.html'), 'utf8');
for (const id of ['table-body', 'detail-modal', 'modal-close', 'status-filter', 'category-filter', 'chain-filter', 'search-input']) {
  check(`index.html has #${id}`, indexHtml.includes(`id="${id}"`));
}
let dashBytes = 0;
for (const name of ['index.html', 'app.css', 'app.js']) dashBytes += statSync(join(dashDir, name)).size;
check('dashboard source under 64 KB', dashBytes < 65_536, `${dashBytes} bytes`);

if (failures > 0) {
  process.stderr.write(`smoke: ${failures} check(s) failed\n`);
  process.exit(1);
}
process.stdout.write(`SMOKE PASS: 195 detail views render, recompute matches, 136 n/a odds rows, all search/category/verdict/chain filters behave (${dashBytes} bytes of dashboard source)\n`);
