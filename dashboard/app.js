'use strict';
/* Token Radar dashboard: renders window.RADAR (written by the build as ../data.js) into the
   ranked board, the farm-now cards, the per-protocol detail view and the coverage sections.
   The pure helpers are exported when a module system is present so the smoke test can drive
   the same filter and recompute logic the page uses. */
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
  const fmtPeerCap = (x) => {
    if (Math.abs(x) >= 1e9) return '$' + (x / 1e9).toFixed(2) + 'B';
    return '$' + (x / 1e6).toFixed(1) + 'M';
  };
  const fmtCost = (x) => '$' + x.toFixed(2);
  const fmtRange = (low, high) => fmtCost(low) + '-$' + high.toFixed(2);
  const fmtChange = (c) => (c === null ? 'n/a' : (c >= 0 ? '+' : '') + c.toFixed(1) + '%');
  const fmtYears = (y) => (y === null ? 'n/a' : y.toFixed(2) + ' years');
  const fmtOdds = (o) => (o === null ? 'n/a' : (o * 100).toFixed(1) + '%');
  const costShare = (row) => (row.farm_totals.total_cost_high_usd / row.farm_totals.capital_usd * 100).toFixed(2) + '%';
  const ruleLine = (row) =>
    row.farm_verdict + ' rule: change ' + fmtChange(row.change_7d) + ' >= 0%; value ' + fmtMoney(row.implied_value_usd) +
    ' >= $5M; cost ' + costShare(row) + ' <= 2% of capital.';

  // ---------------------------------------------------------------- board logic
  /** The rows a filter state keeps: search matches name, slug or any chain; the rest are exact. */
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
    odds: (r) => r.token_odds,
    implied: (r) => r.implied_value_usd,
    verdict: (r) => r.farm_verdict,
  };

  function sortRows(rows, key, dir) {
    const get = SORT_KEYS[key] || SORT_KEYS.rank;
    return [...rows].sort((a, b) => {
      const va = get(a);
      const vb = get(b);
      if (va === null && vb === null) return 0;
      if (va === null) return 1;
      if (vb === null) return -1;
      if (va < vb) return -dir;
      if (va > vb) return dir;
      return 0;
    });
  }

  /** The detail view's recompute check: the rounded product of the recorded factors. */
  function recompute(row) {
    const f = row.factor_details;
    return Math.round(f.base_value_usd * f.growth_factor * f.age_factor * f.category_factor * row.token_odds_multiplier);
  }

  const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { filterRows, sortRows, recompute, detailHtml, fmtMoney, fmtChange, fmtYears, fmtOdds, ruleLine };
  }
  if (typeof document === 'undefined' || !R) return;

  // ---------------------------------------------------------------- page wiring
  const $ = (id) => document.getElementById(id);
  const rows = R.rows;
  const state = { search: '', category: '', status: '', chain: '', sortKey: 'rank', sortDir: 1 };

  $('source-line').textContent =
    R.source + ' | Snapshot date ' + R.as_of + ' | ' + R.model_version;
  $('stat-rows').textContent = R.board_size;
  $('stat-watchlist').textContent = R.watchlist_covered + '/' + R.watchlist_size;
  const counts = { FARM: 0, THIN: 0, SKIP: 0 };
  for (const row of rows) counts[row.farm_verdict]++;
  $('stat-farm').textContent = counts.FARM;
  $('stat-thin').textContent = counts.THIN;
  $('stat-skip').textContent = counts.SKIP;

  const fillSelect = (el, values, allLabel) => {
    el.innerHTML = '<option value="">' + allLabel + '</option>' +
      values.map((v) => '<option value="' + esc(v) + '">' + esc(v) + '</option>').join('');
  };
  fillSelect($('category-filter'), [...new Set(rows.map((r) => r.category))].sort(), 'All categories');
  fillSelect($('status-filter'), ['FARM', 'THIN', 'SKIP'], 'All verdicts');
  fillSelect($('chain-filter'), [...new Set(rows.flatMap((r) => r.chains))].sort(), 'All chains');

  const cal = R.calibration;
  $('method-line').innerHTML =
    'Value: TVL base x growth x age (growth and age are bounded assumptions). LOO log error: chosen ' +
    cal.validation.chosen.loo_log_error.toFixed(3) + ' vs TVL baseline ' + cal.validation.baseline.loo_log_error.toFixed(3) +
    '. ' + R.board_size + ' ranked | <a href="#token-recorded">' + R.already_live.length + '</a> token recorded excluded.';

  function farmCard(row) {
    const t = row.farm_totals;
    return '<article class="farm-card" data-slug="' + esc(row.slug) + '">' +
      '<div class="farm-card-head"><strong>' + esc(row.name) + '</strong><span class="badge ' + row.farm_verdict + '">' + row.farm_verdict + '</span></div>' +
      '<div class="farm-grid">' +
      '<div><span class="label">Implied value</span><span class="value">' + fmtMoney(row.implied_value_usd) + '</span></div>' +
      '<div><span class="label">Total cost</span><span class="value">' + fmtRange(t.total_cost_low_usd, t.total_cost_high_usd) + '</span>' +
      '<span class="sub">Gas ' + fmtRange(t.gas_low_usd, t.gas_high_usd) + ' + capital charge ' + fmtCost(t.capital_cost_usd) + '</span></div>' +
      '<div><span class="label">Breakeven</span><span class="value">' + fmtRange(t.total_cost_low_usd, t.total_cost_high_usd) + ' vs implied ' + fmtMoney(row.implied_value_usd) + '</span></div>' +
      '<div><span class="label">Hold time</span><span class="value">' + t.days + ' days</span></div>' +
      '</div>' +
      '<p class="farm-rule">' + esc(ruleLine(row)) + '</p>' +
      '</article>';
  }
  $('farm-now').innerHTML = rows.filter((r) => r.farm_verdict === 'FARM').slice(0, 3).map(farmCard).join('');

  function renderTable() {
    const visible = sortRows(filterRows(rows, state), state.sortKey, state.sortDir);
    $('table-body').innerHTML = visible.map((row) =>
      '<tr data-slug="' + esc(row.slug) + '">' +
      '<td>' + row.rank + '</td>' +
      '<td><span class="proto-name">' + esc(row.name) + '</span><span class="proto-sub">' + esc(row.slug) + ' | ' +
      esc(row.chains.slice(0, 3).join(', ')) + '</span></td>' +
      '<td>' + esc(row.category) + '</td>' +
      '<td>' + fmtMoney(row.tvl_usd) + '</td>' +
      '<td>' + fmtChange(row.change_7d) + '</td>' +
      '<td>' + fmtYears(row.years_listed) + '</td>' +
      '<td>' + fmtOdds(row.token_odds) + '</td>' +
      '<td class="implied">' + fmtMoney(row.implied_value_usd) + '</td>' +
      '<td><span class="badge ' + row.farm_verdict + '">' + row.farm_verdict + '</span></td>' +
      '</tr>').join('');
    $('empty-note').classList.toggle('hidden', visible.length > 0);
    document.querySelectorAll('#board-table thead th').forEach((th) => {
      const glyph = th.querySelector('.glyph');
      if (!glyph) return;
      glyph.textContent = th.dataset.key === state.sortKey ? (state.sortDir === 1 ? '↑' : '↓') : '↕';
    });
  }

  function detailHtml(row) {
    const t = row.farm_totals;
    const f = row.factor_details;
    const check = recompute(row);
    const bar = (factor) => Math.max(0, Math.min(100, factor * 50));
    const peers = row.nearest_token_peers.map((peer, i) =>
      '<li><strong>' + esc(peer.name) + '</strong> (' + esc(peer.slug) + ') - ' + fmtMoney(peer.tvl_usd) + ' TVL; Token recorded (' +
      esc(peer.symbol) + '); market cap ' + (peer.mcap_usd === null ? 'N/A' : fmtPeerCap(peer.mcap_usd)) + '.</li>').join('');
    const steps = row.farm_steps_detail.map((s, i) =>
      '<tr><td>' + (i + 1) + '. ' + esc(s.text) + '</td><td>' + esc(s.cost) + '</td><td>' + esc(s.time) + '</td></tr>').join('');
    return '<p class="eyebrow">' + esc(row.category) + '</p>' +
      '<div class="detail-head"><h3>' + esc(row.name) + '</h3>' +
      '<div class="detail-rule"><span class="badge ' + row.farm_verdict + '">' + row.farm_verdict + '</span><br>' + esc(ruleLine(row)) + '</div></div>' +
      '<p class="detail-sub">' + esc(row.slug) + ' | ' + esc(row.chains.join(', ')) + '</p>' +
      '<div class="stat-row">' +
      '<div class="stat-box"><span class="label">Implied value</span><span class="value">' + fmtMoney(row.implied_value_usd) + '</span></div>' +
      '<div class="stat-box"><span class="label">Breakeven</span><span class="value">' + fmtRange(t.total_cost_low_usd, t.total_cost_high_usd) + ' vs implied ' + fmtMoney(row.implied_value_usd) + '</span></div>' +
      '<div class="stat-box"><span class="label">Cost: gas + capital charge</span><span class="value">' + fmtRange(t.total_cost_low_usd, t.total_cost_high_usd) + '</span></div>' +
      '<div class="stat-box"><span class="label">Capital at risk</span><span class="value">$' + t.capital_usd + ' (not a cost)</span></div>' +
      '</div>' +
      '<p class="precision-line">Full precision calculation: fitted TVL base x growth x age = ' + fmtMoney(check) + '; ' +
      (check === row.implied_value_usd ? 'MATCH' : 'MISMATCH') + ' with recorded ' + fmtMoney(row.implied_value_usd) +
      '. Factors below are rounded to 3 decimals. Error: LOO ' + f.loo_log_error.toFixed(3) + ' log; older-to-newer ' +
      f.chronological_log_error.toFixed(3) + ' log. High cost is ' + costShare(row) + ' of capital. ' + esc(row.farm_steps_detail[1].cost) + '</p>' +
      '<h4>Why this rank</h4>' +
      '<div class="factor-row"><span>Fitted TVL base: ' + fmtMoney(f.base_value_usd) + '</span><div class="bar-track"><div class="bar-fill" style="width:' +
      Math.max(0, Math.min(100, f.base_value_usd / row.implied_value_usd * 100)) + '%"></div></div></div>' +
      '<div class="factor-row"><span>Growth factor: ' + f.growth_factor.toFixed(3) + 'x (bounded assumption)</span><div class="bar-track"><div class="bar-fill" style="width:' + bar(f.growth_factor) + '%"></div></div></div>' +
      '<div class="factor-row"><span>Age factor: ' + f.age_factor.toFixed(3) + 'x (bounded assumption)</span><div class="bar-track"><div class="bar-fill" style="width:' + bar(f.age_factor) + '%"></div></div></div>' +
      '<p class="factor-strip"><strong>Category factor: ' + f.category_factor.toFixed(3) + 'x (unused)</strong> Token odds: ' +
      fmtOdds(row.token_odds) + ' recorded-token association; ' + row.token_odds_multiplier.toFixed(3) + 'x value multiplier</p>' +
      '<p class="detail-note">Token odds describe recorded-token association. They do not predict whether or when this protocol issues a token. Value factors use bounded assumption.</p>' +
      '<h4>Nearest TVL peers with a recorded token</h4><ol class="peers">' + peers + '</ol>' +
      '<h4>Farm plan</h4><table class="plan-table"><thead><tr><th>Action</th><th>Estimated cost</th><th>Time</th></tr></thead><tbody>' +
      steps +
      '<tr class="totals"><td>Cost totals (capital principal excluded)</td><td>Gas ' + fmtRange(t.gas_low_usd, t.gas_high_usd) +
      '; 4% yearly capital charge ' + fmtCost(t.capital_cost_usd) + '; total ' + fmtRange(t.total_cost_low_usd, t.total_cost_high_usd) +
      '</td><td>' + t.hours.toFixed(2) + ' hours; ' + t.days + ' days</td></tr>' +
      '</tbody></table>';
  }

  const modal = $('detail-modal');
  function openDetail(slug) {
    const row = rows.find((r) => r.slug === slug);
    if (!row) return;
    $('detail-content').innerHTML = detailHtml(row);
    modal.classList.remove('hidden');
  }
  function closeDetail() {
    modal.classList.add('hidden');
  }
  document.addEventListener('click', (event) => {
    const tr = event.target.closest('#table-body tr, .farm-card');
    if (tr && tr.dataset.slug) openDetail(tr.dataset.slug);
    if (event.target === modal) closeDetail();
  });
  $('modal-close').addEventListener('click', closeDetail);
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') closeDetail();
  });

  $('search-input').addEventListener('input', (e) => { state.search = e.target.value; renderTable(); });
  $('category-filter').addEventListener('change', (e) => { state.category = e.target.value; renderTable(); });
  $('status-filter').addEventListener('change', (e) => { state.status = e.target.value; renderTable(); });
  $('chain-filter').addEventListener('change', (e) => { state.chain = e.target.value; renderTable(); });
  document.querySelectorAll('#board-table thead th').forEach((th) => {
    th.addEventListener('click', () => {
      const key = th.dataset.key;
      if (state.sortKey === key) state.sortDir = -state.sortDir;
      else { state.sortKey = key; state.sortDir = 1; }
      renderTable();
    });
  });

  // ---------------------------------------------------------------- lower sections
  $('live-note').textContent =
    R.already_live.length + ' protocols in the snapshot already record a token. They are set aside from the estimate board and listed here with the figures the snapshot records.';
  $('live-body').innerHTML = R.already_live.map((p) =>
    '<tr><td><span class="proto-name">' + esc(p.name) + '</span><span class="proto-sub">' + esc(p.slug) + '</span></td>' +
    '<td>' + esc(p.symbol) + '</td><td>' + esc(p.category) + '</td><td>' + fmtMoney(p.tvl_usd) + '</td>' +
    '<td>' + (p.mcap_usd === null ? 'N/A' : fmtMoney(p.mcap_usd)) + '</td></tr>').join('');

  const statusCounts = {};
  for (const s of R.protocol_statuses) statusCounts[s.status] = (statusCounts[s.status] || 0) + 1;
  $('coverage-note').textContent =
    'All ' + R.protocol_statuses.length + ' snapshot protocols are accounted for: ' + R.board_size + ' on the board, ' +
    R.already_live.length + ' with a recorded token, and ' + (statusCounts.excluded || 0) + ' excluded by the rules below.';
  $('coverage-list').innerHTML = Object.entries(R.exclusion_counts)
    .map(([reason, n]) => '<li>' + esc(reason) + ': ' + n + '</li>').join('');

  const odds = R.token_odds_model;
  const candidateRows = cal.candidates.map((c) =>
    '<tr><td>' + esc(c.name) + '</td><td>' + c.loo_log_error.toFixed(3) + '</td><td>' + c.chronological_log_error.toFixed(3) + '</td></tr>').join('');
  $('method-body').innerHTML =
    '<p>The value model is a log-log regression of market cap on TVL, fit on the ' + cal.sample_size +
    ' recorded-token protocols that report both figures. Candidates are compared by leave-one-out refits and by an older-to-newer chronological split (' +
    cal.validation.chronological_test_count + ' newest protocols held out). The TVL-only fit wins both held-out tests, so growth and age enter the board value only as bounded adjustments around the sample medians, disclosed as assumptions the held-out tests do not support.</p>' +
    '<table class="board compact"><thead><tr><th>Candidate</th><th>LOO log error</th><th>Chronological log error</th></tr></thead><tbody>' +
    candidateRows +
    '<tr><td>TVL baseline (median ratio)</td><td>' + cal.validation.baseline.loo_log_error.toFixed(3) + '</td><td>' +
    cal.validation.baseline.chronological_log_error.toFixed(3) + '</td></tr></tbody></table>' +
    '<p>Fitted: log(value) = ' + cal.fitted.coefficients.intercept + ' + ' + cal.fitted.coefficients.log_tvl +
    ' x ln(TVL). Verdicts: ' + esc(cal.verdict_thresholds.note) + '</p>' +
    '<p>A separate recorded-token association model is trained on the ' + odds.trained_count + ' protocols at or above the $' +
    (R.floor_usd / 1e6) + 'M TVL floor (' + odds.token_recorded_count + ' with a token, ' + odds.no_token_recorded_count +
    ' without). Held-out log loss ' + odds.loo.model_log_loss.toFixed(3) + ' vs baseline ' + odds.loo.baseline_log_loss.toFixed(3) +
    '; chronological log loss ' + odds.chronological.model_log_loss.toFixed(3) + ' vs baseline ' + odds.chronological.baseline_log_loss.toFixed(3) +
    '. It does not beat its baselines on both tests, so its value multiplier is ' + esc(odds.multiplier) + '</p>';

  renderTable();
})();
