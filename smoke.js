import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const root = new URL('.', import.meta.url);
const dataPath = new URL('out/data.js', root);
const appPath = new URL('dashboard/app.js', root);
const dataSource = readFileSync(dataPath, 'utf8');
const appSource = readFileSync(appPath, 'utf8');

class Element {
  constructor(id = '') {
    this.id = id;
    this.value = '';
    this.textContent = '';
    this.dataset = {};
    this.listeners = {};
    this.children = [];
    this.classList = { add() {}, remove() {}, toggle() {} };
    this._html = '';
  }
  set innerHTML(value) {
    this._html = value;
    this.rows = [...value.matchAll(/<tr data-slug="([^"]+)">/g)].map((match) => {
      const row = new Element();
      row.dataset.slug = match[1];
      return row;
    });
  }
  get innerHTML() { return this._html; }
  addEventListener(type, callback) { (this.listeners[type] ||= []).push(callback); }
  dispatch(type, event = {}) { for (const fn of this.listeners[type] || []) fn({ target: this, ...event }); }
  appendChild(child) { this.children.push(child); }
  querySelectorAll(selector) {
    if (selector !== '[data-slug]') return [];
    return this.rows || [];
  }
}

const ids = ['search-input', 'category-filter', 'status-filter', 'chain-filter', 'table-body', 'detail-modal', 'modal-body', 'subtitle-info', 'header-stats', 'method-lines', 'live-summary', 'live-body', 'coverage-summary', 'coverage-body', 'table-footer', 'modal-close', 'recompute-check', 'recompute-result'];
const elements = Object.fromEntries(ids.map((id) => [id, new Element(id)]));
const oddsSortHeader = new Element();
oddsSortHeader.dataset.sort = 'token_odds';
const document = {
  getElementById: (id) => elements[id] || (elements[id] = new Element(id)),
  createElement: () => new Element(),
  querySelector: () => ({ classList: { toggle() {} } }),
  querySelectorAll: (selector) => selector === '[data-sort]' ? [oddsSortHeader] : [],
  addEventListener() {},
};
const context = vm.createContext({ window: {}, document, console, Math, Number, String, Object, Map, Set });
vm.runInContext(dataSource, context, { filename: 'data.js' });
vm.runInContext(appSource, context, { filename: 'app.js' });
const radar = context.window.RADAR;
assert.ok(radar?.rows?.length, 'data.js loaded a non-empty ranked board');
assert.equal(radar.token_odds_model.trained_count, radar.token_odds_model.token_recorded_count + radar.token_odds_model.no_token_recorded_count, 'odds fit uses both binary outcomes');
assert.ok(Number.isFinite(radar.token_odds_model.loo.model_log_loss) && Number.isFinite(radar.token_odds_model.chronological.model_auc), 'odds holdout metrics are finite');
assert.equal(radar.token_odds_model.used_for_value, false, 'odds do not perturb the preserved value model');
assert.ok(radar.token_odds_model.multiplier.includes('1.000x'), 'odds multiplier is explicit');
const unavailableOdds = radar.rows.filter(row => row.tvl_usd < radar.floor_usd);
assert.ok(unavailableOdds.length > 0, 'board includes rows below the odds fit floor');
assert.ok(unavailableOdds.every(row => row.token_odds === null), 'rows below the floor have unavailable odds, never a placeholder');
assert.ok(radar.rows.filter(row => row.tvl_usd >= radar.floor_usd).every(row => Number.isFinite(row.token_odds)), 'rows at or above the floor retain fitted odds');
assert.equal((elements['table-body']._html.match(/>n\/a<\/td>/g) || []).length, unavailableOdds.length, 'every unavailable odds row renders n/a');
assert.ok(elements['method-lines']._html.includes('n/a = below the floor, not in the odds fit'), 'method block explains n/a once');
assert.ok(elements['method-lines']._html.includes(`${radar.protocol_statuses.length} = ${radar.board_size} ranked + ${radar.protocol_statuses.length - radar.board_size} excluded:`), 'method block shows the ranked and excluded reconciliation first');
const marketCapStrings = [...elements['live-body']._html.matchAll(/\$([\d,.]+)M\b/g)].map(match => Number(match[1].replace(/,/g, '')));
assert.ok(marketCapStrings.every(value => value <= 999.9), 'market caps at or above $1B are not displayed in millions');
console.log(`Market cap M/B assertion checked ${marketCapStrings.length} strings.`);

