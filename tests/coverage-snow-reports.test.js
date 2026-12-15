const { test } = require("node:test");
const assert = require("node:assert/strict");
const { fetchSnow, supports } = require("../lib/coverage-snow-reports");
const { resorts } = require("../config.json");
const resort = (key) => resorts.find((r) => r.key === key);
const now = new Date("2026-12-15T05:00:00Z");

// Trimmed observations from the December 14 DOR and Ski New Mexico reports.
const copper = {
  location: { uuid: "790d9d98-8f25-4ed7-a231-408e4a0eeeff" },
  date: "2026-12-14 05:00:00",
  updated: 1797250504,
  unit_of_measurement: "in",
  overnight_amount: 1,
  base_depth: 21,
  computed: { "24_hour": 1, "48_hour": 2, "7_day": 8, total: 42 },
};
const bird = {
  location: { uuid: "6aecc5ce-a27a-4ff6-9780-8a2f6d9dc9d0" },
  date: "2026-12-14 09:00:00",
  updated: 1797264119,
  unit_of_measurement: "in",
  overnight_amount: 5,
  base_depth: 56,
  computed: { "24_hour": 6, "48_hour": 8, "7_day": 20, total: 130 },
};
const taos = {
  "@id": "https://skinewmexico.com/resorts/winter/taos-ski-valley#skiresort",
};
const observed = "2026-12-14T10:12:10-07:00";
const report = {
  "@type": "Report",
  about: taos,
  dateModified: observed,
  url: "https://skinewmexico.com/snow-report/taos-ski-valley-snow-report",
};
const day = {
  "@type": "Observation",
  observationAbout: taos,
  observationDate: observed,
  measuredProperty: "24 hour snowfall",
  value: 0,
  unitCode: "INH",
};
function jsonLd(...nodes) {
  return (
    '<script type="application/ld+json">' +
    JSON.stringify({ "@graph": nodes }) +
    "</script>"
  );
}

test("DOR selects the newest observation at the configured station even after edits", async () => {
  const snow = await fetchSnow(
    resort("snowbird"),
    async (url) => {
      assert.equal(
        url,
        "https://api.snowbird.com/api/v1/dor/drupal/snow-reports",
      );
      return [
        {
          ...bird,
          date: "2026-12-14 06:00:00",
          updated: 1797286277,
          computed: { "24_hour": 3 },
        },
        bird,
        { ...copper, date: "2026-12-14 10:00:00" },
      ];
    },
    now,
  );
  assert.equal(snow.sourceLastUpdated, "2026-12-14T16:01:59.000Z");
  assert.equal(snow.date, "2026-12-14");
  assert.equal(snow.snowfall["24hour_inches"], 6);
  assert.equal(snow.snowfall.overnight_inches, 5);
  assert.equal(snow.baseDepth.inches, 56);
  assert.equal(snow.snowfall.season_total_inches, 130);
  const c = await fetchSnow(resort("copper"), async () => [copper], now);
  assert.equal(c.snowfall["48hour_cm"], 5.1);
  assert.equal(c.snowfall["7day_inches"], 8);
  assert.equal(c.sourceLastUpdated, "2026-12-14T12:15:04.000Z");
  await assert.rejects(
    fetchSnow(
      resort("copper"),
      async () => [copper],
      new Date("2026-12-16T05:00:00Z"),
    ),
    /Stale/,
  );
});

test("wrong station, invalid units, stale edits and absent measurements fail closed", async () => {
  for (const value of [
    bird,
    { ...copper, unit_of_measurement: "cm" },
    { ...copper, updated: null },
    { ...copper, date: "2026-12-01 05:00:00" },
    {
      ...copper,
      computed: { "24_hour": null },
      overnight_amount: "",
      base_depth: -1,
    },
  ])
    await assert.rejects(fetchSnow(resort("copper"), async () => [value], now));
  assert(!supports("blue"));
});

