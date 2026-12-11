const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const script = fs.readFileSync(require('node:path').join(__dirname, '../scripts/pages-data-routing.js'), 'utf8');
const root = 'https://jacobschulman.github.io/ski-run-scraper/';
const raw = 'https://raw.githubusercontent.com/jacobschulman/ski-run-scraper/main/';
function setup() {
  const calls = [];
  let click;
  const window = { SKI_DATA_CONFIG: { dataBase: raw }, fetch: (...args) => { calls.push(args); return Promise.resolve('ok'); } };
  const document = { currentScript: { src: root + 'data/repository-data.js' }, baseURI: root + 'data/vail/snow.html', addEventListener: (_, fn) => { click = fn; } };
  vm.runInNewContext(script, { window, document, URL, Request });
  return { window, calls, click };
}
test('all current and historical data comes from main; interface and external URLs stay unchanged', () => {
  const { window } = setup();
  for (const input of ['snow/latest.json', 'snow/index.json', 'snow/2026-11-11.json', 'seasons/2025-2026/report.json', 'lifts/2026-01-09.ndjson'])
    assert.equal(window.SkiData.url(input), raw + 'data/vail/' + input);
  assert.equal(window.SkiData.url(root + 'data/coverage.json'), raw + 'data/coverage.json');
  for (const input of [root + 'config.json', root + 'data/manifest.json', 'trails.html', 'https://example.com/data/vail/snow/2025-01-01.json'])
    assert.equal(window.SkiData.url(input), input);
});
test('fetch preserves Request headers and options, including range reads', async () => {
  const { window, calls } = setup();
  const req = new Request(root + 'data/vail/lifts/2026-01-09.ndjson', { headers: { Range: 'bytes=-1000' } });
  await window.fetch(req, { cache: 'no-store' });
  assert.equal(calls[0][0].url, raw + 'data/vail/lifts/2026-01-09.ndjson');
  assert.equal(calls[0][0].headers.get('Range'), 'bytes=-1000');
  assert.equal(calls[0][1].cache, 'no-store');
});
test('queries survive routing and direct download links are redirected', () => {
  const { window, click } = setup();
  const link = { href: root + 'data/vail/terrain/2026-01-09.json?cache=1#x' };
  click({ target: { closest: () => link } });
  assert.equal(link.href, raw + 'data/vail/terrain/2026-01-09.json?cache=1#x');
  assert.equal(window.SkiData.url(root + 'data/vail/2026-01-09.json'), raw + 'data/vail/2026-01-09.json');
});
