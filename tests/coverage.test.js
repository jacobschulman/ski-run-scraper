const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs"),
  os = require("node:os"),
  path = require("node:path");
const {
  collect,
  collectResort,
  filterVail,
  terrainRecord,
} = require("../lib/coverage-sources");
const { publicationPlan, allowed } = require("../scripts/run-coverage");
const config = require("../config.json");
const terrain = require("./fixtures/breckenridge-terrain-http.json");
const now = new Date("2026-12-08T18:00:00Z");
const resort = config.resorts.find((r) => r.key === "vail");
const feed = { ...terrain, ResortId: 15, Date: "2026-12-08T10:55:00-07:00" };
const request = async (url) =>
  url === resort.terrainUrl
    ? `FR.TerrainStatusFeed = ${JSON.stringify(feed)};`
    : 'FR.snowReportData = {"LastUpdatedText":"Updated November 01, 2026 at 5:00 AM MST","BaseDepth":{"Inches":18}};';
test("stale snow preserves terrain and lifts, and shared resorts remain isolated", async () => {
  const r = await collectResort(resort, request, now);
  assert(r.terrain);
  assert(r.lifts);
  assert.equal(r.snow, null);
  assert.equal(r.outcomes.snow.reason, "stale-snow-report");
  const d = filterVail(
    {
      ResortId: 28,
      Lifts: [],
      GroomingAreas: [
        { Name: "Jack Frost", Trails: [{ Name: "A" }], Lifts: [{ Name: "A" }] },
        { Name: "Big Boulder", Trails: [], Lifts: [] },
      ],
    },
    config.resorts.find((r) => r.key === "bigboulder"),
  );
  assert.equal(d.GroomingAreas.length, 1);
  assert.equal(d.GroomingAreas[0].Trails.length, 0);
  assert.equal(d.Lifts.length, 0);
});
test("sources without a report timestamp explicitly disclose collection-only freshness", () => {
  const r = terrainRecord(feed, null, now);
  assert.equal(r.sourceLastUpdated, null);
  assert.equal(r.freshnessBasis, "collection-only");
  assert.throws(
    () => terrainRecord(feed, "2020-01-01T00:00:00Z", now),
    /Stale/,
  );
});
function root() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ski-coverage-test-"));
  for (const [file, d] of Object.entries({
    "latest.json": { other: { kept: true } },
    "latest-snow.json": {
      vail: { data: { timestamp: "2026-12-07T18:00:00Z", kept: true } },
    },
    "latest-lifts.json": {},
    "index.json": { resorts: {} },
  }))
    fs.writeFileSync(path.join(dir, file), JSON.stringify(d));
  return dir;
}
test("publication preserves rejected capabilities, old indexes and unrelated resorts", async () => {
  const dir = root();
  try {
    const r = await collectResort(resort, request, now);
    const writes = publicationPlan(
      { collectedAt: now.toISOString(), records: [r] },
      dir,
      ["vail/terrain/2025-12-01.json"],
      now,
    );
    assert.equal(writes.get("latest.json").other.kept, true);
    assert.equal(writes.get("latest-snow.json").vail.data.kept, true);
    assert(!writes.has("vail/snow/2026-12-08.json"));
    assert.equal(writes.get("aggregates/latest.json").resorts.vail.snow, null);
    assert(writes.get("aggregates/latest.json").resorts.vail.terrain);
    assert(!allowed("aggregates/2025-12-01.json", now));
    assert(writes.get("vail/terrain/index.json").files.includes("2025-12-01"));
    assert(writes.get("vail/terrain/index.json").files.includes("2026-12-08"));
    assert([...writes.keys()].every((f) => allowed(f, now)));
    assert(!allowed("vail/terrain/2026-12-07.json", now));
    assert(!allowed("vail/seasons/2025-2026/report.json", now));
    assert(!allowed("../config.json", now));
    assert.throws(
      () =>
        publicationPlan(
          { collectedAt: now.toISOString(), records: [r] },
          dir,
          ["vail/lifts/2026-12-08.ndjson"],
          now,
        ),
      /not checked out/,
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
test("complete source failures remain visible for every configured resort", async () => {
  const result = await collect({
    resorts: config.resorts.slice(0, 3),
    now,
    request: async () => {
      throw Error("HTTP 503");
    },
  });
  assert.equal(result.records.length, 3);
  for (const r of result.records)
    for (const k of ["terrain", "snow", "lifts"])
      assert.equal(r.outcomes[k].status, "unavailable");
});

test("summary-only publication leaves snow, terrain and lift history unchanged", () => {
  const dir = root();
  try {
    const operatingSummary = {
      sourceLastUpdated: now.toISOString(), dataSource: "Vail Resorts",
      openTrails: 0, totalTrails: 20, openLifts: 0, totalLifts: 7,
    };
    const outcomes = Object.fromEntries(["terrain", "lifts", "snow"]
      .map(k => [k, {status:"unavailable", reason:"empty"}]));
    const writes = publicationPlan({
      collectedAt: now.toISOString(), records: [{key:"liberty", date:"2026-12-08", outcomes, operatingSummary}],
    }, dir, [], now);
    const health = writes.get("coverage.json");
    assert.equal(health.summary["summary-only"], 1);
    assert.equal(health.summary.current, 0);
    assert.equal(health.summary.terrain, 0);
    assert.equal(health.resorts.liberty.operatingSummary.totalTrails, 20);
    assert.equal([...writes.keys()].some(file => file.startsWith("liberty/")), false);
    assert.equal(writes.get("aggregates/latest.json").resorts.liberty.terrain, null);
  } finally {
    fs.rmSync(dir, {recursive:true, force:true});
  }
});

test("Groomd index uses the current mountain report and excludes retired trails", async () => {
  const dir = root();
  try {
    const record = await collectResort(resort, request, now);
    const current = {Id: 1, Name: "Pine", Difficulty: "Blue", IsOpen: true, IsGroomed: true};
    const terrain = {...record.terrain, GroomingAreas: [{Name: "East", Trails: [current], Lifts: []}]};
    fs.mkdirSync(path.join(dir, "vail/terrain"), {recursive: true});
    const old = "vail/terrain/2026-12-07.json";
    fs.writeFileSync(path.join(dir, old), JSON.stringify({
      ...terrain, scrapedAt: "2026-12-07T18:00:00Z",
      GroomingAreas: [{Name: "East", Trails: [
        {...current, IsGroomed: false}, {...current, Id: 2, Name: "Retired"}
      ], Lifts: []}],
    }));
    const file = "vail/trails/index.json";
    const plan = (value) => publicationPlan(
      {collectedAt: now.toISOString(), records: [{...record, terrain: value}]},
      dir, [old, file], now,
    );
    const result = plan(terrain).get(file);
    assert.equal(result.lastUpdated, feed.Date);
    assert.equal(result.trailCount, 1);
    assert.deepEqual(result.trails[0], {
      name: "Pine", slug: "pine", difficulty: "Blue", area: "East",
      isOpen: true, isGroomedToday: true, groomingPercentage: 50,
      currentStreak: 1, longestStreak: 1,
    });
    assert(!plan(null).has(file));
    assert(!plan({...terrain, coverageScope: "partial"}).has(file));
    assert(allowed(file, now));
    assert(!allowed("vail/trails/data/pine.json", now));
    assert(!allowed("vail/trails/index.json/extra", now));
  } finally {
    fs.rmSync(dir, {recursive: true, force: true});
  }
});
