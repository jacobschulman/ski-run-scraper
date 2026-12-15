const test = require("node:test");
const assert = require("node:assert/strict");
const { resorts } = require("../config.json");
const { fallbackSnow, fallbackSummary } = require("../lib/coverage-onthesnow");

const now = new Date("2026-12-15T05:00:00Z");
const resort = (key) => resorts.find((item) => item.key === key);
const okemo = resort("okemo");

// Reduced public pass report with references spanning multiple script chunks.
function page({
  row = {},
  snow = { base: 25.4, middle: null, summit: 38.1, last24: 0, last48: 2.54 },
  status = { openFlag: 1, openingDate: "2026-11-28" },
  lifts = { open: 3, total: 21 },
  runs = { open: 13, total: 121 },
} = {}) {
  const entries = {
    "1c": snow,
    "1d": lifts,
    "1e": runs,
    "20": status,
    "21": {
      uuid: "304",
      region: "vermont",
      slug: "okemo-mountain-resort",
      updatedAt: "2026-12-14T20:39:21+00:00",
      status: "$20",
      snow: "$1c",
      lifts: "$1d",
      runs: "$1e",
      ...row,
    },
  };
  const data = Object.entries(entries)
    .map(([id, value]) => `${id}:${JSON.stringify(value)}\n`)
    .join("");
  return [data.slice(0, 13), data.slice(13)]
    .map((part) => `<script>self.__next_f.push(${JSON.stringify([1, part])})</script>`)
    .join("");
}

test("snow and summary share a single public report per pass and collection", async () => {
  const urls = [];
  const request = async (url) => {
    urls.push(url);
    return page();
  };
  const [snow, report, unrelated] = await Promise.all([
    fallbackSnow(okemo, request, now),
    fallbackSummary(okemo, request, now),
    fallbackSummary(resort("mountsnow"), request, now),
  ]);
  assert.deepEqual(urls, ["https://www.onthesnow.com/epic-pass/skireport"]);
  assert.equal(unrelated, null);
  assert.deepEqual(report, {
    dataSource: "OnTheSnow",
    sourceUrl: urls[0],
    sourceLastUpdated: "2026-12-14T20:39:21.000Z",
    openingDate: "2026-11-28",
    status: "open",
    openLifts: 3,
    totalLifts: 21,
    openTrails: 13,
    totalTrails: 121,
  });
  assert.equal(snow.sourceLastUpdated, report.sourceLastUpdated);
  assert.equal(snow.timestamp, now.toISOString());
  assert.equal(snow.snowfall["24hour_inches"], 0);
  assert.equal(snow.snowfall["48hour_inches"], 1);
  assert.equal(snow.snowfall.overnight_inches, null);
  assert.equal(snow.snowfall.season_total_cm, null);
  assert.equal(snow.baseDepth.inches, 10);
  await fallbackSnow(okemo, request, new Date(+now + 900000));
  assert.equal(urls.length, 2);
});

test("a mid-mountain measurement never becomes a base depth", async () => {
  const request = async () => page({
    snow: { middle: 15.24, last24: 0, last48: null },
    status: { openFlag: 3, openingDate: "2026-12-12" },
  });
  const snow = await fallbackSnow(okemo, request, now);
  assert.deepEqual(snow.depthsCm, { base: null, middle: 15.24, summit: null });
  assert.deepEqual(snow.baseDepth, { cm: null, inches: null });
  assert.equal(snow.snowfall["48hour_inches"], null);
  assert.equal((await fallbackSummary(okemo, request, now)).status, "temporarily-closed");
});

test("pre-opening updates supply a scheduled date, never artificial snow or details", async () => {
  const request = async (url) => {
    assert.equal(url, "https://www.onthesnow.com/ikon-pass/skireport");
    return page({
      row: { uuid: "61", region: "ontario", slug: "blue-mountain" },
      snow: { last24: 0, last48: 0 },
      status: { openFlag: 2, openingDate: "2026-12-18" },
      lifts: { open: 0, total: 11 },
      runs: { open: null, total: 43 },
    });
  };
  const blue = resort("blue");
  assert.equal(await fallbackSnow(blue, request, now), null);
  const report = await fallbackSummary(blue, request, now);
  assert.equal(report.status, "closed");
  assert.equal(report.openingDate, "2026-12-18");
  assert.equal(report.openLifts, 0);
  assert.equal(report.openTrails, null);
  assert.equal(report.totalTrails, 43);
  assert.equal(report.Lifts, undefined);
  assert.equal(report.GroomingAreas, undefined);
});

test("fail closed for stale, ambiguous, future, mismatched, and unreported rows", async () => {
  for (const input of [
    { row: { updatedAt: "2026-12-13T22:59:00Z" } },
    { row: { updatedAt: "2026-12-15T05:16:00Z" } },
    { row: { updatedAt: "2026-12-14T20:39:21" } },
    { row: { region: "new-hampshire" } },
    { row: { uuid: "305" } },
    { row: { slug: "other-resort" } },
    { status: { openFlag: 5 } },
  ]) {
    const request = async () => page(input);
    assert.equal(await fallbackSnow(okemo, request, now), null);
    assert.equal(await fallbackSummary(okemo, request, now), null);
  }
  for (const request of [
    async () => "<html>Access unavailable</html>",
    async () => { throw Error("HTTP 503"); },
  ]) {
    assert.equal(await fallbackSnow(okemo, request, now), null);
    assert.equal(await fallbackSummary(okemo, request, now), null);
  }
});

test("missing or invalid measurements and counts stay unavailable", async () => {
  const request = async () => page({
    snow: { last24: 0, last48: 0, base: -1, summit: "missing" },
    lifts: { open: 9, total: 8 },
    runs: { open: -1, total: 0 },
    status: { openFlag: 1, openingDate: "2026-02-30" },
  });
  assert.equal(await fallbackSnow(okemo, request, now), null);
  const report = await fallbackSummary(okemo, request, now);
  assert.equal(report.openingDate, null);
  assert.equal(report.openLifts, null);
  assert.equal(report.totalLifts, 8);
  assert.equal(report.openTrails, null);
  assert.equal(report.totalTrails, null);
});

test("the regional Aspen Snowmass report is not attributed to individual mountains", async () => {
  let count = 0;
  const request = async () => { count++; return page(); };
  for (const key of ["aspenmountain", "aspenhighlands", "buttermilk"]) {
    assert.equal(await fallbackSnow(resort(key), request, now), null);
    assert.equal(await fallbackSummary(resort(key), request, now), null);
  }
  assert.equal(count, 0);
});
