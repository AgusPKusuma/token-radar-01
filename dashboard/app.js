(function () {
  const radar = window.RADAR;
  if (!radar) return;
  const byId = id => document.getElementById(id);
  const search = byId('search-input');
  const categorySelect = byId('category-filter');
  const statusSelect = byId('status-filter');
  const chainSelect = byId('chain-filter');
  const body = byId('table-body');
  const modal = byId('detail-modal');
  const modalBody = byId('modal-body');
  const selectedError = radar.calibration.candidates.find(c => c.name === radar.calibration.chosen);
  const factor = selectedError ? selectedError.loo_multiplicative_error : 1;
  let sortKey = 'rank';
  let ascending = true;

  const number = n => Math.round(n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const usd = n => {
    if (n === null || n === undefined) return 'N/A';
    if (n >= 1e9) return `$${(n / 1e9).toFixed(2)}B`;
    if (n >= 1e6) return `$${(n / 1e6).toFixed(2)}M`;
    if (n >= 1e3) return `$${(n / 1e3).toFixed(1)}K`;
    return `$${number(n)}`;
  };
  const pct = n => n === null || n === undefined ? 'Not reported' : `${n > 0 ? '+' : ''}${n.toFixed(1)}%`;
  const years = n => n === null || n === undefined ? 'Unknown' : `${n.toFixed(2)} years`;
  const esc = s => String(s ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));

  byId('subtitle-info').textContent = `${radar.source} | Snapshot date ${radar.as_of} | ${radar.model_version}`;
  const farmCount = radar.rows.filter(r => r.farm_verdict === 'FARM').length;
  const thinCount = radar.rows.filter(r => r.farm_verdict === 'THIN').length;
  const skipCount = radar.rows.length - farmCount - thinCount;
  byId('header-stats').innerHTML = `<div><b>${radar.board_size}</b><span>Rows</span></div><div><b>${radar.watchlist_covered}/${radar.watchlist_size}</b><span>Watchlist</span></div><div><b>${farmCount}</b><span>FARM</span></div><div><b>${thinCount}</b><span>THIN</span></div><div><b>${skipCount}</b><span>SKIP</span></div>`;
  const c = radar.calibration.fitted.coefficients;
  const equation = radar.calibration.fitted.features.filter(key => key !== 'intercept').map(key => {
    const value = Number(c[key] || 0);
    return `${value >= 0 ? '+' : '-'} ${Math.abs(value).toFixed(6)} * ${key}`;
  }).join(' ');
  const intercept = Number(c.intercept || 0).toFixed(6);
  const categoryPart = radar.calibration.chosen.includes('category residual') ? ' + category median residual * n/(n+5)' : '';
  const threshold = radar.calibration.verdict_thresholds;
  const transforms = radar.calibration.fitted.features.includes('change_7d_clipped') ? ' Inputs: ln(TVL USD), change_7d clipped to [-60, 120] and median-imputed per fold, and log1p(years since listed_at) median-imputed per fold.' : ' Input: ln(TVL USD).';
  const methodLines = byId('method-lines');
  const modelLine = document.createElement('div');
  modelLine.className = 'method-line';
  const fallbackTerms = ` Unsupported growth uses exp(clamp(0.08*tanh(change/40), -0.08, 0.08)); unsupported age uses exp(clamp(0.06*tanh(log1p(years)-median), -0.06, 0.06)).`;
  modelLine.innerHTML = `<strong>Formula</strong> implied USD = exp(${intercept}${equation ? ` ${equation}` : ''}${categoryPart})${fallbackTerms}${transforms} Category residual shrinks toward zero with k=5 when used.`;
  const candidateRows = radar.calibration.candidates.map(candidate => `<tr><td>${esc(candidate.name)}${candidate.name === radar.calibration.chosen ? ' (chosen)' : ''}</td><td>${esc(candidate.loo_log_error)}</td><td>${esc(candidate.loo_multiplicative_error)}x</td></tr>`).join('');
  const candidatesLine = document.createElement('div');
  candidatesLine.className = 'method-line';
  const v = radar.calibration.validation;
  candidatesLine.innerHTML = `<strong>Held-out errors</strong><div>Flat TVL multiple baseline: LOO ${v.baseline.loo_log_error} log / ${Math.exp(v.baseline.loo_log_error).toFixed(3)}x; older-to-newer ${v.baseline.chronological_log_error} log. Chosen ${esc(radar.calibration.chosen)}: LOO ${v.chosen.loo_log_error} log / ${Math.exp(v.chosen.loo_log_error).toFixed(3)}x; older-to-newer ${v.chosen.chronological_log_error} log (${v.chronological_test_count} newer tests).</div><table class="candidate-table"><thead><tr><th>Fit</th><th>LOO log error</th><th>LOO multiple</th></tr></thead><tbody>${candidateRows}</tbody></table>`;
  const verdictLine = document.createElement('div');
  verdictLine.className = 'method-line';
  verdictLine.innerHTML = `<strong>Verdict rule</strong> FARM: change >= 0%, lower value >= ${usd(threshold.lower_value_usd_min)}, breakeven <= 1%; THIN: change >= -10%, lower value >= $1M; else SKIP. ${esc(threshold.note)}`;
  const limitsLine = document.createElement('div');
  limitsLine.className = 'method-line';
  limitsLine.innerHTML = `<strong>Excluded</strong> ${Object.entries(radar.exclusion_counts).map(([reason, count]) => `${esc(reason)}: ${count}`).join(' | ') || '0 below-floor exclusions'}; watchlist entries always retained. <strong>Limits</strong> Implied value is this entry's estimate. "Records no token" means DefiLlama links no token. No token launch prediction.`;
  methodLines.append(modelLine, candidatesLine, verdictLine, limitsLine);

  for (const [select, values] of [[categorySelect, radar.rows.map(r => r.category)], [chainSelect, radar.rows.flatMap(r => r.chains)]]) {
    [...new Set(values.filter(value => value !== null && value !== undefined && value !== ''))].sort((a, b) => a.localeCompare(b)).forEach(value => {
      const option = document.createElement('option'); option.value = value; option.textContent = value; select.appendChild(option);
    });
  }

  byId('live-summary').textContent = `${radar.already_live.length} protocols have a token identifier or positive market cap recorded.`;
  byId('live-body').innerHTML = radar.already_live.map(p => `<tr><td>${esc(p.name)}<small>${esc(p.slug)}</small></td><td>${esc(p.category || 'Unassigned')}</td><td>${usd(p.tvl_usd)}</td><td>${usd(p.mcap_usd)}</td><td>${[p.symbol, p.gecko_id, p.mcap_usd > 0 ? 'positive market cap' : null].filter(Boolean).map(esc).join(' | ')}</td></tr>`).join('');
  byId('coverage-summary').textContent = `${radar.protocol_statuses.length} protocols accounted for. Watchlist ${radar.watchlist_covered}/${radar.watchlist_size}.`;
  byId('coverage-body').innerHTML = radar.protocol_statuses.map(p => `<tr><td>${esc(p.name)}<small>${esc(p.slug)}</small></td><td>${esc(p.status)}</td><td>${esc(p.reason)}</td></tr>`).join('');

  function render() {
    const q = search.value.trim().toLowerCase();
    const rows = radar.rows.filter(r => (!categorySelect.value || r.category === categorySelect.value)
      && (!statusSelect.value || r.farm_verdict === statusSelect.value)
      && (!chainSelect.value || r.chains.includes(chainSelect.value))
      && (!q || [r.name, r.slug, r.category, ...r.chains].some(v => String(v || '').toLowerCase().includes(q))));
    rows.sort((a, b) => {
      const av = a[sortKey], bv = b[sortKey];
      if (av === null || av === undefined) return bv === null || bv === undefined ? 0 : 1;
      if (bv === null || bv === undefined) return -1;
      const cmp = typeof av === 'string' ? av.localeCompare(bv) : av - bv;
      return ascending ? cmp : -cmp;
    });
    body.innerHTML = rows.map(r => `<tr data-slug="${esc(r.slug)}"><td>${r.rank}</td><td><strong>${esc(r.name)}</strong><small>${esc(r.slug)} | ${esc(r.chains.slice(0, 3).join(', '))}</small></td><td>${esc(r.category || 'Unassigned')}</td><td>${usd(r.tvl_usd)}</td><td>${pct(r.change_7d)}</td><td>${years(r.years_listed)}</td><td class="value">${usd(r.implied_value_usd)}</td><td><span class="verdict ${r.farm_verdict.toLowerCase()}">${r.farm_verdict}</span></td></tr>`).join('');
    document.querySelectorAll('[data-sort]').forEach(th => {
      th.classList.toggle('active-sort', th.dataset.sort === sortKey);
      th.classList.toggle('asc', th.dataset.sort === sortKey && ascending);
      th.classList.toggle('desc', th.dataset.sort === sortKey && !ascending);
    });
    byId('table-footer').textContent = `Showing ${rows.length} of ${radar.rows.length} records. Select a row for the estimate inputs and farm plan.`;
    body.querySelectorAll('[data-slug]').forEach(tr => tr.addEventListener('click', () => showDetail(radar.rows.find(r => r.slug === tr.dataset.slug))));
  }

  function showDetail(r) {
    if (!r) return;
    const fit = radar.calibration.fitted;
    const effects = new Map(fit.category_effects.map(e => [e.category, e]));
    const cat = r.category || 'Unassigned';
    const effect = effects.get(cat);
    const uses = feature => fit.features.includes(feature);
    const changeInput = r.change_7d === null ? (fit.imputation?.change_7d ?? 0) : Math.max(-60, Math.min(120, r.change_7d));
    const ageInput = r.years_listed === null ? (fit.imputation?.log_age ?? 0) : Math.log1p(r.years_listed);
    const allInputRows = [
      ['ln(TVL USD)', Math.log(Math.max(1, r.tvl_usd)).toFixed(6), true],
      ['7-day change clipped to [-60, 120]', r.change_7d === null ? `${changeInput.toFixed(6)} (fold median imputation)` : `${changeInput.toFixed(6)}%`, uses('change_7d_clipped')],
      ['log1p(years since listed_at)', r.years_listed === null ? `${ageInput.toFixed(6)} (fold median imputation)` : ageInput.toFixed(6), uses('log1p_years_listed')],
      ['Category residual', effect ? `${effect.adjustment.toFixed(6)} log units` : '0 log units', fit.name.includes('category residual')],
      ['Market cap', usd(r.mcap_usd), false],
    ];
    const inputRows = [...allInputRows.filter(([, , used]) => used), ...allInputRows.filter(([, , used]) => !used)];
    const lower = r.implied_value_usd / factor, upper = r.implied_value_usd * factor;
    const gasLabel = r.farm_steps_detail.find(s => s.gas_usd > 0)?.cost || 'No on-chain gas estimate';
    const plan = r.farm_steps_detail.map((s, i) => `<tr><td>${i + 1}. ${esc(s.text)}</td><td>${esc(s.cost)}</td><td>${esc(s.time)}</td></tr>`).join('');
    const totals = r.farm_totals;
    const factors = r.factor_details;
    modalBody.innerHTML = `<header class="detail-head"><div><p class="kicker">${esc(r.category || 'Unassigned')}</p><h2 id="detail-title">${esc(r.name)}</h2><p>${esc(r.slug)} | ${esc(r.chains.join(', '))}</p></div><span class="verdict ${r.farm_verdict.toLowerCase()}">${r.farm_verdict}</span></header>
      <div class="detail-values"><div><span>Implied value</span><b>${usd(r.implied_value_usd)}</b></div><div><span>Breakeven share</span><b>${(totals.breakeven_low * 100).toFixed(3)}% - ${(totals.breakeven_high * 100).toFixed(3)}%</b></div><div><span>Total cost range</span><b>${usd(totals.total_cost_low_usd)} - ${usd(totals.total_cost_high_usd)}</b></div><div><span>Capital at risk / gas</span><b>${usd(totals.capital_usd)} / ${usd(totals.gas_low_usd)} - ${usd(totals.gas_high_usd)}</b></div></div>
      <p class="range-note">Formula factors: TVL ${factors.tvl_factor}x; growth ${factors.growth_factor}x (${esc(factors.growth_basis)}); age ${factors.age_factor}x (${esc(factors.age_basis)}); category ${factors.category_factor}x. Errors: LOO ${factors.loo_log_error} log, older-to-newer ${factors.chronological_log_error} log. 4% yearly capital cost is an assumption. ${esc(gasLabel)}. ${esc(r.farm_reason)}</p>
      <h3>Estimate inputs</h3><p class="input-line">${inputRows.map(([label, value, used]) => `<span><strong>${esc(label)}:</strong> ${esc(value)} (${used ? 'used' : 'shown, not used'})</span>`).join('')}</p>
      <p class="basis">${esc(r.valuation_basis)}</p><h3>Farm plan</h3><table class="detail-table"><thead><tr><th>Action</th><th>Estimated cost</th><th>Time</th></tr></thead><tbody>${plan}<tr class="total"><td>Totals (capital at risk plus gas and 4% annual capital cost assumption)</td><td>Capital ${usd(totals.capital_usd)}; gas ${usd(totals.gas_low_usd)}-${usd(totals.gas_high_usd)}; annual capital charge ${usd(totals.capital_cost_usd)}; total ${usd(totals.total_cost_low_usd)}-${usd(totals.total_cost_high_usd)}</td><td>${totals.hours.toFixed(2)} hours; ${totals.days} days</td></tr></tbody></table>`;
    modal.classList.remove('hidden');
  }

  search.addEventListener('input', render);
  categorySelect.addEventListener('change', render);
  statusSelect.addEventListener('change', render);
  chainSelect.addEventListener('change', render);
  document.querySelectorAll('[data-sort]').forEach(th => th.addEventListener('click', () => {
    const key = th.dataset.sort;
    if (sortKey === key) ascending = !ascending; else { sortKey = key; ascending = true; }
    render();
  }));
  byId('modal-close').addEventListener('click', () => modal.classList.add('hidden'));
  byId('recompute-check').addEventListener('click', () => {
    const r = radar.rows[0];
    const f = r.factor_details;
    const check = Math.round(f.intercept_factor * f.tvl_factor * f.growth_factor * f.age_factor * f.category_factor);
    byId('recompute-result').textContent = ` ${usd(check)} computed vs ${usd(r.implied_value_usd)} recorded: ${Math.abs(check-r.implied_value_usd) <= Math.max(1,r.implied_value_usd*0.00001) ? 'PASS' : 'CHECK'}`;
  });
  modal.addEventListener('click', event => { if (event.target === modal) modal.classList.add('hidden'); });
  document.addEventListener('keydown', event => { if (event.key === 'Escape') modal.classList.add('hidden'); });
  render();
})();
