// The Colorado Ski Country USA public snow report supplies independent, dated
// mountain summaries. It does not identify individual trails or lifts.
const { snowRecord } = require("./coverage-custom");
const { formatInTimeZone, ageCheck } = require("./coverage-time");
const { checkSnowFreshness } = require("./snow-freshness");

const regionalUrl = "https://snow.coloradoski.com/view/publicreport-feed";
const mountainIds = {
  aspenmountain: "303003",
  aspenhighlands: "303004",
  buttermilk: "303027",
};

function measurement(value) {
  if (typeof value === "string" && /^\d+(?:\.\d+)?$/.test(value.trim()))
    value = Number(value);
  return Number.isFinite(value) && value >= 0 ? value : null;
}
function reportTime(value, resort, now) {
  const gate = checkSnowFreshness(
    "aspensnowmass",
    { snowReport: { lastUpdated: value } },
    { timezone: resort.timezone, now },
  );
  if (!gate.accepted) throw Error(gate.reason);
  return gate.sourceUpdatedAt;
}
async function regionalReport(resort, request, now) {
  const data = await request(regionalUrl);
  const row = [
    ...(data.open_resorts || []),
    ...(data.closed_resorts || []),
  ].find(
    ({ resort: r }) =>
      r?.resort_title === resort.name &&
      String(r.snocountry_resort_id) === mountainIds[resort.key],
  );
  const report = row?.snow_report;
  if (!report || row.resort.is_active === false)
    throw Error("No matching Colorado Ski Country USA report");
  ageCheck(report.updated, now);
  return {
    report,
    info: {
      dataSource: "Colorado Ski Country USA",
      sourceUrl: regionalUrl,
      sourceLastUpdated: new Date(report.updated).toISOString(),
    },
    resortInfo: row.resort,
  };
}

async function summary(resort, request, now) {
  const { report, info, resortInfo } = await regionalReport(
    resort,
    request,
    now,
  );
  const count = (key) => {
    const n = measurement(report[key]);
    return Number.isInteger(n) ? n : null;
  };
  const levels = ["green", "intermediate", "black", "expert"];
  const total = (values) =>
    values.includes(null) ? null : values.reduce((a, v) => a + v, 0);
  const available = levels.map((level) =>
    count("available_" + level + "_trails"),
  );
  const open = levels.map((level, i) => {
    const n = count("open_" + level + "_trails");
    if (n === null && available[i] === 0) return 0;
    return available[i] !== null && n > available[i] ? null : n;
  });
  const openLifts = count("open_lifts"),
    totalLifts = count("available_lifts");
  return {
    ...info,
    openLifts: totalLifts !== null && openLifts > totalLifts ? null : openLifts,
    totalLifts,
    openTrails: total(open),
    totalTrails: total(available),
    status:
      resortInfo.enable_status_override ||
      typeof resortInfo.is_open !== "boolean"
        ? null
        : resortInfo.is_open
          ? "open"
          : "closed",
  };
}

async function snow(resort, request, now) {
  const date = formatInTimeZone(now, resort.timezone, "yyyy-MM-dd");
  const sourceUrl =
    "https://www.aspensnowmass.com/AspenSnowmass/SnowReport/Feed?mountain=" +
    encodeURIComponent(resort.apiConfig.mountainId);
  try {
    const d = await request(sourceUrl);
    const stamp = reportTime(d.lastUpdated, resort, now);
    const measurements = {
      day: measurement(d.snow24Hours?.inches),
      twoDays: measurement(d.snow48Hours?.inches),
      week: measurement(d.snow7Days?.inches),
      base: measurement(d.snowBase?.inches),
      conditions: d.status,
    };
    if (
      [measurements.day, measurements.twoDays, measurements.week].every(
        (n) => n === null,
      )
    )
      throw Error("Missing Aspen snowfall measurements");
    const record = snowRecord(resort, date, now, stamp, measurements);
    // Keep the measured metric values when the resort provides both units.
    for (const [key, pair] of [
      ["24hour_cm", d.snow24Hours],
      ["48hour_cm", d.snow48Hours],
      ["7day_cm", d.snow7Days],
    ])
      record.snowfall[key] =
        measurement(pair?.centimeters) ?? record.snowfall[key];
    record.baseDepth.cm =
      measurement(d.snowBase?.centimeters) ?? record.baseDepth.cm;
    return { ...record, dataSource: "Aspen Snowmass", sourceUrl };
  } catch (primary) {
    const { report, info, resortInfo } = await regionalReport(
      resort,
      request,
      now,
    );
    if (resortInfo.is_open !== true)
      throw Error("No open Colorado Ski Country USA snow report");
    const measurements = {
      day: measurement(report.snow_total_24_hour),
      twoDays: measurement(report.snow_total_48_hour),
      overnight: measurement(report.overnight_snowfall),
    };
    const middle = measurement(report.mid_mountain_snow_depth);
    if (
      [measurements.day, measurements.twoDays, measurements.overnight].every(
        (n) => n === null,
      )
    )
      throw Error("Missing Colorado Ski Country USA snowfall measurements");
    return {
      ...snowRecord(resort, date, now, info.sourceLastUpdated, measurements),
      ...info,
      depthsCm: {
        base: null,
        middle: middle === null ? null : Math.round(middle * 25.4) / 10,
        summit: null,
      },
      primarySourceError: primary.message,
    };
  }
}

module.exports = { snow, summary };
