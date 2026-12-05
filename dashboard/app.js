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
  const marketCap = n => n === null || n === undefined ? 'N/A' : n >= 1e9 ? `$${(n / 1e9).toFixed(2)}B` : `$${(n / 1e6).toFixed(1)}M`;
  const oddsLabel = n => n === null || n === undefined ? 'n/a' : `${(n * 100).toFixed(1)}%`;
  const cents = n => `$${n.toFixed(2)}`;
  const costRange = (low, high) => `${cents(low)}-${cents(high)}`;
  const pct = n => n === null || n === undefined ? 'Not reported' : `${n > 0 ? '+' : ''}${n.toFixed(1)}%`;
  const years = n => n === null || n === undefined ? 'Unknown' : `${n.toFixed(2)} years`;
  const esc = s => String(s ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));

  byId('subtitle-info').textContent = `${radar.source} | Snapshot date ${radar.as_of} | ${radar.model_version}`;
  const farmCount = radar.rows.filter(r => r.farm_verdict === 'FARM').length;
  const thinCount = radar.rows.filter(r => r.farm_verdict === 'THIN').length;
  const skipCount = radar.rows.length - farmCount - thinCount;
  byId('header-stats').innerHTML = `<div><b>${radar.board_size}</b><span>Rows</span></div><div><b>${radar.watchlist_covered}/${radar.watchlist_size}</b><span>Watchlist</span></div><div><b>${farmCount}</b><span>FARM</span></div><div><b>${thinCount}</b><span>THIN</span></div><div><b>${skipCount}</b><span>SKIP</span></div>`;
  const c = radar.calibration.fitted.coefficients;
  const methodLines = byId('method-lines');
  const v = radar.calibration.validation;
  const candidateRows = radar.calibration.candidates.map(candidate => `<tr${candidate.name === radar.calibration.chosen ? ' class="chosen-fit"' : ''}><td>${esc(candidate.name)}${candidate.name === radar.calibration.chosen ? ' (chosen)' : ''}</td><td>${Number(candidate.loo_log_error).toFixed(3)}</td><td>${Number(candidate.chronological_log_error).toFixed(3)}</td></tr>`);
  candidateRows.push(`<tr><td>TVL baseline</td><td>${Number(v.baseline.loo_log_error).toFixed(3)}</td><td>${Number(v.baseline.chronological_log_error).toFixed(3)}</td></tr>`);
  const candidateTable = `<table class="candidate-table"><thead><tr><th>Value fit</th><th>LOO log error</th><th>Older-to-newer error</th></tr></thead><tbody>${candidateRows.join('')}</tbody></table>`;
  const odds = radar.token_odds_model;
  const oddsStatus = odds.beats_baseline_both ? 'beat the baseline on both tests' : 'did not beat the baseline on both tests';
  const oddsTable = `<table class="candidate-table"><thead><tr><th>Token odds fit</th><th>LOO loss/base</th><th>LOO AUC/base</th><th>Old&gt;new loss/base</th><th>Old&gt;new AUC/base</th></tr></thead><tbody><tr><td>Logistic; ${odds.trained_count} protocols</td><td>${odds.loo.model_log_loss.toFixed(3)} / ${odds.loo.baseline_log_loss.toFixed(3)}</td><td>${odds.loo.model_auc.toFixed(3)} / ${odds.loo.baseline_auc.toFixed(3)}</td><td>${odds.chronological.model_log_loss.toFixed(3)} / ${odds.chronological.baseline_log_loss.toFixed(3)}</td><td>${odds.chronological.model_auc.toFixed(3)} / ${odds.chronological.baseline_auc.toFixed(3)}</td></tr></tbody></table>`;
  const exclusionLabels = { 'token recorded': 'Token recorded', 'version marker': 'Version marker', 'category:Bridge': 'Bridge', 'category:Canonical Bridge': 'Canonical Bridge', 'category:CEX': 'CEX', 'category:Liquid Staking': 'Liquid Staking', 'wrapped/staked/staking word': 'Wrapped or staked word', 'restaking/bridge product': 'Restaking or bridge product', 'category:Restaked BTC': 'Restaked BTC', 'category:Liquid Restaking': 'Liquid Restaking' };
  const exclusions = Object.entries(radar.exclusion_counts).map(([reason, count]) => `${esc(exclusionLabels[reason] || reason)} ${count}`).join(' | ') || 'none';
  const skipReasons = Object.entries(radar.rows.filter(r => r.farm_verdict === 'SKIP').reduce((counts, r) => { const reason = r.farm_reason || 'unspecified'; counts[reason] = (counts[reason] || 0) + 1; return counts; }, {})).map(([reason, count]) => `${esc(reason)}: ${count}`).join(' | ') || 'none';
  const capitalByTier = 'Ethereum $2,000 | Solana $500 | BNB Chain $750 | Lower-cost L2 $1,000 | Other chains $1,000';
  const excludedTotal = Object.values(radar.exclusion_counts).reduce((sum, count) => sum + count, 0);
  if (radar.protocol_statuses.length !== radar.board_size + excludedTotal) throw new Error('Coverage accounting assertion failed');
  methodLines.innerHTML = `<div class="method-line"><strong>Value formula</strong><span>TVL base = exp(6.965 + 0.522 * ln(TVL)); implied value = base x growth factor x age factor. Growth and age factors are bounded assumptions and not supported by held-out test.</span></div><div class="method-line fit-tables">${candidateTable}${oddsTable}</div><div class="method-line"><strong>Token odds</strong><span>Token odds: information only, ${oddsStatus}; multiplier 1.000x. Association with a recorded token, not a prediction of whether or when one is issued. Labels: ${odds.token_recorded_count} recorded / ${odds.no_token_recorded_count} no token recorded.</span></div><div class="method-line"><strong>Odds floor</strong><span>n/a = below the floor, not in the odds fit</span></div><div class="method-line compact-line"><strong>Excluded</strong><span>${radar.protocol_statuses.length} = ${radar.board_size} ranked + ${excludedTotal} excluded: ${exclusions}.</span></div><div class="method-line compact-line"><strong>SKIP / capital</strong><span>${skipReasons}. ${capitalByTier}</span></div><div class="method-line"><strong>Recompute</strong><span><button id="recompute-check" type="button">Recompute first row</button><span id="recompute-result" role="status"></span></span></div><div class="method-line"><strong>Verdict rule</strong><span>High cost = high gas estimate + 4% yearly capital charge. SKIP if 7d change &lt; -10% or implied value &lt; $1M or high cost &gt; 10% of capital; FARM if change &gt;= 0%, implied value &gt;= $5M and high cost &lt;= 2% of capital; else THIN.</span></div>`;

  const verdictReason = r => `FARM rule: change ${pct(r.change_7d)} >= 0%; value ${usd(r.implied_value_usd)} >= $5M; cost ${((r.farm_totals.total_cost_high_usd / r.farm_totals.capital_usd) * 100).toFixed(2)}% <= 2% of capital.`;
  const farmTop = radar.rows.filter(r => r.farm_verdict === 'FARM').sort((a, b) => b.implied_value_usd - a.implied_value_usd).slice(0, 3);
  byId('farm-cards').innerHTML = farmTop.map(r => {
    const t = r.farm_totals;
    return `<button type="button" class="farm-card" data-farm-slug="${esc(r.slug)}"><span class="farm-card-head"><strong>${esc(r.name)}</strong><span class="verdict farm">FARM</span></span><span class="farm-metrics"><span>Implied value <b>${usd(r.implied_value_usd)}</b></span><span>Total cost <b>${costRange(t.total_cost_low_usd, t.total_cost_high_usd)}</b><small>Gas ${costRange(t.gas_low_usd, t.gas_high_usd)} + capital charge ${cents(t.capital_cost_usd)}</small></span><span>Breakeven <b>${costRange(t.total_cost_low_usd, t.total_cost_high_usd)} vs implied ${usd(r.implied_value_usd)}</b></span><span>Hold time <b>${t.days} days</b></span></span><span class="farm-reason">${verdictReason(r)}</span></button>`;
  }).join('');
  byId('farm-cards').querySelectorAll('[data-farm-slug]').forEach(card => card.addEventListener('click', () => showDetail(radar.rows.find(r => r.slug === card.dataset.farmSlug))));
  const tokenRecordedExcluded = radar.exclusion_counts['token recorded'] || 0;
  byId('farm-summary').innerHTML = `Value: TVL base x growth x age (growth and age are bounded assumptions). LOO log error: chosen ${Number(selectedError.loo_log_error).toFixed(3)} vs TVL baseline ${Number(v.baseline.loo_log_error).toFixed(3)}. ${radar.board_size} ranked | <button type="button" id="excluded-count">${tokenRecordedExcluded}</button> token recorded excluded.`;
  byId('excluded-count').addEventListener('click', () => byId('live-body').closest('.live-panel').scrollIntoView({ behavior: 'smooth' }));

  for (const [select, values] of [[categorySelect, radar.rows.map(r => r.category)], [chainSelect, radar.rows.flatMap(r => r.chains)]]) {
    [...new Set(values.filter(value => value !== null && value !== undefined && value !== ''))].sort((a, b) => a.localeCompare(b)).forEach(value => {
      const option = document.createElement('option'); option.value = value; option.textContent = value; select.appendChild(option);
    });
  }

  byId('live-summary').textContent = `${radar.already_live.length} protocols have a token identifier or positive market cap recorded.`;
  byId('live-body').innerHTML = radar.already_live.map(p => `<tr><td>${esc(p.name)}<small>${esc(p.slug)}</small></td><td>${esc(p.category || 'Unassigned')}</td><td>${usd(p.tvl_usd)}</td><td>${marketCap(p.mcap_usd)}</td><td>${[p.symbol, p.gecko_id, p.mcap_usd > 0 ? 'positive market cap' : null].filter(Boolean).map(esc).join(' | ')}</td></tr>`).join('');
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
    body.innerHTML = rows.map(r => `<tr data-slug="${esc(r.slug)}"><td>${r.rank}</td><td><strong>${esc(r.name)}</strong><small>${esc(r.slug)} | ${esc(r.chains.slice(0, 3).join(', '))}</small></td><td>${esc(r.category || 'Unassigned')}</td><td>${usd(r.tvl_usd)}</td><td>${pct(r.change_7d)}</td><td>${years(r.years_listed)}</td><td>${oddsLabel(r.token_odds)}</td><td class="value">${usd(r.implied_value_usd)}</td><td><span class="verdict ${r.farm_verdict.toLowerCase()}">${r.farm_verdict}</span></td></tr>`).join('');
    document.querySelectorAll('[data-sort]').forEach(th => {
      th.classList.toggle('active-sort', th.dataset.sort === sortKey);
      th.classList.toggle('asc', th.dataset.sort === sortKey && ascending);
      th.classList.toggle('desc', th.dataset.sort === sortKey && !ascending);
    });
    byId('table-footer').textContent = `Showing ${rows.length} of ${radar.rows.length} records. Select a row for the estimate inputs and farm plan.`;
    body.querySelectorAll('[data-slug]').forEach(tr => tr.addEventListener('click', () => showDetail(radar.rows.find(r => r.slug === tr.dataset.slug))));
  }

  function basisText(t) { return String(t).replace(/,?\s*not supported by held-out test/, ''); }
  function showDetail(r) {
    if (!r) return;
    const fit = radar.calibration.fitted;
    const effects = new Map(fit.category_effects.map(e => [e.category, e]));
    const cat = r.category || 'Unassigned';
    const effect = effects.get(cat);
    const uses = feature => fit.features.includes(feature);
    const changeInput = r.change_7d === null ? (fit.imputation?.change_7d ?? 0) : Math.max(-60, Math.min(120, r.change_7d));
    const ageInput = r.years_listed === null ? (fit.imputation?.log_age ?? 0) : Math.log1p(r.years_listed);
    const factors = r.factor_details;
    const inputRows = [
      ['Fitted TVL base', usd(factors.base_value_usd), 100],
      ['Growth factor', `${factors.growth_factor.toFixed(3)}x (${esc(basisText(factors.growth_basis))})`, Math.min(100, Math.max(0, factors.growth_factor * 50))],
      ['Age factor', `${factors.age_factor.toFixed(3)}x (${esc(basisText(factors.age_basis))})`, Math.min(100, Math.max(0, factors.age_factor * 50))],
      ['Category factor', `${factors.category_factor.toFixed(3)}x${factors.category_used ? '' : ' (unused)'} `],
      ['Token odds', `${oddsLabel(r.token_odds)}${r.token_odds === null ? '' : ' recorded-token association'}; ${r.token_odds_multiplier.toFixed(3)}x value multiplier`],
    ];
    const lower = r.implied_value_usd / factor, upper = r.implied_value_usd * factor;
    const gasLabel = r.farm_steps_detail.find(s => s.gas_usd > 0)?.cost || 'No on-chain gas estimate';
    const plan = r.farm_steps_detail.map((s, i) => `<tr><td>${i + 1}. ${esc(s.text)}</td><td>${esc(s.cost)}</td><td>${esc(s.time)}</td></tr>`).join('');
    const totals = r.farm_totals;
    const cost = [totals.total_cost_low_usd, totals.total_cost_high_usd].map(cents);
    const breakeven = costRange(totals.total_cost_low_usd, totals.total_cost_high_usd);
    const computed = factors.base_value_usd * factors.growth_factor * factors.age_factor * (factors.category_used ? factors.category_factor : 1);
    const peers = r.nearest_token_peers.map(p => `<li><strong>${esc(p.name)}</strong> (${esc(p.slug)}) - ${usd(p.tvl_usd)} TVL; Token recorded${p.symbol ? ` (${esc(p.symbol)})` : ''}; market cap ${marketCap(p.mcap_usd)}.</li>`).join('');
    modalBody.innerHTML = `<header class="detail-head"><div><p class="kicker">${esc(r.category || 'Unassigned')}</p><h2 id="detail-title">${esc(r.name)}</h2><p>${esc(r.slug)} | ${esc(r.chains.join(', '))}</p></div><div class="verdict-block"><span class="verdict ${r.farm_verdict.toLowerCase()}">${r.farm_verdict}</span><p class="verdict-reason">${r.farm_verdict === 'FARM' ? verdictReason(r) : `${r.farm_reason || 'THIN'}; change ${pct(r.change_7d)}, value ${usd(r.implied_value_usd)}, cost ${((totals.total_cost_high_usd / totals.capital_usd) * 100).toFixed(2)}% of capital.`}</p></div></header>
      <div class="detail-values"><div><span>Implied value</span><b>${usd(r.implied_value_usd)}</b></div><div><span>Breakeven</span><b>${breakeven} vs implied ${usd(r.implied_value_usd)}</b></div><div><span>Cost: gas + capital charge</span><b>${cost[0]}-${cost[1]}</b></div><div><span>Capital at risk</span><b>${usd(totals.capital_usd)} (not a cost)</b></div></div>
      <p class="range-note">Full precision calculation: fitted TVL base x growth x age${factors.category_used ? ' x category' : ''} = ${usd(computed)}; ${Math.abs(Math.round(computed) - r.implied_value_usd) <= 1 ? 'MATCH' : 'MISMATCH'} with recorded ${usd(r.implied_value_usd)}. Factors below are rounded to 3 decimals. Error: LOO ${factors.loo_log_error.toFixed(3)} log; older-to-newer ${factors.chronological_log_error.toFixed(3)} log. High cost is ${((totals.total_cost_high_usd / totals.capital_usd) * 100).toFixed(2)}% of capital. ${esc(gasLabel)}</p>
      <h3>Why this rank</h3><div class="factor-bars">${inputRows.slice(0, 3).map(([label, value, width]) => `<div class="factor-bar"><span>${esc(label)}: ${esc(value)}</span><span class="bar-track"><i style="width:${width}%"></i></span></div>`).join('')}</div><p class="input-line">${inputRows.slice(3).map(([label, value]) => `<span><strong>${esc(label)}:</strong> ${esc(value)}</span>`).join('')}</p><p class="basis">Token odds describe recorded-token association. They do not predict whether or when this protocol issues a token. Value factors use bounded assumption.</p><h3>Nearest TVL peers with a recorded token</h3><ol>${peers}</ol>
      <h3>Farm plan</h3><table class="detail-table"><thead><tr><th>Action</th><th>Estimated cost</th><th>Time</th></tr></thead><tbody>${plan}<tr class="total"><td>Cost totals (capital principal excluded)</td><td>Gas $${totals.gas_low_usd.toFixed(2)}-$${totals.gas_high_usd.toFixed(2)}; 4% yearly capital charge $${totals.capital_cost_usd.toFixed(2)}; total $${totals.total_cost_low_usd.toFixed(2)}-$${totals.total_cost_high_usd.toFixed(2)}</td><td>${totals.hours.toFixed(2)} hours; ${totals.days} days</td></tr></tbody></table>`;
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
    const check = Math.round(f.base_value_usd * f.growth_factor * f.age_factor * (f.category_used ? f.category_factor : 1));
    byId('recompute-result').textContent = ` ${usd(check)} computed vs ${usd(r.implied_value_usd)} recorded: ${check === r.implied_value_usd ? 'MATCH' : 'MISMATCH'}`;
  });
  modal.addEventListener('click', event => { if (event.target === modal) modal.classList.add('hidden'); });
  document.addEventListener('keydown', event => { if (event.key === 'Escape') modal.classList.add('hidden'); });
  render();
})();
