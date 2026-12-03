(function () {
  const radar = window.RADAR;
  if (!radar) {
    document.body.innerHTML = '<div style="padding: 2rem; color: #f87171; font-family: monospace;">Error: RADAR data not loaded.</div>';
    return;
  }

  const subtitleInfo = document.getElementById('subtitle-info');
  const headerStats = document.getElementById('header-stats');
  const methodNoteText = document.getElementById('method-note-text');
  const searchInput = document.getElementById('search-input');
  const categoryFilter = document.getElementById('category-filter');
  const statusFilter = document.getElementById('status-filter');
  const chainFilter = document.getElementById('chain-filter');
  const filterBtns = document.querySelectorAll('.filter-btn');
  const tableBody = document.getElementById('table-body');
  const tableFooter = document.getElementById('table-footer');
  const coverageSummary = document.getElementById('coverage-summary');
  const coverageBody = document.getElementById('coverage-body');
  const coverageFooter = document.getElementById('coverage-footer');
  const liveSummary = document.getElementById('live-summary');
  const liveBody = document.getElementById('live-body');
  const liveFooter = document.getElementById('live-footer');
  const detailModal = document.getElementById('detail-modal');
  const modalClose = document.getElementById('modal-close');
  const modalBody = document.getElementById('modal-body');

  subtitleInfo.textContent = `Source: ${radar.source} | As of: ${radar.as_of} | Model: ${radar.model_version}`;

  if (radar.calibration) {
    const errors = radar.calibration.candidates.map(x => `${x.name}: LOO log error ${x.loo_log_error}; multiplicative error ${x.loo_multiplicative_error}x`).join(' · ');
    methodNoteText.textContent = `Implied values are this entry's own estimates. predictLog compares TVL-only log-log with TVL + change_7d + age, fitted on ${radar.calibration.sample_size} tokened protocols by leave-one-out. ${errors}. Selected: ${radar.calibration.chosen}.`;
  }

  const preTokenCount = radar.rows.filter(r => r.token_status === 'pre-token').length;
  const liveCount = radar.already_live.length;
  const watchlistCovered = radar.watchlist_covered;

  headerStats.innerHTML = `
    <div class="stat-pill">
      <span>Rows</span>
      <strong>${radar.board_size}</strong>
    </div>
    <div class="stat-pill">
      <span>Watchlist</span>
      <strong>${watchlistCovered}/${radar.watchlist_size}</strong>
    </div>
    <div class="stat-pill">
      <span>Pre-Token</span>
      <strong>${preTokenCount}</strong>
    </div>
    <div class="stat-pill">
      <span>Live</span>
      <strong>${liveCount}</strong>
    </div>
  `;

  coverageSummary.textContent = `${radar.protocol_statuses.length} of ${radar.protocol_statuses.length} protocols accounted for. Watchlist coverage ${watchlistCovered}/${radar.watchlist_size}.`;
  coverageBody.innerHTML = radar.protocol_statuses.map(p => `<tr><td><strong>${p.name}</strong><div class="coverage-slug">${p.slug}</div></td><td>${p.status}</td><td>${p.reason}</td></tr>`).join('');
  coverageFooter.textContent = `All ${radar.protocol_statuses.length} snapshot protocols have a status and reason.`;

  const categories = [...new Set(radar.rows.map(r => r.category).filter(Boolean))].sort();
  categories.forEach(cat => {
    const opt = document.createElement('option');
    opt.value = cat;
    opt.textContent = cat;
    categoryFilter.appendChild(opt);
  });

  const chainsSet = new Set();
  radar.rows.forEach(r => {
    if (Array.isArray(r.chains)) {
      r.chains.forEach(c => chainsSet.add(c));
    }
  });
  const chains = [...chainsSet].sort();
  chains.forEach(chain => {
    const opt = document.createElement('option');
    opt.value = chain;
    opt.textContent = chain;
    chainFilter.appendChild(opt);
  });

  let currentStatusFilter = 'all';
  let currentCategory = '';
  let currentChain = '';
  let searchQuery = '';
  let sortColumn = 'rank';
  let sortAsc = true;

  function formatNum(n) {
    return Math.round(n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  }

  function formatUsd(n) {
    if (n === null || n === undefined) return 'N/A';
    if (n >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (n >= 1e6) return '$' + (n / 1e6).toFixed(2) + 'M';
    if (n >= 1e3) return '$' + (n / 1e3).toFixed(1) + 'K';
    return '$' + formatNum(n);
  }

  function formatPct(n) {
    if (n === null || n === undefined) return 'N/A';
    const sign = n > 0 ? '+' : '';
    return `<span class="${n >= 0 ? 'positive' : 'negative'}">${sign}${n.toFixed(1)}%</span>`;
  }

  function formatYears(y) {
    if (y === null || y === undefined) return 'Unknown';
    return y.toFixed(2) + ' yrs';
  }

  function valueRange(value) {
    const selected = radar.calibration.candidates.find(x => x.name === radar.calibration.chosen);
    const factor = selected ? selected.loo_multiplicative_error : 1;
    return `${formatUsd(value / factor)} – ${formatUsd(value * factor)} (÷ / × ${factor} LOO factor)`;
  }

  liveSummary.textContent = `${liveCount} protocols with a recorded symbol, Gecko ID, or positive market cap. These are excluded from launch ranking.`;
  liveBody.innerHTML = radar.already_live.map(p => `<tr><td><strong>${p.name}</strong><div class="coverage-slug">${p.slug}</div></td><td>${p.category || 'Unassigned'}</td><td class="num">${formatUsd(p.tvl_usd)}</td><td class="num">${formatUsd(p.mcap_usd)}</td><td>${[p.symbol, p.gecko_id, p.mcap_usd > 0 ? 'positive market cap' : null].filter(Boolean).join(' · ')}</td></tr>`).join('');
  liveFooter.textContent = `${liveCount} already-live protocols; none appear in the launch ranking.`;

  function computeFarmTotals(stepsDetail) {
    let totalCapital = 0;
    let totalGas = 0;
    let totalMins = 0;
    let totalDays = 0;

    stepsDetail.forEach(step => {
      totalCapital += step.capital_usd || 0;
      totalGas += (step.gas_usd || 0) * (step.times_per_month || 1);
      totalMins += (step.minutes || 0) * (step.times_per_month || 1);
      totalDays += step.days || 0;
    });

    const hours = Math.floor(totalMins / 60);
    const mins = totalMins % 60;

    const timeParts = [];
    if (totalDays > 0) timeParts.push(`${totalDays}d`);
    if (hours > 0) timeParts.push(`${hours}h`);
    if (mins > 0 || timeParts.length === 0) timeParts.push(`${mins}m`);
    const timeStr = timeParts.join(' ');

    const costSummary = `Cap: $${totalCapital} | Gas: $${totalGas} (1st mo)`;

    return {
      capital: totalCapital > 0 ? `$${totalCapital}` : '$0',
      gas: `$${totalGas} (1st mo)`,
      costSummary,
      time: timeStr
    };
  }

  function renderTable() {
    let filtered = radar.rows.filter(r => {
      if (currentStatusFilter !== 'all' && !r.farm_verdict.startsWith(currentStatusFilter)) return false;
      if (currentCategory && r.category !== currentCategory) return false;
      if (currentChain && (!Array.isArray(r.chains) || !r.chains.includes(currentChain))) return false;
      if (searchQuery) {
        const q = searchQuery.toLowerCase();
        const matchName = r.name.toLowerCase().includes(q);
        const matchSlug = r.slug.toLowerCase().includes(q);
        const matchChain = r.chains.some(c => c.toLowerCase().includes(q));
        const matchCat = (r.category || '').toLowerCase().includes(q);
        if (!matchName && !matchSlug && !matchChain && !matchCat) return false;
      }
      return true;
    });

    filtered.sort((a, b) => {
      let va = a[sortColumn];
      let vb = b[sortColumn];
      if (va === null || va === undefined) va = sortAsc ? Infinity : -Infinity;
      if (vb === null || vb === undefined) vb = sortAsc ? Infinity : -Infinity;
      if (typeof va === 'string') {
        const cmp = va.localeCompare(vb);
        return sortAsc ? cmp : -cmp;
      }
      return sortAsc ? va - vb : vb - va;
    });

    if (filtered.length === 0) {
      tableBody.innerHTML = `<tr><td colspan="9" style="text-align: center; color: var(--text-muted); padding: 1.5rem;">No protocols match the filter criteria.</td></tr>`;
      tableFooter.textContent = `Showing 0 of ${radar.rows.length} protocols`;
      return;
    }

    tableBody.innerHTML = filtered.map(r => {
      const chainsArr = Array.isArray(r.chains) ? r.chains : [];
      const chainDisplay = chainsArr.slice(0, 3).join(', ') + (chainsArr.length > 3 ? ` (+${chainsArr.length - 3} more)` : '');
      const fullChainTitle = chainsArr.join(', ') || 'No chain';
      return `
      <tr data-slug="${r.slug}" title="Chains: ${fullChainTitle}">
        <td style="font-family: var(--font-mono); font-weight: 600;">#${r.rank}</td>
        <td>
          <strong>${r.name}</strong>
          <div style="font-size: 0.72rem; color: var(--text-muted); font-family: var(--font-mono);">${r.slug} &bull; ${chainDisplay}</div>
        </td>
        <td>${r.category || 'Unassigned'}</td>
        <td class="num">${formatUsd(r.tvl_usd)}</td>
        <td class="num">${formatPct(r.change_7d)}</td>
        <td class="num" style="font-family: var(--font-mono);">${formatYears(r.years_listed)}</td>
        <td class="num">${formatUsd(r.mcap_usd)}</td>
        <td class="num highlight" style="font-weight: 600; color: var(--accent-cyan);">${formatUsd(r.implied_value_usd)}</td>
        <td><span class="badge ${r.token_status}">${r.token_status}</span></td>
      </tr>
    `;
    }).join('');

    tableFooter.textContent = `Showing ${filtered.length} of ${radar.rows.length} protocols`;

    tableBody.querySelectorAll('tr[data-slug]').forEach(tr => {
      tr.addEventListener('click', () => {
        const slug = tr.getAttribute('data-slug');
        const rowData = radar.rows.find(x => x.slug === slug);
        if (rowData) openModal(rowData);
      });
    });
  }

  function openModal(r) {
    const stepsDetail = r.farm_steps_detail || [];
    const chainsArr = Array.isArray(r.chains) ? r.chains : [];
    const displayChains = chainsArr.slice(0, 5).join(', ') + (chainsArr.length > 5 ? ` (+${chainsArr.length - 5} more)` : '');
    const fullChains = chainsArr.join(', ') || 'No chain';
    const farmTotals = computeFarmTotals(stepsDetail);
    const selectedCalibration = radar.calibration.candidates.find(x => x.name === radar.calibration.chosen);
    const looFactor = selectedCalibration ? selectedCalibration.loo_multiplicative_error : 1;

    modalBody.innerHTML = `
      <div class="modal-header-compact">
        <h2>${r.name} <span class="badge ${r.token_status}" style="margin-left: 0.5rem; vertical-align: middle;">${r.token_status}</span></h2>
        <div class="modal-subhead" style="font-size: 0.775rem; color: var(--text-muted); font-family: var(--font-mono); margin-top: 0.15rem;">
          <span>Slug: ${r.slug}</span> &bull; 
          <span>Chains: ${displayChains}</span>
          ${chainsArr.length > 5 ? `<details style="display:inline-block; margin-left: 0.4rem;"><summary style="cursor:pointer; color:var(--accent-cyan);">All chains (${chainsArr.length})</summary><div style="font-size:0.75rem; margin-top:0.2rem;">${fullChains}</div></details>` : ''}
        </div>
      </div>

      <div class="modal-stats-row">
        <div class="stat-card"><span>Rank</span><strong>#${r.rank}</strong></div>
        <div class="stat-card"><span>TVL</span><strong>${formatUsd(r.tvl_usd)}</strong></div>
        <div class="stat-card"><span>Market Cap</span><strong>${formatUsd(r.mcap_usd)}</strong></div>
        <div class="stat-card"><span>Implied Value · this entry's estimate</span><strong style="color: var(--accent-cyan);">${formatUsd(r.implied_value_usd)}</strong><small class="value-range">Range ${valueRange(r.implied_value_usd)}</small></div>
        <div class="stat-card"><span>7D Change</span><strong>${r.change_7d !== null ? (r.change_7d > 0 ? '+' : '') + r.change_7d.toFixed(1) + '%' : 'N/A'}</strong></div>
        <div class="stat-card"><span>Protocol Age</span><strong>${r.age_days !== null ? r.age_days + 'd (' + formatYears(r.years_listed) + ')' : 'Unknown'}</strong></div>
      </div>

      <div class="modal-grid-2col">
        <div class="modal-col">
          <h3>How this value is computed</h3>
          <div class="table-responsive">
            <table class="model-breakdown-table">
              <thead>
                <tr>
                  <th>Term / Input</th>
                  <th>Model Parameter</th>
                  <th class="num">Result</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td>TVL</td>
                  <td>Snapshot input</td>
                  <td class="num">${formatUsd(r.tvl_usd)}</td>
                </tr>
                <tr>
                  <td>7-day TVL change</td>
                  <td>Snapshot input</td>
                  <td class="num">${formatPct(r.change_7d)}</td>
                </tr>
                <tr>
                  <td>Years since listed_at</td>
                  <td>As of ${radar.as_of}</td>
                  <td class="num">${formatYears(r.years_listed)}</td>
                </tr>
                <tr>
                  <td>Fitted function</td>
                  <td>Tokened protocols · LOO</td>
                  <td class="num">${radar.calibration.chosen}</td>
                </tr>
                <tr>
                  <td>LOO multiplicative error</td>
                  <td>Divide and multiply estimate by this factor</td>
                  <td class="num">${looFactor}×</td>
                </tr>
                <tr style="background: rgba(56, 189, 248, 0.1); font-weight: 600;">
                  <td colspan="2" style="color: var(--accent-cyan);">Implied value · this entry's estimate</td>
                  <td class="num" style="color: var(--accent-cyan);">${formatUsd(r.implied_value_usd)}</td>
                </tr>
              </tbody>
            </table>
          </div>
          <div class="basis-note" style="margin-top: 0.35rem; font-size: 0.72rem; color: var(--text-muted);">
            <p>${r.valuation_basis}</p>
          </div>
        </div>

        <div class="modal-col">
          <h3>Farm plan</h3>
          <div class="table-responsive">
            <p class="farm-verdict">${r.farm_verdict}</p>
            <table class="farm-steps-table">
              <thead>
                <tr>
                  <th>Step</th>
                  <th>Cost</th>
                  <th>Time</th>
                </tr>
              </thead>
              <tbody>
                ${stepsDetail.map((step, idx) => `
                  <tr>
                    <td style="font-family: var(--font-mono); font-size: 0.72rem; white-space: normal;">#${idx + 1}: ${step.text}</td>
                    <td style="font-family: var(--font-mono); font-size: 0.72rem; color: var(--accent-amber);">${step.cost}</td>
                    <td style="font-family: var(--font-mono); font-size: 0.72rem; color: var(--accent-cyan);">${step.time}</td>
                  </tr>
                `).join('')}
                <tr style="background: rgba(251, 191, 36, 0.08); font-weight: 600;">
                  <td style="font-size: 0.75rem;">Total (1mo)</td>
                  <td style="font-size: 0.72rem; color: var(--accent-amber);">${farmTotals.costSummary}</td>
                  <td style="font-size: 0.72rem; color: var(--accent-cyan);">${farmTotals.time}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
      </div>
    `;
    detailModal.classList.remove('hidden');
  }

  modalClose.addEventListener('click', () => {
    detailModal.classList.add('hidden');
  });

  detailModal.addEventListener('click', (e) => {
    if (e.target === detailModal) {
      detailModal.classList.add('hidden');
    }
  });

  searchInput.addEventListener('input', (e) => {
    searchQuery = e.target.value.trim();
    renderTable();
  });

  categoryFilter.addEventListener('change', (e) => {
    currentCategory = e.target.value;
    renderTable();
  });

  statusFilter.addEventListener('change', (e) => {
    currentStatusFilter = e.target.value || 'all';
    renderTable();
  });

  chainFilter.addEventListener('change', (e) => {
    currentChain = e.target.value;
    renderTable();
  });

  filterBtns.forEach(btn => {
    btn.addEventListener('click', () => {
      filterBtns.forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      currentStatusFilter = btn.getAttribute('data-filter');
      renderTable();
    });
  });

  document.querySelectorAll('th.sortable').forEach(th => {
    th.addEventListener('click', () => {
      const col = th.getAttribute('data-sort');
      if (sortColumn === col) {
        sortAsc = !sortAsc;
      } else {
        sortColumn = col;
        sortAsc = true;
      }
      renderTable();
    });
  });

  renderTable();
})();
