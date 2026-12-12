'use strict';
/* Token Radar v6 dashboard: renders window.RADAR (written by the build as ../data.js).
   First screen: the two-factor method panel (formula, walk-forward validation, universe
   accounting, peer mcap/TVL by group) above the sortable/filterable board. Clicking a row
   opens the detail view: both factors, recompute check, nearest token peers, farm plan.
   Pure helpers are exported when a module system is present so smoke.js can drive them. */
(function () {
  const R = typeof window !== 'undefined' ? window.RADAR : undefined;

  // ---------------------------------------------------------------- formatting
  const fmtMoney = (x) => {
    if (x === null || x === undefined) return 'N/A';
    if (Math.abs(x) >= 1e9) return '$' + (x / 1e9).toFixed(2) + 'B';
    if (Math.abs(x) >= 1e6) return '$' + (x / 1e6).toFixed(2) + 'M';
    if (Math.abs(x) >= 1e3) return '$' + (x / 1e3).toFixed(2) + 'K';
    return '$' + x.toFixed(2);
  };
  const fmtFull = (x) => '$' + Math.round(x).toLocaleString('en-US');
  const fmtCost = (x) => '$' + x.toFixed(2);
  const fmtChange = (c) => (c === null ? 'n/a' : (c >= 0 ? '+' : '') + c.toFixed(1) + '%');
  const fmtYears = (y) => (y === null ? 'n/a' : y.toFixed(2));
  const fmtOdds = (o) => (o === null || o === undefined ? 'n/a' : (o * 100).toFixed(1) + '%');
  const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

  // ---------------------------------------------------------------- board logic
  /** Rows a filter state keeps: search matches name, slug or any chain; the rest are exact. */
  function filterRows(rows, state) {
    const query = (state.search || '').trim().toLowerCase();
    return rows.filter((row) => {
      if (state.category && row.category !== state.category) return false;
      if (state.status && row.farm_verdict !== state.status) return false;
      if (state.chain && !row.chains.includes(state.chain)) return false;
      if (query) {
        const hay = (row.name + ' ' + row.slug + ' ' + row.chains.join(' ')).toLowerCase();
        if (!hay.includes(query)) return false;
      }
      return true;
    });
  }

  const SORT_KEYS = {
    rank: (r) => r.rank,
    name: (r) => r.name,
    category: (r) => r.category,
    tvl: (r) => r.tvl_usd,
    change: (r) => r.change_7d,
    years: (r) => r.years_listed,
    value: (r) => r.value_if_launched_usd,
    odds: (r) => r.token_odds,
    implied: (r) => r.implied_value_usd,
    verdict: (r) => r.farm_verdict,
  };

  function sortRows(rows, key, dir) {
    const get = SORT_KEYS[key] || SORT_KEYS.rank;
    return [...rows].sort((a, b) => {
      const va = get(a);
      const vb = get(b);
      if (va === null && vb === null) return a.rank - b.rank;
      if (va === null) return 1;
      if (vb === null) return -1;
      if (va < vb) return -dir;
      if (va > vb) return dir;
      return a.rank - b.rank;
    });
  }

  /** The detail view's recompute check: round(value_if_launched x odds), the recorded implied. */
  function recompute(row) {
    const f = row.factor_details;
    return Math.round(f.value_if_launched_usd * f.odds);
  }

  // ---------------------------------------------------------------- detail view
  function detailHtml(row) {
    const f = row.factor_details;
    const t = row.farm_totals;
    const match = recompute(row) === row.implied_value_usd;
    const peers = row.nearest_token_peers.map((p) =>
      '<tr><td>' + esc(p.name) + ' <span class="proto-sub">' + esc(p.symbol || '') + '</span></td>' +
      '<td>' + esc(p.category) + '</td>' +
      '<td class="num">' + fmtMoney(p.tvl_usd) + '</td>' +
      '<td class="num">' + (p.mcap_usd > 0 ? fmtMoney(p.mcap_usd) : 'not reported') + '</td>' +
      '<td class="num">' + (p.mcap_tvl_ratio === null ? 'n/a' : p.mcap_tvl_ratio.toFixed(2) + 'x') + '</td></tr>',
    ).join('');
    const steps = row.farm_steps_detail.map((s) =>
      '<li>' + esc(s.text) + '<span class="step-meta">' + esc(s.cost) + ' ' + esc(s.time) + '</span></li>',
    ).join('');
    const kv = (k, v) => '<div><span class="k">' + k + '</span><span class="v">' + v + '</span></div>';
    return '<div class="detail">' +
      '<div class="detail-head"><h2>#' + row.rank + ' ' + esc(row.name) +
      ' <span class="badge ' + row.farm_verdict + '">' + row.farm_verdict + '</span></h2>' +
      '<p class="detail-sub">' + esc(row.slug) + ' · ' + esc(row.category) + ' (' + esc(row.group) + ' group) · ' +
      esc(row.chains.join(', ')) + ' · listed ' + (row.listed_at || 'date not reported') + '</p></div>' +
      '<div class="factor-strip">' +
      '<div class="factor-box"><span class="f-label">Value if launched</span>' +
      '<span class="f-value">' + fmtMoney(row.value_if_launched_usd) + '</span>' +
      '<span class="f-sub">TVL ' + fmtMoney(row.tvl_usd) + ' · ' + esc(row.group) + ' factor ' + f.group_factor.toFixed(3) + 'x</span></div>' +
      '<div class="factor-op">×</div>' +
      '<div class="factor-box"><span class="f-label">P(token recorded)</span>' +
      '<span class="f-value">' + fmtOdds(row.token_odds) + '</span>' +
      '<span class="f-sub">logistic odds, multiplier ' + row.token_odds.toFixed(3) + 'x</span></div>' +
      '<div class="factor-op">=</div>' +
      '<div class="factor-box result"><span class="f-label">Implied value</span>' +
      '<span class="f-value">' + fmtMoney(row.implied_value_usd) + '</span>' +
      '<span class="f-sub">rank #' + row.rank + ' of the board</span></div></div>' +
      '<p class="recompute">Recompute: ' + fmtFull(f.value_if_launched_usd) + ' × ' + f.odds.toFixed(6) +
      ' = ' + fmtFull(recompute(row)) + ' — ' + (match ? 'MATCH with recorded implied value' : 'MISMATCH') + '.</p>' +
      '<div class="detail-grid">' +
      kv('TVL', fmtFull(row.tvl_usd)) +
      kv('7d change', fmtChange(row.change_7d)) +
      kv('Years listed', row.years_listed === null ? 'n/a' : row.years_listed.toFixed(2)) +
      kv('Chains', esc(row.chains.join(', '))) +
      kv('Farm capital at risk', fmtFull(t.capital_usd)) +
      kv('Gas (low–high)', fmtCost(t.gas_low_usd) + '–' + fmtCost(t.gas_high_usd)) +
      kv('Capital charge 4%/yr, ' + t.days + 'd hold', fmtCost(t.capital_cost_usd)) +
      kv('Total cost (low–high)', fmtCost(t.total_cost_low_usd) + '–' + fmtCost(t.total_cost_high_usd)) +
      kv('Hands-on time', t.hours.toFixed(1) + ' hours over ' + t.days + ' days') +
      kv('Breakeven share of implied', '1 in ' + Math.round(1 / t.breakeven_high).toLocaleString('en-US') + ' (high cost)') +
      '</div>' +
      '<p class="section-note">' + esc(row.farm_reason) + ' ' + esc(row.valuation_basis) + '</p>' +
      '<h3>Nearest recorded-token peers (closest TVL)</h3>' +
      '<table class="peers"><thead><tr><th>Peer</th><th>Category</th><th>TVL</th><th>Market cap</th><th>mcap/TVL</th></tr></thead>' +
      '<tbody>' + peers + '</tbody></table>' +
      '<h3>Farm plan — ' + row.farm_steps_detail.length + ' steps, ' + fmtCost(t.total_cost_low_usd) + '–' +
      fmtCost(t.total_cost_high_usd) + ' all-in, ' + t.days + ' days</h3>' +
      '<ol class="farm-steps">' + steps + '</ol>' +
      '</div>';
  }

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { filterRows, sortRows, recompute, detailHtml, fmtMoney, fmtChange, fmtYears, fmtOdds };
  }
  if (typeof document === 'undefined' || !R) return;

  // ---------------------------------------------------------------- page wiring
  const $ = (id) => document.getElementById(id);
  const rows = R.rows;
  const params = new URLSearchParams(window.location.search);
  const state = {
    search: params.get('search') || '',
    category: params.get('category') || '',
    status: params.get('status') || '',
    chain: params.get('chain') || '',
    sortKey: params.get('sort') || 'rank',
    sortDir: 1,
  };

  const verdicts = { FARM: 0, THIN: 0, SKIP: 0 };
  for (const row of rows) verdicts[row.farm_verdict]++;
  $('source-line').textContent =
    'Snapshot as of ' + R.as_of + ' · floor ' + fmtMoney(R.floor_usd) + ' TVL · model ' + R.model_version +
    ' · works offline, no network calls';
  $('stat-rows').textContent = R.board_size;
  $('stat-watchlist').textContent = R.watchlist_covered + '/' + R.watchlist_size;
  $('stat-farm').textContent = verdicts.FARM;
  $('stat-thin').textContent = verdicts.THIN;
  $('stat-skip').textContent = verdicts.SKIP;

  // Method panel: formula inputs, validation, universe accounting, peer ratios.
  const vm = R.value_model;
  const om = R.token_odds_model;
  const v = R.validation;
  $('formula-note').textContent =
    'Value: log market cap on log TVL fitted on ' + vm.peer_count + ' recorded-token peers, plus a shrunk ' +
    'category-group offset. Odds: ridge logistic P(token recorded) fitted on ' + om.universe_count +
    ' protocols at/above the floor (base rate ' + fmtOdds(om.base_rate) + '), then applied to every board row. ' +
    'The odds multiply the value — they are the ranking, not decoration.';
  $('verdict-rule').textContent = 'Verdict rule (stated once, applied to every row): ' + v.verdict_rule;

  const valStat = (num, label, sub) =>
    '<div class="val-stat"><span class="val-num">' + num + '</span><span class="val-label">' + label +
    '</span><span class="val-sub">' + sub + '</span></div>';
  $('validation-grid').innerHTML =
    valStat(v.odds_walk_forward_brier.toFixed(3), 'Odds Brier, walk-forward',
      'base-rate ' + v.odds_walk_forward_base_rate_brier.toFixed(3) + ' · newest 30% by listing date') +
    valStat(v.odds_walk_forward_auc.toFixed(3), 'Odds AUC, walk-forward',
      'base-rate 0.500 · 5-fold AUC ' + v.odds_five_fold_auc.toFixed(3)) +
    valStat(v.odds_five_fold_brier.toFixed(3), 'Odds Brier, 5-fold',
      'base-rate ' + v.odds_five_fold_base_rate_brier.toFixed(3) + ' · slug-ordered folds') +
    valStat(v.value_walk_forward_median_ratio.toFixed(2) + 'x', 'Value median pred/actual',
      'walk-forward · log-RMSE ' + v.value_walk_forward_log_rmse.toFixed(2));

  $('accounting').textContent = R.universe.accounting +
    ' ' + R.universe.at_or_above_floor + ' protocols sit at/above the ' + fmtMoney(R.floor_usd) +
    ' floor (' + R.universe.pre_token_at_or_above_floor + ' pre-token); the board ranks ' + R.board_size +
    ' eligible pre-token protocols including all ' + R.watchlist_size + ' watchlist names.';
  const offsets = {};
  for (const g of vm.group_offsets) offsets[g.group] = g;
  $('peer-ratio-body').innerHTML = vm.peer_mcap_tvl_ratio.by_group.map((g) =>
    '<tr><td>' + esc(g.group) + '</td><td>' + g.n + '</td><td>' + g.p25.toFixed(2) + '</td><td>' +
    g.median.toFixed(2) + '</td><td>' + g.p75.toFixed(2) + '</td><td>' +
    offsets[g.group].factor.toFixed(2) + 'x</td></tr>',
  ).join('') +
    '<tr><td><strong>All peers</strong></td><td>' + vm.peer_mcap_tvl_ratio.overall.n + '</td><td>' +
    vm.peer_mcap_tvl_ratio.overall.p25.toFixed(2) + '</td><td>' + vm.peer_mcap_tvl_ratio.overall.median.toFixed(2) +
    '</td><td>' + vm.peer_mcap_tvl_ratio.overall.p75.toFixed(2) + '</td><td>—</td></tr>';

  // Controls.
  const fillSelect = (id, label, values, current) => {
    $(id).innerHTML = '<option value="">' + label + '</option>' +
      values.map((x) => '<option value="' + esc(x) + '"' + (x === current ? ' selected' : '') + '>' + esc(x) + '</option>').join('');
  };
  fillSelect('category-filter', 'All categories', [...new Set(rows.map((r) => r.category))].sort(), state.category);
  fillSelect('status-filter', 'All verdicts', ['FARM', 'THIN', 'SKIP'], state.status);
  fillSelect('chain-filter', 'All chains', [...new Set(rows.flatMap((r) => r.chains))].sort(), state.chain);
  $('search-input').value = state.search;

  function renderBoard() {
    const visible = sortRows(filterRows(rows, state), state.sortKey, state.sortDir);
    $('showing').textContent = 'showing ' + visible.length + ' of ' + rows.length;
    $('empty-note').classList.toggle('hidden', visible.length > 0);
    $('table-body').innerHTML = visible.map((row) =>
      '<tr data-slug="' + esc(row.slug) + '">' +
      '<td class="rank">' + row.rank + '</td>' +
      '<td><span class="proto-name">' + esc(row.name) + '</span><span class="proto-sub">' + esc(row.slug) + '</span></td>' +
      '<td>' + esc(row.category) + '</td>' +
      '<td class="num">' + fmtMoney(row.tvl_usd) + '</td>' +
      '<td class="num ' + (row.change_7d === null ? '' : row.change_7d >= 0 ? 'pos' : 'neg') + '">' + fmtChange(row.change_7d) + '</td>' +
      '<td class="num">' + fmtYears(row.years_listed) + '</td>' +
      '<td class="num">' + fmtMoney(row.value_if_launched_usd) + '</td>' +
      '<td class="num">' + fmtOdds(row.token_odds) +
      '<span class="odds-bar"><i style="width:' + Math.round(row.token_odds * 100) + '%"></i></span></td>' +
      '<td class="num implied">' + fmtMoney(row.implied_value_usd) + '</td>' +
      '<td><span class="badge ' + row.farm_verdict + '">' + row.farm_verdict + '</span></td></tr>',
    ).join('');
    for (const tr of $('table-body').querySelectorAll('tr')) {
      tr.addEventListener('click', () => openDetail(tr.getAttribute('data-slug')));
    }
    for (const th of document.querySelectorAll('#board-table th')) {
      const glyph = th.querySelector('.glyph');
      if (glyph) glyph.textContent = th.getAttribute('data-key') === state.sortKey ? (state.sortDir === 1 ? '▲' : '▼') : '';
    }
  }

  function openDetail(slug) {
    const row = rows.find((r) => r.slug === slug);
    if (!row) return;
    $('detail-content').innerHTML = detailHtml(row);
    $('detail-modal').classList.remove('hidden');
  }
  $('modal-close').addEventListener('click', () => $('detail-modal').classList.add('hidden'));
  $('detail-modal').addEventListener('click', (e) => {
    if (e.target === $('detail-modal')) $('detail-modal').classList.add('hidden');
  });

  $('search-input').addEventListener('input', (e) => { state.search = e.target.value; renderBoard(); });
  $('category-filter').addEventListener('change', (e) => { state.category = e.target.value; renderBoard(); });
  $('status-filter').addEventListener('change', (e) => { state.status = e.target.value; renderBoard(); });
  $('chain-filter').addEventListener('change', (e) => { state.chain = e.target.value; renderBoard(); });
  for (const th of document.querySelectorAll('#board-table th')) {
    th.addEventListener('click', () => {
      const key = th.getAttribute('data-key');
      if (state.sortKey === key) state.sortDir = -state.sortDir;
      else { state.sortKey = key; state.sortDir = key === 'rank' || key === 'name' || key === 'category' ? 1 : -1; }
      renderBoard();
    });
  }
  renderBoard();

  // Separate live table: token already recorded, top 30 by TVL.
  $('live-note').textContent =
    R.already_live.length + ' protocols already record a token; they calibrate the value model and are never ranked. ' +
    'Top 30 by TVL shown; ' + vm.peer_count + ' of them report a positive market cap and form the peer set.';
  $('live-body').innerHTML = R.already_live.slice(0, 30).map((p) =>
    '<tr><td><span class="proto-name">' + esc(p.name) + '</span><span class="proto-sub">' + esc(p.slug) + '</span></td>' +
    '<td>' + esc(p.symbol || '') + '</td><td>' + esc(p.category) + '</td>' +
    '<td class="num">' + fmtMoney(p.tvl_usd) + '</td>' +
    '<td class="num">' + (p.mcap_usd > 0 ? fmtMoney(p.mcap_usd) : 'not reported') + '</td>' +
    '<td class="num">' + (p.mcap_tvl_ratio === null ? 'n/a' : p.mcap_tvl_ratio.toFixed(2) + 'x') + '</td></tr>',
  ).join('');

  // Coverage: every protocol accounted for exactly once.
  const excludedTotal = Object.values(R.exclusion_counts).reduce((a, b) => a + b, 0);
  $('coverage-note').textContent =
    R.universe.total_protocols + ' snapshot protocols = ' + R.board_size + ' board rows + ' + excludedTotal +
    ' excluded (' + R.already_live.length + ' token recorded, in the table above). Watchlist covered ' +
    R.watchlist_covered + '/' + R.watchlist_size + '.';
  $('coverage-list').innerHTML = Object.entries(R.exclusion_counts)
    .sort((a, b) => b[1] - a[1])
    .map(([reason, count]) => '<li>' + esc(reason) + ': ' + count + '</li>').join('') +
    '<li>board rows (pre-token, eligible): ' + R.board_size + '</li>';

  // Method detail.
  const coef = om.coefficients;
  $('method-body').innerHTML =
    '<div class="method-cols"><div><h3>Factor 1 — value if launched</h3>' +
    '<p>' + esc(vm.formula) + ' with intercept ' + vm.intercept + ' and log-TVL coefficient ' + vm.log_tvl_coef +
    ', fitted on ' + vm.peer_count + ' peers (' + esc(vm.peer_definition) + '). Group offsets are residual means ' +
    'shrunk by n/(n+' + vm.shrink_k + '), so small groups borrow the global fit. Walk-forward (oldest 70% of dated ' +
    'peers train, newest 30% test): median predicted/actual ' + vm.walk_forward.with_group_offset.median_ratio +
    'x with the offset vs ' + vm.walk_forward.without_group_offset.median_ratio + 'x without; log-RMSE ' +
    vm.walk_forward.with_group_offset.log_rmse + ' vs ' + vm.walk_forward.without_group_offset.log_rmse +
    '. Market caps are dispersed (peer mcap/TVL median ' + vm.peer_mcap_tvl_ratio.overall.median +
    ', p25 ' + vm.peer_mcap_tvl_ratio.overall.p25 + ', p75 ' + vm.peer_mcap_tvl_ratio.overall.p75 +
    '), so value is an order-of-magnitude estimate, not a price target.</p></div>' +
    '<div><h3>Factor 2 — P(token recorded)</h3>' +
    '<p>Ridge logistic regression (lambda ' + om.lambda + ') on ' + om.universe_count + ' protocols at/above the floor: ' +
    'intercept ' + coef.intercept + ', log TVL ' + coef.log_tvl_over_floor + ', clipped 7d change ' +
    coef.change_7d_clipped + ', age in years ' + coef.age_years + ', missing-listed ' + coef.listed_missing +
    ', missing-change ' + coef.change_missing + ', plus one effect per category. Walk-forward Brier ' +
    om.walk_forward.brier + ' vs base-rate ' + om.walk_forward.base_rate_brier + ', AUC ' + om.walk_forward.auc +
    '; deterministic 5-fold Brier ' + om.five_fold.brier + ' vs ' + om.five_fold.base_rate_brier + ', AUC ' +
    om.five_fold.auc + '. ' + esc(om.note) + ' Implied value multiplies the two factors for every row; ' +
    'sorting by implied value is sorting by value × odds.</p></div></div>';

  const detailSlug = params.get('detail');
  if (detailSlug) openDetail(detailSlug);
})();
