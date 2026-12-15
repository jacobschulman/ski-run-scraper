const { test } = require("node:test");
const assert = require("node:assert/strict");
const { snow, summary } = require("../lib/coverage-aspen");
const { cachedRequest } = require("../lib/coverage-sources");
const { resorts } = require("../config.json");
const aspen = resorts.find((r) => r.key === "aspenmountain");
const now = new Date("2026-12-15T05:00:00Z");

// Selected fields from the Dec 14 Colorado Ski Country USA public report.
const mountain = {
  resort: {
    resort_title: "Aspen Mountain",
    snocountry_resort_id: "303003",
    is_active: true,
    is_open: true,
    enable_status_override: false,
  },
  snow_report: {
    updated: "2026-12-14T19:36:08.243634-07:00",
    snow_total_24_hour: 1,
    snow_total_48_hour: 2,
    overnight_snowfall: null,
    mid_mountain_snow_depth: 17,
    available_lifts: 9,
    open_lifts: 3,
    available_green_trails: 0,
    open_green_trails: "",
    available_intermediate_trails: 52,
    open_intermediate_trails: 26,
    available_black_trails: 25,
    open_black_trails: 8,
    available_expert_trails: 63,
    open_expert_trails: 5,
  },
};
const regional =
  (report = {}, resort = {}) =>
  async (url) => {
    if (!url.includes("snow.coloradoski.com")) throw Error("Non-JSON response");
    return {
      open_resorts: [
        {
          resort: { ...mountain.resort, ...resort },
          snow_report: { ...mountain.snow_report, ...report },
        },
      ],
      closed_resorts: [],
    };
  };

test("Aspen public regional report provides source-qualified independent counts and snowfall", async () => {
  let calls = 0;
  const request = cachedRequest(async (url) => {
    if (url.includes("snow.coloradoski.com")) calls++;
    return regional()(url);
  });
  const s = await snow(aspen, request, now);
  const totals = await summary(aspen, request, now);
  assert.equal(calls, 1);
  assert.deepEqual(totals, {
    sourceLastUpdated: "2026-12-15T02:36:08.243Z",
    sourceUrl: "https://snow.coloradoski.com/view/publicreport-feed",
    dataSource: "Colorado Ski Country USA",
    status: "open",
    openLifts: 3,
    totalLifts: 9,
    openTrails: 39,
    totalTrails: 140,
  });
  assert.equal(s.sourceLastUpdated, totals.sourceLastUpdated);
  assert.equal(s.snowfall["24hour_inches"], 1);
  assert.equal(s.snowfall["48hour_inches"], 2);
  assert.equal(s.baseDepth.inches, null);
  assert.equal(s.depthsCm.middle, 43.2);
  assert.equal(s.snowfall.overnight_inches, null);
  assert.equal(s.snowfall["7day_cm"], null);
  assert.equal(s.snowfall.season_total_inches, null);
});

test("Aspen direct data takes precedence and preserves nulls, reported zero and metric units", async () => {
  const s = await snow(
    aspen,
    async () => ({
      lastUpdated: "09:51 AM Dec 14, 2026",
      snow24Hours: { inches: "0", centimeters: "0" },
      snow48Hours: { inches: "2", centimeters: "5" },
      snow7Days: { inches: "--" },
      snowBase: { inches: "23", centimeters: "58" },
    }),
    now,
  );
  assert.equal(s.dataSource, "Aspen Snowmass");
  assert.equal(s.sourceLastUpdated, "2026-12-14T16:51:00.000Z");
  assert.equal(s.snowfall["24hour_inches"], 0);
  assert.equal(s.snowfall["48hour_cm"], 5);
  assert.equal(s.snowfall["7day_inches"], null);
  assert.equal(s.snowfall.overnight_inches, null);
  assert.equal(s.baseDepth.cm, 58);
});

test("Aspen summary ignores incomplete or contradictory counts, snow rejects invalid values", async () => {
  const partial = regional({
    open_lifts: 99,
    open_green_trails: "",
    available_green_trails: 11,
    snow_total_24_hour: "",
    snow_total_48_hour: -1,
  });
  const d = await summary(aspen, partial, now);
  assert.equal(d.openLifts, null);
  assert.equal(d.openTrails, null);
  await assert.rejects(snow(aspen, partial, now), /measurements/);
  assert.equal(
    (await snow(aspen, regional({ snow_total_24_hour: 0 }), now)).snowfall[
      "24hour_inches"
    ],
    0,
  );
});

test("wrong mountain, stale, future, or ambiguous data never replaces missing Aspen output", async () => {
  for (const req of [
    regional({}, { snocountry_resort_id: "303004" }),
    regional({ updated: "2026-12-11T12:00:00Z" }),
    regional({ updated: "2026-12-17T12:00:00Z" }),
    regional({ updated: "2026-12-14T19:00:00" }),
    regional({ updated: null }),
  ]) {
    await assert.rejects(summary(aspen, req, now), /matching|timestamp/);
    await assert.rejects(snow(aspen, req, now), /matching|timestamp/);
  }
});
