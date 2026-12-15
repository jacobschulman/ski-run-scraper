// Snow-specific timestamps only. Neither the lift feed nor the weather forecast
// says when a resort measured its snow.
const cheerio = require("cheerio");
const { ageCheck, formatInTimeZone } = require("./coverage-time");
const { snowRecord } = require("./coverage-custom");

const primaryStations = {
  copper: "790d9d98-8f25-4ed7-a231-408e4a0eeeff",
  snowbird: "6aecc5ce-a27a-4ff6-9780-8a2f6d9dc9d0",
};
const taosUrl =
  "https://skinewmexico.com/snow-report/taos-ski-valley-snow-report";
const openSnowUrl = "https://opensnow.com/location/taos/snow-summary?units=imperial";
const taosId =
  "https://skinewmexico.com/resorts/winter/taos-ski-valley#skiresort";

function supports(key) {
  return key === "taos" || Object.hasOwn(primaryStations, key);
}

function dorSnow(reports, resort) {
  // An earlier observation can be edited later. Select by observation order,
  // then use that report's unambiguous Unix update time for freshness.
  const report =
    Array.isArray(reports) &&
    reports
      .filter(
        (item) =>
          item?.location?.uuid === primaryStations[resort.key] &&
          /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/.test(item.date),
      )
      .sort((a, b) => b.date.localeCompare(a.date))[0];
  if (!report || report.unit_of_measurement !== "in")
    throw Error("Missing primary DOR snow report in inches");
  if (!Number.isSafeInteger(report.updated))
    throw Error("Missing DOR snow report timestamp");
  const updated = new Date(report.updated * 1000);
  if (
    formatInTimeZone(updated, resort.timezone, "yyyy-MM-dd") !==
    report.date.slice(0, 10)
  )
    throw Error("DOR edit does not match the snow observation date");
  const totals = report.computed;
  return {
    updated: updated.toISOString(),
    values: {
      overnight: report.overnight_amount,
      day: totals?.["24_hour"],
      twoDays: totals?.["48_hour"],
      week: totals?.["7_day"],
      season: totals?.total,
      base: report.base_depth,
    },
  };
}

function taosSnow(html) {
  // The resort's own weather page omits the observation time. Ski New Mexico
  // publishes the resort report with a timestamp on each measured quantity.
  const $ = cheerio.load(html);
  const fields = new Map([
    ["24 hour snowfall", "day"],
    ["48 hour snowfall", "twoDays"],
    ["7 day snowfall", "week"],
    ["Season snowfall", "season"],
    ["Base depth", "base"],
  ]);
  for (const el of $('script[type="application/ld+json"]')) {
    let graph;
    try {
      graph = JSON.parse($(el).text())?.["@graph"];
    } catch {
      continue;
    }
    if (!Array.isArray(graph)) continue;
    const report = graph.find(
      (node) =>
        node?.["@type"] === "Report" &&
        node.about?.["@id"] === taosId &&
        node.url === taosUrl,
    );
    if (!report?.dateModified) continue;
    const values = {};
    for (const obs of graph) {
      const field = fields.get(obs?.measuredProperty);
      if (
        field &&
        obs["@type"] === "Observation" &&
        obs.observationAbout?.["@id"] === taosId &&
        obs.observationDate === report.dateModified &&
        obs.unitCode === "INH"
      )
        values[field] = obs.value;
    }
    return { updated: report.dateModified, values };
  }
  throw Error("Missing dated Taos snow report");
}

// The resort links to OpenSnow. Nuxt serializes the report as an array of
// references. Resolve only the imperial Taos record and its reported history,
// never the forecasts, weather station samples or modeled snowfall.
function openSnowTaos(html) {
  const $ = cheerio.load(html);
  const data = JSON.parse($('script#__NUXT_DATA__[type="application/json"]').text() || "null");
  if (!Array.isArray(data)) throw Error("Missing OpenSnow data");
  const at = (i) => (Number.isSafeInteger(i) && i >= 0 ? data[i] : undefined);
  const field = (obj, key) => at(obj?.[key]);
  const tab = 'location-tab-["snow-summary",{"slug":"taos","units":"imperial"},null]';
  const page = data.find((entry) => entry && Object.hasOwn(entry, tab));
  const location = field(field(page, tab), "location");
  if (
    field(location, "id") !== 89 ||
    field(location, "slug") !== "taos" ||
    field(location, "state_code") !== "US-NM" ||
    field(location, "has_resort_report") !== true
  ) throw Error("Missing imperial Taos resort record");

  const report = field(location, "resort_report");
  const source = field(report, "source_id");
  const updated = field(report, "display_at");
  const resortReported = data.some(
    (entry) =>
      field(entry, "id") === source &&
      field(entry, "slug") === "resort" &&
      field(entry, "is_estimate") === false,
  );
  if (!updated || source !== 7 || !resortReported || field(report, "show_report") !== true)
    throw Error("Missing resort-reported Taos snow observation");

  const history = field(location, "history_snow_daily");
  const row = Array.isArray(history) && history.map(at).find(
    (item) => field(item, "display_at") === updated && field(item, "source_id") === source,
  );
  if (!row) throw Error("Missing matching Taos daily snow report");
  return {
    updated,
    values: { day: field(row, "precip_snow"), base: field(row, "snow_depth") },
  };
}

function checkedSnow(resort, now, dataSource, sourceUrl, { updated, values }) {
  ageCheck(updated, now);
  for (const [key, value] of Object.entries(values))
    if (!Number.isFinite(value) || value < 0) values[key] = null;
  if (!Object.values(values).some(Number.isFinite))
    throw Error("Missing snow measurements");
  const date = formatInTimeZone(now, resort.timezone, "yyyy-MM-dd");
  return {
    ...snowRecord(resort, date, now, updated, values),
    dataSource,
    sourceUrl,
  };
}

async function fetchSnow(resort, request, now) {
  if (!supports(resort.key)) throw Error("Unsupported snow source");
  if (resort.key !== "taos") {
    const url = resort.apiConfig.baseUrl + "/api/v1/dor/drupal/snow-reports";
    return checkedSnow(resort, now, "DOR", url, dorSnow(await request(url), resort));
  }
  try {
    const primary = taosSnow(await request(taosUrl, { json: false }));
    return checkedSnow(resort, now, "Ski New Mexico", taosUrl, primary);
  } catch (primaryError) {
    try {
      const backup = openSnowTaos(await request(openSnowUrl, { json: false }));
      return checkedSnow(resort, now, "OpenSnow", openSnowUrl, backup);
    } catch (error) {
      throw Error(`${primaryError.message} (OpenSnow also failed with ${error.message})`);
    }
  }
}

module.exports = { supports, fetchSnow };