const visibleRows = () => elements['table-body'].querySelectorAll('[data-slug]').map((row) => row.dataset.slug);
assert.equal(visibleRows().length, radar.rows.length, 'initial render shows every ranked row');
const unavailableSlugs = new Set(unavailableOdds.map(row => row.slug));
oddsSortHeader.dispatch('click');
assert.ok(visibleRows().slice(-unavailableOdds.length).every(slug => unavailableSlugs.has(slug)), 'n/a odds sort last ascending');
oddsSortHeader.dispatch('click');
assert.ok(visibleRows().slice(-unavailableOdds.length).every(slug => unavailableSlugs.has(slug)), 'n/a odds sort last descending');
for (const row of radar.rows) {
  const element = elements['table-body'].querySelectorAll('[data-slug]').find((item) => item.dataset.slug === row.slug);
  assert.ok(element, `ranked row ${row.slug} exists in the rendered table`);
  element.dispatch('click');
  assert.ok(elements['modal-body'].innerHTML.includes(row.name), `detail opens for ${row.slug}`);
  assert.ok(elements['modal-body'].innerHTML.includes('MATCH'), `detail calculation matches for ${row.slug}`);
  assert.ok(!elements['modal-body'].innerHTML.includes('MISMATCH'), `detail has no mismatch for ${row.slug}`);
  assert.ok(row.token_odds === null ? row.tvl_usd < radar.floor_usd : Number.isFinite(row.token_odds) && row.token_odds >= 0 && row.token_odds <= 1, `token odds are fitted or marked n/a for ${row.slug}`);
  assert.equal(row.token_odds_multiplier, 1, `value multiplier preserves the existing value for ${row.slug}`);
  assert.equal(row.nearest_token_peers.length, Math.min(3, radar.already_live.length), `peer set is complete for ${row.slug}`);
  assert.ok(row.nearest_token_peers.every(peer => typeof peer.outcome === 'string' && peer.outcome.includes('Token recorded')), `peer outcomes are present for ${row.slug}`);
  assert.match(elements['modal-body'].innerHTML, /Why this rank/, `rank explanation is shown for ${row.slug}`);
  assert.match(elements['modal-body'].innerHTML, /Nearest TVL peers/, `token peers are shown for ${row.slug}`);
}

elements['recompute-check'].dispatch('click');
assert.match(elements['recompute-result'].textContent, /MATCH/, 'recompute matches the recorded first row');

for (const [id, values, predicate] of [
  ['category-filter', [...new Set(radar.rows.map((row) => row.category).filter(Boolean))], (row, value) => row.category === value],
  ['status-filter', [...new Set(radar.rows.map((row) => row.farm_verdict))], (row, value) => row.farm_verdict === value],
  ['chain-filter', [...new Set(radar.rows.flatMap((row) => row.chains))], (row, value) => row.chains.includes(value)],
]) {
  const select = elements[id];
  for (const value of values) {
    select.value = value;
    select.dispatch('change');
    const expected = Array.from(radar.rows).filter((row) => predicate(row, value)).map((row) => row.slug).sort();
    assert.deepEqual(visibleRows().sort(), expected, `${id}=${value} renders matching rows`);
  }
  select.value = '';
  select.dispatch('change');
}
for (const row of radar.rows) {
  elements['search-input'].value = row.slug;
  elements['search-input'].dispatch('input');
  assert.deepEqual(visibleRows(), [row.slug], `search filter=${row.slug} renders the matching row`);
}
elements['search-input'].value = '';
elements['search-input'].dispatch('input');
console.log(`Smoke PASS: ${radar.rows.length} detail views, ${unavailableOdds.length} n/a odds rows, recompute, and all search/category/status/chain filter values.`);
