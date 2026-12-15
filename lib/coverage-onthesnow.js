// Resort-supplied reports on OnTheSnow's public Epic and Ikon Pass pages.
// Match both the provider's resort ID and the complete regional slug. Never use
// the combined Aspen Snowmass record for any of its individual mountains.
const { ageCheck, formatInTimeZone } = require("./coverage-time");
const { snowRecord } = require("./coverage-custom");

const epic = {
  aftonalps: [2, "minnesota/afton-alps"],
  alpinevalley: [7, "ohio/alpine-valley"],
  attitash: [27, "new-hampshire/attitash"],
  bigboulder: [44, "pennsylvania/big-boulder"],
  bostonmills: [69, "ohio/boston-mills"],
  brandywine: [75, "ohio/brandywine"],
  crotched: [1491, "new-hampshire/crotched-mountain"],
  hiddenvalley: [173, "pennsylvania/hidden-valley-resort"],
  hunter: [184, "new-york/hunter-mountain"],
  jackfrost: [190, "pennsylvania/jack-frost"],
  liberty: [376, "pennsylvania/liberty"],
  madrivermountain: [223, "ohio/mad-river-mountain"],
  mountsnow: [255, "vermont/mount-snow"],
  mountsunapee: [287, "new-hampshire/mount-sunapee"],
  mtbrighton: [268, "michigan/mount-brighton"],
  okemo: [304, "vermont/okemo-mountain-resort"],
  paolipeaks: [313, "indiana/paoli-peaks"],
  roundtop: [381, "pennsylvania/roundtop-mountain-resort"],
  sevensprings: [354, "pennsylvania/seven-springs"],
  snowcreek: [1470, "missouri/snow-creek"],
  whitetail: [498, "pennsylvania/whitetail-resort"],
  wildcat: [501, "new-hampshire/wildcat-mountain"],
  wilmot: [506, "wisconsin/wilmot-mountain"],
};
const ikon = {
  blue: [61, "ontario/blue-mountain"],
  copper: [113, "colorado/copper-mountain-resort"],
  junemountain: [194, "california/june-mountain"],
  killington: [198, "vermont/killington-resort"],
  revelstoke: [2804, "british-columbia/revelstoke-mountain"],
  snowbird: [404, "utah/snowbird"],
  taos: [454, "new-mexico/taos-ski-valley"],
};

// The server-rendered report is split across Next.js chunks. Read JSON only,
// joining chunks before resolving references to each resort's own data.
function parseReports(html) {
  const chunks = [];
  for (const match of html.matchAll(/self\.__next_f\.push\((.*?)\)<\/script>/gs)) {
    try {
      const [kind, content] = JSON.parse(match[1]);
      if (kind === 1 && typeof content === "string") chunks.push(content);
    } catch {
      // Ignore non-JSON script content.
    }
  }
  const fields = new Map();
  for (const line of chunks.join("").split("\n")) {
    const match = /^([0-9a-f]+):(\{.*\})$/.exec(line);
    if (!match) continue;
    try {
      fields.set("$" + match[1], JSON.parse(match[2]));
    } catch {
      // Unreadable entries and their references cannot supply observations.
    }
  }
  const reports = new Map();
  for (const item of fields.values()) {
    if (!item.uuid || !item.updatedAt || !item.status) continue;
    const key = [item.uuid, item.region, item.slug].join("/");
    reports.set(key, {
      updatedAt: item.updatedAt,
      status: fields.get(item.status),
      snow: fields.get(item.snow),
      lifts: fields.get(item.lifts),
      runs: fields.get(item.runs),
    });
  }
  return reports;
}

// A collection shares a request function. Parse each pass once, including
// concurrent snow and summary lookups, without reusing prior refreshes.
const batches = new WeakMap();
async function reportFor(resort, request, now) {
  const pass = Object.hasOwn(epic, resort.key) ? "epic" : "ikon";
  const mapping = pass === "epic" ? epic : ikon;
  if (!Object.hasOwn(mapping, resort.key)) return null;
  const [id, path] = mapping[resort.key];
  let batch = batches.get(request);
  if (!batch || batch.time !== +now) {
    batch = { time: +now };
    batches.set(request, batch);
  }
  const sourceUrl = `https://www.onthesnow.com/${pass}-pass/skireport`;
  try {
    batch[pass] ??= Promise.resolve(request(sourceUrl, { json: false })).then(parseReports);
    const report = (await batch[pass]).get(`${id}/${path}`);
    if (!report) return null;
    ageCheck(report.updatedAt, now);
    // https://partner.docs.onthesnow.com/api-reference/ski-resort-snowreport-api
    const status = [null, "open", "closed", "temporarily-closed", "weekends-only"][
      report.status?.openFlag
    ];
    if (!status || !Number.isInteger(report.status.openFlag)) return null;
    const source = {
      dataSource: "OnTheSnow",
      sourceUrl,
      sourceLastUpdated: new Date(report.updatedAt).toISOString(),
    };
    return { report, source, status };
  } catch {
    // A missing or stale fallback must preserve the primary source failure.
    return null;
  }
}

const measurement = (n) => Number.isFinite(n) && n >= 0 ? n : null;
async function fallbackSnow(resort, request, now) {
  const result = await reportFor(resort, request, now);
  if (!result || result.status === "closed") return null;
  const snow = result.report.snow;
  if (!snow) return null;
  const depthsCm = {
    base: measurement(snow.base),
    middle: measurement(snow.middle),
    summit: measurement(snow.summit),
  };
  const day = measurement(snow.last24);
  const twoDays = measurement(snow.last48);
  // Some listings carry default zeros even when no conditions were reported.
  if (![...Object.values(depthsCm), day, twoDays].some((n) => n > 0)) return null;
  return {
    ...snowRecord(
      resort,
      formatInTimeZone(now, resort.timezone, "yyyy-MM-dd"),
      now,
      result.source.sourceLastUpdated,
      { day, twoDays, base: depthsCm.base },
      "cm",
    ),
    depthsCm,
    ...result.source,
  };
}

function counts(row) {
  const total = Number.isInteger(row?.total) && row.total > 0 ? row.total : null;
  const open = Number.isInteger(row?.open) && row.open >= 0 &&
    (total === null || row.open <= total) ? row.open : null;
  return { open, total };
}
async function fallbackSummary(resort, request, now) {
  const result = await reportFor(resort, request, now);
  if (!result) return null;
  const { report, source, status } = result;
  const lifts = counts(report.lifts);
  const trails = counts(report.runs);
  const day = report.status.openingDate;
  const openingDate = /^\d{4}-\d{2}-\d{2}$/.test(day) &&
    Number.isFinite(Date.parse(day)) && new Date(day).toISOString().startsWith(day)
    ? day : null;
  return {
    ...source,
    status,
    openingDate,
    openLifts: lifts.open,
    totalLifts: lifts.total,
    openTrails: trails.open,
    totalTrails: trails.total,
  };
}

module.exports = { fallbackSnow, fallbackSummary };
