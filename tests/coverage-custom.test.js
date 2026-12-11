const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs"),
  path = require("node:path");
const custom = require("../lib/coverage-custom"),
  config = require("../config.json");
const now = new Date("2026-12-08T08:00:00Z");
const fixture = (k) =>
  fs.readFileSync(
    path.join(__dirname, "fixtures/coverage", k + ".html"),
    "utf8",
  );
const resort = (k) => config.resorts.find((r) => r.key === k);
test("official source fixtures preserve trail/lift identities and status totals", () => {
  for (const [method, key, file, trails, lifts, open] of [
    ["alta", "alta", "alta", 128, 5, 0],
    ["telluride", "telluride", "telluride", 157, 17, 0],
    ["louise", "lakelouise", "lakelouise", 171, 13, 11],
    ["banff", "banff", "banff", 120, 12, 27],
    ["norquay", "norquay", "norquay", 79, 6, 8],
    ["killington", "killington", "killington-terrain", 167, 19, 12],
    ["taos", "taos", "taos", 101, 13, 10],
  ]) {
    const d = custom[method](fixture(file), resort(key), now).terrain;
    const ts = d.GroomingAreas.flatMap((a) => a.Trails);
    assert.equal(ts.length, trails, key);
    assert.equal(d.Lifts.length, lifts, key);
    assert.equal(ts.filter((t) => t.IsOpen).length, open, key);
    assert(ts.every((t) => t.Id && t.Name));
  }
});
test("custom snow retains measured zero, units, null missing values and source report time", () => {
  const lake = custom.louise(fixture("lakelouise"), resort("lakelouise"), now);
  assert.equal(lake.snow.snowfall["24hour_cm"], 0);
  assert.equal(lake.snow.baseDepth.cm, 34);
  assert.equal(lake.sourceUpdated, "2026-12-08T01:45:25-06:00");
  const snow = custom.banffSnow(fixture("banff-snow"), resort("banff"), now);
  assert.equal(snow.baseDepth.cm, 48);
  assert.equal(snow.snowfall.overnight_cm, null);
  assert.equal(snow.sourceLastUpdated, "2026-12-07T13:22:00.000Z");
  const norquay = custom.norquay(fixture("norquay"), resort("norquay"), now);
  assert.equal(norquay.snow.baseDepth.cm, 35);
  assert.equal(norquay.snow.snowfall["7day_cm"], 3);
});
test("missing snow markers fail instead of inventing an empty current report", () => {
  assert.throws(
    () => custom.louise("<report/>", resort("lakelouise"), now),
    /timestamp/,
  );
  assert.throws(
    () => custom.banffSnow("<html/>", resort("banff"), now),
    /Missing/,
  );
  assert.throws(() => custom.alta("<html/>", resort("alta"), now), /Missing/);
  assert.throws(() => custom.taos("<html/>", resort("taos"), now), /Missing/);
});

test("Canadian permanent daylight time produces the same source time on old and new ICU runtimes", () => {
  const { formatInTimeZone, fromZonedTime } = require("../lib/coverage-time");
  assert.equal(
    fromZonedTime("2026-12-07T07:22:00", "America/Edmonton").toISOString(),
    "2026-12-07T13:22:00.000Z",
  );
  assert.equal(
    formatInTimeZone(
      new Date("2026-12-08T07:30:00Z"),
      "America/Vancouver",
      "yyyy-MM-dd HH:mm",
    ),
    "2026-12-08 00:30",
  );
  assert.equal(
    fromZonedTime("2025-12-07T07:22:00", "America/Edmonton").toISOString(),
    "2025-12-07T14:22:00.000Z",
  );
});
