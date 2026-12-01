(function () {
  const radar = window.RADAR;
  if (!radar) {
    document.body.innerHTML = '<div style="padding: 2rem; color: #f87171; font-family: monospace;">Error: RADAR data not loaded.</div>';
    return;
  }

  // DOM elements
  const subtitleInfo = document.getElementById('subtitle-info');
  const headerStats = document.getElementById('header-stats');
  const searchInput = document.getElementById('search-input');
  const categoryFilter = document.getElementById('category-filter');
  const filterBtns = document.querySelectorAll('.filter-btn');
  const tableBody = document.getElementById('table-body');
  const tableFooter = document.getElementById('table-footer');
  const detailModal = document.getElementById('detail-modal');
  const modalClose = document.getElementById('modal-close');
  const modalBody = document.getElementById('modal-body');

  subtitleInfo.textContent = `Source: ${radar.source} | As of: ${radar.as_of} | Model: ${radar.model_version}`;

  const preTokenCount = radar.rows.filter(r => r.token_status === 'pre-token').length;
  const liveCount = radar.rows.filter(r => r.token_status === 'live').length;

  headerStats.innerHTML = `
    <div class="stat-pill">
      <span>Watchlist Size</span>
      <strong>${radar.watchlist_size}</strong>
    </div>
    <div class="stat-pill">
      <span>Total Scored</span>
      <strong>${radar.board_size}</strong>
    </div>
    <div class="stat-pill">
      <span>Pre-Token</span>
      <strong>${preTokenCount}</strong>
    </div>
    <div class="stat-pill">
      <span>Live Tokens</span>
      <strong>${liveCount}</strong>
    </div>
  `;

  // Populate categories
  const categories = [...new Set(radar.rows.map(r => r.category).filter(Boolean))].sort();
  categories.forEach(cat => {
    const opt = document.createElement('option');
    opt.value = cat;
    opt.textContent = cat;
    categoryFilter.appendChild(opt);
  });

  let currentStatusFilter = 'all';
  let currentCategory = '';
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

  function renderTable() {
    let filtered = radar.rows.filter(r => {
      if (currentStatusFilter !== 'all' && r.token_status !== currentStatusFilter) return false;
      if (currentCategory && r.category !== currentCategory) return false;
      if (searchQuery) {
        const q = searchQuery.toLowerCase();
        const matchName = r.name.toLowerCase().includes(q);
        const matchSlug = r.slug.toLowerCase().includes(q);
        const matchChain = r.chains.some(c => c.toLowerCase().includes(q));
        if (!matchName && !matchSlug && !matchChain) return false;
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
      tableBody.innerHTML = `<tr><td colspan="8" style="text-align: center; color: var(--text-muted); padding: 2rem;">No protocols match the filter criteria.</td></tr>`;
      tableFooter.textContent = `Showing 0 of ${radar.rows.length} protocols`;
      return;
    }

    tableBody.innerHTML = filtered.map(r => `
      <tr data-slug="${r.slug}">
        <td style="font-family: var(--font-mono); font-weight: 600;">#${r.rank}</td>
        <td>
          <strong>${r.name}</strong>
          <div style="font-size: 0.75rem; color: var(--text-muted); font-family: var(--font-mono);">${r.slug} &bull; ${r.chains.join(', ') || 'No chain'}</div>
        </td>
        <td>${r.category || 'Unassigned'}</td>
        <td class="num">${formatUsd(r.tvl_usd)}</td>
        <td class="num">${formatPct(r.change_7d)}</td>
        <td class="num">${formatUsd(r.mcap_usd)}</td>
        <td class="num highlight" style="font-weight: 600; color: var(--accent-cyan);">${formatUsd(r.implied_value_usd)}</td>
        <td><span class="badge ${r.token_status}">${r.token_status}</span></td>
      </tr>
    `).join('');

    tableFooter.textContent = `Showing ${filtered.length} of ${radar.rows.length} protocols`;

    // Attach click listeners to rows
    tableBody.querySelectorAll('tr[data-slug]').forEach(tr => {
      tr.addEventListener('click', () => {
        const slug = tr.getAttribute('data-slug');
        const rowData = radar.rows.find(x => x.slug === slug);
        if (rowData) openModal(rowData);
      });
    });
  }

  function openModal(r) {
    modalBody.innerHTML = `
      <div class="modal-header">
        <h2>${r.name}</h2>
        <div style="font-size: 0.8125rem; color: var(--text-muted); font-family: var(--font-mono);">
          Slug: ${r.slug} &bull; Chain(s): ${r.chains.join(', ') || 'N/A'} &bull; Status: <span class="badge ${r.token_status}">${r.token_status}</span>
        </div>
      </div>

      <div class="modal-meta-grid">
        <div class="meta-box">
          <span>Rank</span>
          <strong>#${r.rank}</strong>
        </div>
        <div class="meta-box">
          <span>TVL (USD)</span>
          <strong>${formatUsd(r.tvl_usd)}</strong>
        </div>
        <div class="meta-box">
          <span>Market Cap</span>
          <strong>${formatUsd(r.mcap_usd)}</strong>
        </div>
        <div class="meta-box">
          <span>Implied Value</span>
          <strong style="color: var(--accent-cyan);">${formatUsd(r.implied_value_usd)}</strong>
        </div>
        <div class="meta-box">
          <span>7D Change</span>
          <strong>${r.change_7d !== null ? r.change_7d.toFixed(1) + '%' : 'N/A'}</strong>
        </div>
        <div class="meta-box">
          <span>Protocol Age</span>
          <strong>${r.age_days !== null ? r.age_days + ' days' : 'Unknown'}</strong>
        </div>
      </div>

      <div class="basis-box">
        <h4>Valuation Basis</h4>
        <p>${r.valuation_basis}</p>
      </div>

      <h3 style="font-size: 1.125rem; margin-bottom: 0.5rem; color: var(--text-main);">Farm Playbook &amp; Action Steps</h3>
      <p style="font-size: 0.8125rem; color: var(--text-muted); margin-bottom: 1rem;">Concrete guidance for positioning and qualifying for potential protocol distributions.</p>

      <ul class="steps-list">
        ${r.farm_steps.map((step, idx) => `
          <li class="step-item">
            <div class="step-header">
              <span>Step ${idx + 1} of ${r.farm_steps.length}</span>
            </div>
            <div class="step-text">${step}</div>
          </li>
        `).join('')}
      </ul>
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

  // Event listeners for controls
  searchInput.addEventListener('input', (e) => {
    searchQuery = e.target.value.trim();
    renderTable();
  });

  categoryFilter.addEventListener('change', (e) => {
    currentCategory = e.target.value;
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

  // Initial render
  renderTable();
})();
