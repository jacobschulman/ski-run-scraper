const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const vm = require('node:vm');
const { operatingSummary } = require('../dashboards/shared/published-data');
const { terrainSummary } = require('../scripts/audit-scrapers');
const now = Date.parse('2026-12-14T19:00:00Z');
const stamp = new Date(now).toISOString();

test('opening watch separates projected openings from observed counts and stale summaries', () => {
  const summary = { sourceLastUpdated: stamp, dataSource: 'Resort', openTrails: 0, totalTrails: 19,
    outlook: {sourceLastUpdated: stamp, status: 'closed', openingDate: '2026-12-18', dataSource: 'OnTheSnow'} };
  assert.deepEqual(operatingSummary(summary, now), {
    title: 'Projected opening Dec 18', details: '0/19 trails open', source: 'Resort · OnTheSnow',
  });
  assert.equal(operatingSummary(summary, now + 31*3600000), null);
  summary.outlook.sourceLastUpdated = '2026-01-01T00:00:00Z';
  assert.equal(operatingSummary(summary, now).title, '0/19 trails open');
  assert.equal(operatingSummary({...summary, openTrails: null}, now), null);
});

test('shared Vail feed never counts a neighboring mountain in the daily watch', () => {
  const feed = { Lifts: [{Status:'Open'}], GroomingAreas: [
    { Name:'Jack Frost', Trails:[{IsOpen:true}], Lifts:[{Status:'Open'}] },
    { Name:'Big Boulder', Trails:[], Lifts:[] },
  ] };
  assert.equal(terrainSummary(feed, 'Big Boulder').trails, 0);
  assert.equal(terrainSummary(feed, 'Big Boulder').openLifts, 0);
  assert.equal(terrainSummary(feed, 'Jack Frost').openTrails, 1);
});

test('Telluride snow page requests its own report, distinguishes zero from missing and gives the source', async () => {
  const script = readFileSync(join(__dirname, '../data/_templates/snow.html'), 'utf8')
    .split('<script>').at(-1).split('</script>')[0];
  const nodes = {};
  const calls = [];
  const element = () => ({appendChild(child) { this.child = child; }});
  const context = {
    window: { location: { pathname: '/ski-run-scraper/data/telluride/snow.html' } },
    document: {getElementById: id => nodes[id] ??= element(), createElement: element},
    fetch: async url => {
      calls.push(url);
      return {ok:true, json:async () => url.endsWith('index.json')
        ? {resorts:{telluride:{name:'Telluride'}}}
        : {date:'2026-12-14', dataSource:'Resort', lastUpdated:stamp, snowfall:{'24hour_inches':0, overnight_inches:null}}};
    }, console,
  };
  await vm.runInNewContext(script, context);
  assert.equal(nodes.resortName.textContent,'Telluride');
  assert.deepEqual(calls, ['../index.json','../telluride/snow/latest.json']);
  assert.match(nodes.content.innerHTML, />0"<\/div>/);
  assert.doesNotMatch(nodes.content.innerHTML, /undefined|null|5-Day Forecast/);
  assert.match(nodes.content.child.textContent, /Resort/);
});