test("Taos uses dated inch observations without borrowing weather or other resorts’ data", async () => {
  const page = jsonLd(
    report,
    day,
    { ...day, measuredProperty: "Base depth", value: 27 },
    { ...day, measuredProperty: "Season snowfall", value: 34 },
    { ...day, measuredProperty: "48 hour snowfall", value: 5, unitCode: "CMT" },
    {
      ...day,
      measuredProperty: "7 day snowfall",
      value: 5,
      observationDate: "2026-12-02",
    },
    { ...day, value: 18, observationAbout: { "@id": "another-mountain" } },
    { ...day, measuredProperty: "72 hour snowfall", value: 3 },
  );
  const snow = await fetchSnow(resort("taos"), async () => page, now);
  assert.equal(snow.sourceLastUpdated, observed);
  assert.equal(snow.snowfall["24hour_inches"], 0);
  assert.equal(snow.snowfall["48hour_inches"], null);
  assert.equal(snow.snowfall["7day_inches"], null);
  assert.equal(snow.snowfall.season_total_inches, 34);
  assert.equal(snow.baseDepth.inches, 27);
  for (const invalid of [
    jsonLd(day),
    jsonLd(report),
    jsonLd(report, { ...day, observationDate: null }),
  ])
    await assert.rejects(fetchSnow(resort("taos"), async () => invalid, now));
});

test("missing offsets, stale observations and future dates cannot pass the snow gate", async () => {
  for (const date of [
    "2026-12-14T10:12:10",
    "2026-12-11T10:12:10-07:00",
    "2026-12-15T10:12:10-07:00",
  ]) {
    const page = jsonLd(
      { ...report, dateModified: date },
      { ...day, observationDate: date },
    );
    await assert.rejects(
      fetchSnow(resort("taos"), async () => page, now),
      /timestamp/,
    );
  }
});

// Reduced Nuxt references from the public OpenSnow Taos summary. The page
// also contains forecasts and estimated histories that must never qualify.
function openSnowPage({
  units = "imperial", id = 89, state = "US-NM", slug = "taos",
  updated = "2026-12-14T17:12:10Z", rowTime = updated, estimate = false,
  source = 7, show = true, historySource = source, depth = 27, inches = 0,
} = {}) {
  const data = [];
  const ref = (value) => data.push(value) - 1;
  const obj = (fields) => ref(Object.fromEntries(
    Object.entries(fields).map(([name, value]) => [name, ref(value)]),
  ));
  obj({ id: source, slug: "resort", is_estimate: estimate });
  const history = obj({
    display_at: rowTime, source_id: historySource, snow_depth: depth, precip_snow: inches,
  });
  const forecast = obj({ display_at: updated, source_id: 9, precip_snow: 12 });
  const location = ref({
    id: ref(id),
    slug: ref(slug),
    state_code: ref(state),
    has_resort_report: ref(true),
    resort_report: obj({ display_at: updated, source_id: source, show_report: show }),
    history_snow_daily: ref([forecast, history]),
    forecast_snow_daily: ref([forecast]),
  });
  const tab = `location-tab-["snow-summary",{"slug":"taos","units":"${units}"},null]`;
  ref({ [tab]: ref({ location }) });
  return `<script type="application/json" id="__NUXT_DATA__">${JSON.stringify(data)}</script>`;
}

test("Taos prefers Ski New Mexico and falls back to matching resort observations after a 403", async () => {
  const primary = await fetchSnow(resort("taos"), async (url) => {
    assert.equal(url, report.url);
    return jsonLd(report, day);
  }, now);
  assert.equal(primary.dataSource, "Ski New Mexico");
  const fallback = await fetchSnow(resort("taos"), async (url) => {
    if (url === report.url) throw Error("Source HTTP 403");
    assert.equal(url, "https://opensnow.com/location/taos/snow-summary?units=imperial");
    return openSnowPage();
  }, now);
  assert.equal(fallback.dataSource, "OpenSnow");
  assert.equal(fallback.sourceLastUpdated, "2026-12-14T17:12:10Z");
  assert.equal(fallback.baseDepth.inches, 27);
  assert.equal(fallback.snowfall["24hour_inches"], 0);
  assert.equal(fallback.snowfall["48hour_inches"], null);
  assert.equal(fallback.snowfall["7day_inches"], null);
  assert.equal(fallback.snowfall.season_total_inches, null);
});

test("Taos rejects wrong units and locations, estimates, unanchored data and invalid times", async () => {
  for (const input of [
    { units: "metric" }, { id: 90 }, { state: "US-CO" }, { slug: "other" },
    { estimate: true }, { source: 9 }, { show: false }, { historySource: 8 },
    { depth: null, inches: -1 }, { rowTime: "2026-12-14T18:12:10Z" },
    { updated: "2026-12-14T17:12:10" }, { updated: "2026-12-12T17:12:10Z" },
    { updated: "2026-12-15T05:16:00Z" },
  ]) {
    await assert.rejects(fetchSnow(resort("taos"), async (url) => {
      if (url === report.url) throw Error("Source HTTP 403");
      return openSnowPage(input);
    }, now), /Source HTTP 403.*OpenSnow/);
  }
});
