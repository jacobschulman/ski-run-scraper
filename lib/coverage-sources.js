// Each capability is collected independently. Failed or stale sources never become zero reports.
const config = require("../config.json");
const normal = require("./data-normalization");
const { fetchSource } = require("./source-http");
const { extractJSONAssignment } = require("./embedded-json");
const { extractVailTerrain } = require("./vail-terrain-normalization");
const { normalizeVailSnowReport } = require("./vail-snow-normalization");
const { validateSnowReport } = require("./snow-freshness");
const custom = require("./coverage-custom");
const australia = require("./coverage-australia");
const { formatInTimeZone, ageCheck } = require("./coverage-time");
const snowReports = require("./coverage-snow-reports");
const { fallbackSnow } = require("./coverage-onthesnow");
const { operations } = require("./coverage-operations");
const revelstoke = require("./coverage-revelstoke");
const aspen = require("./coverage-aspen");
const vailIds = {
  vail: 15,
  beavercreek: 3,
  breckenridge: 4,
  keystone: 8,
  parkcity: 14,
  crestedbutte: 5,
  heavenly: 7,
  northstar: 12,
  kirkwood: 9,
  stevenspass: 17,
  stowe: 18,
  okemo: 13,
  mountsnow: 21,
  hunter: 20,
  attitash: 22,
  wildcat: 23,
  mountsunapee: 11,
  crotched: 24,
  liberty: 25,
  roundtop: 26,
  whitetail: 27,
  jackfrost: 28,
  bigboulder: 28,
  hiddenvalley: 40,
  laurelmountain: 41,
  sevensprings: 39,
  wilmot: 35,
  aftonalps: 2,
  mtbrighton: 36,
  alpinevalley: 29,
  bostonmills: 30,
  brandywine: 30,
  madrivermountain: 31,
  snowcreek: 33,
  paolipeaks: 34,
  whistlerblackcomb: 19,
};
function terrainRecord(data, sourceUpdated, now) {
  if (
    !data ||
    data.IsSuccessful === false ||
    !Array.isArray(data.GroomingAreas) ||
    !Array.isArray(data.Lifts)
  )
    throw Error("Invalid terrain schema");
  if (sourceUpdated) ageCheck(sourceUpdated, now);
  // Some official APIs have no report timestamp. Label collection time explicitly.
  return {
    ...data,
    Date: sourceUpdated || now.toISOString(),
    scrapedAt: now.toISOString(),
    sourceLastUpdated: sourceUpdated || null,
    freshnessBasis: sourceUpdated ? "source" : "collection-only",
  };
}
function filterVail(data, resort) {
  if (vailIds[resort.key] && data.ResortId !== vailIds[resort.key])
    throw Error("Wrong terrain resort");
  if (!resort.groomingAreaFilter) return data;
  const GroomingAreas = data.GroomingAreas.filter(
    (a) => a.Name === resort.groomingAreaFilter,
  );
  if (!GroomingAreas.length) throw Error("Configured resort area missing");
  return {
    ...data,
    GroomingAreas,
    Lifts: GroomingAreas.flatMap((a) => a.Lifts || []),
  };
}
function cachedRequest(request = fetchSource) {
  const cache = new Map();
  return (url, options) => {
    const key = JSON.stringify([url, options]);
    if (!cache.has(key)) cache.set(key, request(url, options));
    return cache.get(key);
  };
}
async function collectResort(resort, request, now = new Date()) {
  const date = formatInTimeZone(now, resort.timezone, "yyyy-MM-dd");
  const result = {
    key: resort.key,
    date,
    terrain: null,
    snow: null,
    lifts: null,
    outcomes: {},
  };
  const provider =
    resort.provider === "vail" ? "vail" : resort.apiProvider || "inspector";
  const a = resort.apiConfig || {};
  const attempt = async (kind, fn) => {
    try {
      result[kind] = await fn();
      result.outcomes[kind] = {
        status: "accepted",
        sourceUpdated:
          result[kind]?.sourceLastUpdated ?? result[kind]?.lastUpdated ?? null,
        freshnessBasis: result[kind]?.freshnessBasis || "source",
      };
    } catch (e) {
      result.outcomes[kind] = { status: "unavailable", reason: e.message };
    }
  };
  let raw, customPromise, vailReport;
  const getCustom = () =>
    (customPromise ??= custom.fetchCustom(resort, request, now));
  const getRaw = () =>
    (raw ??= (async () => {
      if (provider === "inspector") {
        const d = await request(
          config.inspector.apiUrl +
            "?bearer_token=" +
            encodeURIComponent(config.inspector.bearerToken),
        );
        const r = d.Resorts?.find(
          (x) => x.Name === (resort.inspectorName || resort.name),
        );
        if (!r) throw Error("Resort absent from Inspector");
        return r;
      }
      if (provider === "reportpal")
        return request(
          `${a.baseUrl}/api/reportpal?resortName=${a.resortCode}&useReportPal=true`,
        );
      if (provider === "dor") return request(a.baseUrl + a.endpoint);
      if (provider === "zaneray") return request(a.apiUrl);
      throw Error("Provider needs a qualified adapter");
    })());
  await attempt("terrain", async () => {
    let data, sourceUpdated;
    if (australia.keys.has(resort.key)) {
      const d = await australia.terrain(resort, request, now);
      data = d.terrain;
      sourceUpdated = d.sourceUpdated;
    } else if (resort.key === "revelstoke") {
      const d = await revelstoke.terrain(resort, request);
      data = d.terrain;
      sourceUpdated = d.sourceUpdated;
    } else if (custom.urls[resort.key]) {
      const d = await getCustom();
      data = d.terrain;
      sourceUpdated = d.sourceUpdated;
    } else if (provider === "vail") {
      const html = await request(resort.terrainUrl, { json: false });
      // Allow lift status to recover even where the source omits all trails.
      const feed = extractJSONAssignment(html, "FR.TerrainStatusFeed", {
        last: true,
      });
      if (!feed || feed.IsSuccessful !== true)
        throw Error("Missing or unsuccessful terrain report");
      data = filterVail(
        feed.GroomingAreas?.some((a) => a.Trails?.length)
          ? extractVailTerrain(html)
          : feed,
        resort,
      );
      sourceUpdated = feed.Date;
      if (vailIds[resort.key] && sourceUpdated) vailReport = { html, updated: sourceUpdated };
    } else if (provider === "aspensnowmass") {
      const base = "https://www.aspensnowmass.com/AspenSnowmass/";
      const [liftStatus, groomingReport] = await Promise.all([
        request(
          base +
            `LiftStatus/Feed?mountain=${a.mountainId}&areas=&isSummer=False`,
        ),
        request(base + `GroomingReport/Feed?mountain=${a.mountainId}`),
      ]);
      data = normal.normalizeAspenResort(
        { liftStatus, groomingReport },
        resort.key,
      );
    } else {
      const d = await getRaw();
      if (provider === "inspector") {
        data = normal.normalizeInspectorResort(d);
        sourceUpdated = d.LastUpdate;
      }
      if (provider === "reportpal") {
        data = normal.normalizeReportPalResort(d, resort.key);
        sourceUpdated = d.updated;
      }
      if (provider === "zaneray") {
        data = normal.normalizeZanerayResort(d, resort.key);
        sourceUpdated = d.lastModified;
      }
      if (provider === "dor") {
        data = normal.normalizeDORResort(
          {
            ...d,
            trail: (d.trail || []).filter(
              (t) => t.season !== "summer" && t.include !== false,
            ),
            lift: (d.lift || []).filter((l) => l.season !== "summer"),
          },
          resort.key,
        );
      }
    }
    return terrainRecord(data, sourceUpdated, now);
  });
  // A failed primary must not suppress independently dated alternatives.
  if (!result.terrain) vailReport = null;
  if (result.terrain) {
    if (result.terrain.Lifts.length) {
      result.lifts = result.terrain;
      result.outcomes.lifts = {
        status: "accepted",
        sourceUpdated: result.terrain.sourceLastUpdated,
        freshnessBasis: result.terrain.freshnessBasis,
      };
    } else
      result.outcomes.lifts = {
        status: "unavailable",
        reason: "Empty lift report",
      };
    if (!result.terrain.GroomingAreas.some((a) => a.Trails?.length)) {
      result.terrain = null;
      result.outcomes.terrain = {
        status: "unavailable",
        reason: "Empty trail report; not evidence of closure",
      };
    }
  } else
    result.outcomes.lifts = {
      status: "unavailable",
      reason: result.outcomes.terrain.reason,
    };
  await attempt("snow", async () => {
    if (snowReports.supports(resort.key)) return snowReports.fetchSnow(resort, request, now);
    if (resort.key === "revelstoke") {
      const snow = await revelstoke.snow(resort, request, now);
      ageCheck(snow.sourceLastUpdated, now);
      return snow;
    }
    if (provider === "aspensnowmass") return aspen.snow(resort, request, now);
    if (australia.keys.has(resort.key)) {
      const snow = await australia.snow(resort, request, now);
      ageCheck(snow.sourceLastUpdated, now);
      return snow;
    }
    let source,
      normalized,
      snowProvider = provider;
    if (resort.key === "banff") {
      const snow = custom.banffSnow(
        await request(
          "https://www.skibanff.com/the-mountain/mountain-report/current-conditions",
          { json: false },
        ),
        resort,
        now,
      );
      ageCheck(snow.sourceLastUpdated, now);
      return snow;
    }
    if (custom.urls[resort.key] && resort.key !== "killington") {
      const d = await getCustom();
      if (!d.snow || !d.snowUpdated)
        throw Error("Missing qualified snow report timestamp");
      ageCheck(d.snowUpdated, now);
      if (
        !Object.values(d.snow.snowfall).some(
          (x) => x !== null && Number.isFinite(x),
        )
      )
        throw Error("Missing snow measurements");
      return {
        ...d.snow,
        ...(d.snowTimePrecision
          ? { sourceTimePrecision: d.snowTimePrecision }
          : {}),
      };
    }
    if (provider === "vail") {
      const html = await request(resort.snowReportUrl, { json: false });
      source = {
        snowReport: extractJSONAssignment(html, "FR.snowReportData"),
        forecasts: extractJSONAssignment(html, "FR.forecasts"),
      };
      normalized = normalizeVailSnowReport(
        resort.key,
        resort,
        source,
        date,
        now,
      );
    } else if (resort.snowApiProvider === "snocountry") {
      const d = await request(
        `https://feeds.snocountry.net/getSnowReport.php?apiKey=${encodeURIComponent(process.env.SNOCOUNTRY_API_KEY || "SnoCountry.example")}&ids=${resort.snowApiConfig.resortId}`,
      );
      source = d.items?.find(
        (x) => String(x.id) === String(resort.snowApiConfig.resortId),
      );
      snowProvider = "snocountry";
      normalized = normal.normalizeSnoCountrySnowReport(
        source,
        resort.key,
        resort.name,
        date,
      );
    } else {
      source = await getRaw();
      const methods = {
        inspector: "normalizeInspectorSnowReport",
        reportpal: "normalizeReportPalSnowReport",
        zaneray: "normalizeZaneraySnowReport",
      };
      if (!methods[provider]) throw Error("No snow adapter");
      normalized = normal[methods[provider]](
        source,
        resort.key,
        resort.name,
        date,
      );
    }
    const gate = validateSnowReport(snowProvider, source, {
      timezone: resort.timezone,
      now,
    });
    if (!gate.accepted) throw Error(gate.reason);
    return {
      ...normalized,
      timestamp: now.toISOString(),
      provider: resort.provider,
      sourceLastUpdated: gate.sourceUpdatedAt,
    };
  });
  if (!result.snow) {
    const snow = await fallbackSnow(resort, request, now);
    if (snow) {
      result.snow = snow;
      result.outcomes.snow = {
        status: "accepted", sourceUpdated: snow.sourceLastUpdated,
        freshnessBasis: "source", primaryReason: result.outcomes.snow.reason,
      };
    }
  }
  if (result.snow?.dataSource) result.outcomes.snow.source = result.snow.dataSource;
  if (result.snow?.primarySourceError) result.outcomes.snow.primaryReason = result.snow.primarySourceError;
  if (result.terrain?.coverageScope) result.outcomes.terrain.scope = result.terrain.coverageScope;
  if (!result.terrain || !result.lifts || !result.snow || result.terrain.coverageScope) {
    try {
      const summary = await operations(resort, request, now, vailReport);
      if (summary) result.operatingSummary = summary;
    } catch (error) {
      // Supplemental evidence is independent of detailed observations.
      result.summaryError = error.message;
    }
  }
  return result;
}
async function collect({
  resorts = config.resorts,
  now = new Date(),
  request = fetchSource,
  concurrency = 3,
} = {}) {
  const queue = [...resorts],
    records = [],
    shared = cachedRequest(request);
  await Promise.all(
    Array.from({ length: concurrency }, async () => {
      while (queue.length) {
        const resort = queue.shift();
        records.push(await collectResort(resort, shared, now));
      }
    }),
  );
  return {
    collectedAt: now.toISOString(),
    records: records.sort((a, b) => a.key.localeCompare(b.key)),
  };
}
module.exports = {
  collect,
  collectResort,
  cachedRequest,
  terrainRecord,
  filterVail,
  ageCheck,
};
