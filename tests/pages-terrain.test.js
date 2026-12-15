const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
const sample = {
  coverageScope: 'reported-grooming-sections',
  GroomingAreas: [{Name: 'Highline', Trails: [
    {Id: 'north-run', Name: 'Run', IsGroomed: true, IsOpen: null},
    {Id: 'south-run', Name: 'Run', IsGroomed: null, IsOpen: false},
  ]}],
};

function page() {
  const nodes = {};
  const element = () => ({
    style: {}, children: [], appendChild(child) { this.children.push(child); },
    addEventListener() {}, querySelectorAll: () => [],
    set textContent(value) { this.innerHTML = String(value); },
    get textContent() { return this.innerHTML; },
  });
  const document = {
    getElementById: id => nodes[id] ??= element(),
    createElement: element, addEventListener() {},
  };
  const context = vm.createContext({
    window: {addEventListener() {}, location: {protocol: 'file:'}},
    initNav() {}, document, URLSearchParams, sample, RESORT_KEY: 'revelstoke',
  });
  return {nodes, context, run: js => vm.runInContext(js, context)};
}

test('partial terrain does not imply a closed mountain or a reopening', () => {
  const {nodes, run} = page();
  const script = read('dashboards/terrain-dashboard.html').split('<script>').at(-1).split('</script>')[0];
  run(script);
  run(`
    const trails = flattenTrails(sample);
    const summary = summarize(trails, [], true);
    renderStats(summary);
    renderAreas(summary);
    renderTrailTable(trails);
  `);
  assert.match(nodes['stats-grid'].children[2].innerHTML, /—/);
  assert.match(nodes['stats-grid'].children[3].innerHTML, /Reported sections/);
  assert.match(nodes.areas.children[0].innerHTML, /Access unknown/);
  assert.match(nodes['trail-list'].children[0].innerHTML, /Access unknown/);
  assert.match(nodes['trail-list'].children[1].innerHTML, /Closed/);
  assert.equal(run('summarize([{...trails[0], isOpen:true}], trails).reopened.length'), 0);
  assert.match(run('accessBadge(true)'), />Open</);
});

test('grooming highlights distinguish sections with the same trail name', () => {
  const {nodes, run} = page();
  run(read('data/resort.js'));
  run("terrainData = sample; currentDate = '2026-12-14'; renderOverview()");
  assert.match(nodes.content.innerHTML, /Groomed sections/);
  assert.match(nodes.content.innerHTML, /Access unknown/);
  assert.match(nodes.content.innerHTML, /season=2026-2027&id=north-run/);
  assert.doesNotMatch(nodes.content.innerHTML, /0\/2|Closed/);
  const html = run('terrainData={GroomingAreas:[{Trails:[{IsOpen:false}]}]}; renderSnowConditionsWidget(0)');
  assert.match(html, /0\/1/);
  assert.match(html, /Open trails/);
});

test('season reports do not count unknown access as closed', async () => {
  const {nodes, context, run} = page();
  const season = {id:'2026-2027', label:'2026/27'};
  const report = {season, resortName:'Revelstoke', errors:[], observedDays:1,
    snapshot: {coverageScope:sample.coverageScope},
    trails: [{id:'north-run', name:'Run', status:'Unknown', isOpen:null, isGroomed:true}]};
  context.location = {pathname:'/data/revelstoke/trails.html', search:''};
  context.fetch = async url => ({ok:true, json:async () => url.endsWith('report.json')
    ? report : {currentSeason:season.id, seasons:[season]}});
  await run(read('data/season-pages.js'));
  assert.match(nodes.heading.textContent, /Grooming sections/);
  assert.match(nodes.content.innerHTML, /Unknown · Groomed/);
  assert.doesNotMatch(nodes.content.innerHTML, /0\/1/);
});
