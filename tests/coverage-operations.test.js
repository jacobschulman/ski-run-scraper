const test = require("node:test");
const assert = require("node:assert/strict");
const { vailSummary } = require("../lib/coverage-operations");
const { collectResort } = require("../lib/coverage-sources");
const { buildAggregate } = require("../lib/coverage-aggregates");
const { resorts } = require("../config.json");
const now = new Date("2026-12-15T05:00:00Z");
const stamp = "2026-12-14T21:53:16.6927128-07:00";
const resort = (key) => resorts.find((r) => r.key === key);
const sunapee = resort("mountsunapee");
function row(kind, open, total) {
  return `<div class="terrain_summary__tab_main" data-terrain-status-id="${kind}">
    <div class="terrain_summary__circle" data-open="${open}" data-total="${total}"></div></div>`;
}
const html = row("runs", 0, 19) + row("lifts", 0, 2);

test("zero requires explicit counts; unrelated, shared, broken or stale totals do not qualify", () => {
  assert.equal(vailSummary(html, resort("bigboulder"), stamp, now), null);
  assert.equal(vailSummary(html, resort("brandywine"), stamp, now), null);
  assert.equal(vailSummary(row("runs", "", 19) + row("lifts", 3, 2), sunapee, stamp, now), null);
  assert.equal(vailSummary(row("runs", 0, 0), sunapee, stamp, now), null);
  assert.equal(vailSummary(html + html, sunapee, stamp, now), null);
  assert.throws(() => vailSummary(html, sunapee, "2026-12-01T12:00:00Z", now), /Stale/);
  assert.equal(vailSummary(row("lifts", 1, 2), sunapee, stamp, now).openTrails, null);
});

test("verified summary is separate from named trails, lifts and rankings even during fallback failure", async () => {
  const feed = { Date: stamp, IsSuccessful: true, ResortId: 11, Lifts: [], GroomingAreas: [] };
  const request = async (url) => {
    if (url === sunapee.terrainUrl) return html + "FR.TerrainStatusFeed = " + JSON.stringify(feed);
    throw Error("offline");
  };
  const r = await collectResort(sunapee, request, now);
  assert.equal(r.operatingSummary.openTrails, 0);
  assert.equal(r.operatingSummary.totalTrails, 19);
  assert.equal(r.operatingSummary.totalLifts, 2);
  assert.equal(r.terrain, null);
  assert.equal(r.lifts, null);
  assert.equal(r.snow, null);
  assert.equal(buildAggregate({collectedAt: now.toISOString(),records:[r]}).resorts.mountsunapee.terrain, null);
  feed.ResortId = 15;
  assert.equal((await collectResort(sunapee, request, now)).operatingSummary, undefined);
});

test("reported grooming sections do not count as a full inventory or an all-closed resort", () => {
  const r = { key: "revelstoke", date: "2026-12-14", outcomes: {},
    terrain: { coverageScope: "reported-grooming-sections", GroomingAreas: [{Trails: [{IsOpen:null,IsGroomed:true}]}], Lifts: [] } };
  const a = buildAggregate({collectedAt: now.toISOString(), records:[r]});
  assert.equal(a.resorts.revelstoke.terrain, null);
  assert.equal(a.rankings.trails_open_count.some(item => item.resort === r.key), false);
});
