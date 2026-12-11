const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const a = require("../lib/coverage-australia");
const { collectResort } = require("../lib/coverage-sources");
const config = require("../config.json");
const now = new Date("2026-12-08T08:25:00Z");
const fixture = (n) =>
  fs.readFileSync(__dirname + "/fixtures/coverage/" + n + ".html", "utf8");
for (const [key, terrainFile, snowFile, trails, lifts] of [
  ["perisher", "perishergroom", "perisher-snow", 121, 45],
  ["fallscreek", "fallsterrain", "fallscreek", 78, 15],
  ["hotham", "hothamterrain", "hotham", 0, 15],
])
  test(`${key}: replacement pages preserve explicit closures and reject summer snow`, async () => {
    const resort = config.resorts.find((r) => r.key === key);
    const request = async (u) =>
      fixture(
        u === a.urls[key].terrain
          ? terrainFile
          : u === a.urls[key].lifts
            ? "perisherlift"
            : snowFile,
      );
    const d = await a.terrain(resort, request, now);
    assert.equal(d.terrain.GroomingAreas[0].Trails.length, trails);
    assert.equal(d.terrain.Lifts.length, lifts);
    assert.equal(d.terrain.Lifts.filter((l) => l.Status === "Open").length, 0);
    assert.equal(
      d.terrain.GroomingAreas[0].Trails.filter((t) => t.IsOpen).length,
      0,
    );
    const r = await collectResort(resort, request, now);
    assert(r.lifts);
    assert.equal(!!r.terrain, trails > 0);
    assert.equal(r.snow, null);
    assert.match(r.outcomes.snow.reason, /Stale/);
  });
test("Perisher rejects an old trail timestamp and does not convert tomorrow plans to running lifts", () => {
  const resort = config.resorts.find((r) => r.key === "perisher");
  assert.throws(
    () =>
      a.parseTerrain(
        fixture("perishergroom").replace("08/12/2026", "01/12/2026"),
        resort,
        now,
        fixture("perisherlift"),
      ),
    /Stale/,
  );
  const d = a.parseTerrain(
    fixture("perishergroom"),
    resort,
    now,
    fixture("perisherlift").replace('alt="Closed"', 'alt="Open"'),
  );
  assert.equal(d.terrain.Lifts[0].Status, "Scheduled");
  assert.equal(d.sourceUpdated, null);
  assert.equal(d.terrain.reportTimes.terrain, "2026-12-08T06:00:00.000Z");
});
