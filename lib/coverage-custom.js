const cheerio = require("cheerio");
const { fromZonedTime, formatInTimeZone } = require("./coverage-time");
const { extractJSONAssignment } = require("./embedded-json");
const {
  normalizeReportPalResort,
  normalizeReportPalSnowReport,
} = require("./data-normalization");
const slug = (s) =>
  String(s)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-");
const number = (v) =>
  v !== undefined &&
  v !== null &&
  String(v).trim() !== "" &&
  Number.isFinite(parseFloat(v))
    ? parseFloat(v)
    : null;
function localTime(text, zone) {
  if (!text) return null;
  const clean = text
    .replace(/(\d)(st|nd|rd|th)\b/g, "$1")
    .replace(/\bat\b/, " ")
    .replace(/(\d)(am|pm)/i, "$1 $2")
    .trim();
  const d = new Date(clean + " UTC");
  if (!Number.isFinite(+d)) throw Error("Invalid local source time");
  return fromZonedTime(d.toISOString().slice(0, 19), zone).toISOString();
}
function snowRecord(resort, date, now, updated, values, unit = "inches") {
  const pair = (v) => {
    v = number(v);
    return unit === "cm"
      ? { cm: v, inches: v === null ? null : Math.round((v / 2.54) * 10) / 10 }
      : { inches: v, cm: v === null ? null : Math.round(v * 2.54 * 10) / 10 };
  };
  const snowfall = {};
  for (const [field, key] of [
    ["overnight", "overnight"],
    ["24hour", "day"],
    ["48hour", "twoDays"],
    ["7day", "week"],
    ["season_total", "season"],
  ])
    for (const [u, v] of Object.entries(pair(values[key])))
      snowfall[field + "_" + u] = v;
  return {
    resort: resort.key,
    resortName: resort.name,
    provider: resort.provider,
    date,
    timestamp: now.toISOString(),
    lastUpdated: updated,
    sourceLastUpdated: updated,
    conditions: values.conditions || null,
    snowfall,
    baseDepth: pair(values.base),
    forecast: { locations: [] },
  };
}
function terrain(resort, areas, lifts) {
  return {
    ResortId: resort.key,
    GroomingAreas: areas,
    Lifts: lifts,
    IsSuccessful: true,
    provider: resort.provider,
  };
}
function alta(html, resort, now) {
  const d = extractJSONAssignment(html, "window.Alta");
  if (!d?.liftStatus?.lifts?.length)
    throw Error("Missing Alta lift/terrain report");
  const lifts = d.liftStatus.lifts.map((l) => ({
    Id: l.id,
    Name: l.name,
    Status: l.open ? "Open" : "Closed",
    OpenTime: l.opening_at,
    CloseTime: l.closing_at,
    Type: "Chair",
    WaitTimeInMinutes: null,
  }));
  const areas = d.liftStatus.lifts.map((l) => ({
    Name: l.name,
    Lifts: lifts.filter((x) => x.Id === l.id),
    Trails: (l.runs || []).map((t) => ({
      Id: t.id,
      Name: t.name,
      IsOpen: t.open,
      IsGroomed: t.groomed,
      Difficulty:
        {
          green: "Green",
          blue: "Blue",
          black: "Black",
          "double-black": "DoubleBlack",
        }[t.difficulty] || t.difficulty,
    })),
  }));
  const c = d.conditions;
  const updated = localTime(c?.dated_at, resort.timezone);
  return {
    terrain: terrain(resort, areas, lifts),
    sourceUpdated: null,
    snow: snowRecord(
      resort,
      formatInTimeZone(now, resort.timezone, "yyyy-MM-dd"),
      now,
      updated,
      {
        day: c?.last24,
        base: c?.base_depth,
        season: c?.year_to_date,
        conditions: c?.sky_cover,
      },
    ),
    snowUpdated: updated,
  };
}
function telluride(html, resort, now) {
  const $ = cheerio.load(html);
  const text = $("body").text().replace(/\s+/g, " ");
  const match = text.match(
    /Last Updated:\s*([A-Za-z]+ \d+, \d{4} at \d+:\d+\s*[ap]m)/i,
  );
  const updated = match ? localTime(match[1], resort.timezone) : null;
  const lifts = $(
    "#tsr-report-app-lift-table tbody tr, #tsr-report-app-lift-table > tr",
  )
    .toArray()
    .flatMap((e) => {
      const cells = $(e).find("td");
      if (cells.length < 4) return [];
      return [
        {
          Id: slug(cells.eq(1).text().trim()),
          Name: cells.eq(1).text().trim(),
          Mountain: cells.eq(2).text().trim(),
          Status: cells.eq(0).find(".tsr-report-app-icon-open").length
            ? "Open"
            : cells.eq(0).find(".tsr-report-app-icon-closed").length
              ? "Closed"
              : "On Hold",
          WaitTimeInMinutes: null,
        },
      ];
    });
  const trails = $(".tsr-report-app-trail-list-trail")
    .toArray()
    .map((e) => ({
      Id: slug($(e).children("span").eq(1).text()),
      Name: $(e).children("span").eq(1).text().trim(),
      IsOpen:
        $(e).attr("data-closed") === "0" && $(e).attr("data-hold") === "0",
      IsGroomed: $(e).attr("data-groomed") === "1",
      Difficulty:
        {
          novice: "Green",
          intermediate: "Blue",
          advanced: "Black",
          expert: "DoubleBlack",
        }[$(e).attr("data-level")] || $(e).attr("data-level"),
    }));
  if (!trails.length || !lifts.length) throw Error("Missing Telluride report");
  const values = {};
  $(".tsr-report-app-snow-totals-total p,.tsr-report-snow-depth p").each(
    (i, e) => {
      values[$(e).children("span").first().text().trim()] = number(
        $(e).find("strong").text(),
      );
    },
  );
  return {
    terrain: terrain(
      resort,
      [{ Name: "All Terrain", Trails: trails, Lifts: lifts }],
      lifts,
    ),
    sourceUpdated: updated,
    snow: snowRecord(
      resort,
      formatInTimeZone(now, resort.timezone, "yyyy-MM-dd"),
      now,
      updated,
      {
        overnight: values["Snow overnight"],
        day: values["Last 24 hours"],
        twoDays: values["Last 48 hours"],
        week: values["Last 7 days"],
        base: values["Snow depth"],
        season: values["Season total"],
      },
    ),
    snowUpdated: updated,
  };
}
function louise(xml, resort, now) {
  const $ = cheerio.load(xml, { xml: true });
  const updated = $("report").attr("updated");
  if (!updated) throw Error("Missing Lake Louise source timestamp");
  const difficulty = {
    novice: "Green",
    beginner: "Green",
    intermediate: "Blue",
    advanced: "Black",
    expert: "DoubleBlack",
  };
  const lift = (e) => ({
    Id: $(e).attr("id"),
    Name: $(e).attr("name"),
    Status: $(e).attr("status"),
    Type: $(e).attr("type"),
    WaitTimeInMinutes: null,
  });
  const lifts = $("lift").toArray().map(lift);
  const areas = $("area")
    .toArray()
    .map((e) => ({
      Name: $(e).attr("name"),
      Lifts: $(e).find("lift").toArray().map(lift),
      Trails: $(e)
        .find("trail")
        .toArray()
        .map((t) => ({
          Id: $(t).attr("id"),
          Name: $(t).attr("name"),
          IsOpen: $(t).attr("status") === "Open",
          IsGroomed: $(t).attr("groomed") === "yes",
          Difficulty:
            difficulty[$(t).attr("difficulty")] || $(t).attr("difficulty"),
        })),
    }));
  const loc = $('location[name="Upper Mountain"]');
  if (!loc.length)
    throw Error("Missing Lake Louise upper mountain snow report");
  return {
    terrain: terrain(resort, areas, lifts),
    sourceUpdated: updated,
    snow: snowRecord(
      resort,
      formatInTimeZone(now, resort.timezone, "yyyy-MM-dd"),
      now,
      updated,
      {
        overnight: loc.attr("snowOverNight"),
        day: loc.attr("snow24Hours"),
        twoDays: loc.attr("snow48Hours"),
        week: loc.attr("snow7Days"),
        season: loc.attr("snowYearToDate"),
        base: loc.attr("base"),
      },
      "cm",
    ),
    snowUpdated: updated,
  };
}
function banff(html, resort) {
  const $ = cheerio.load(html),
    lifts = [],
    trails = [];
  $("tr")
    .filter((i, e) => !$(e).find("tr").length)
    .each((i, e) => {
      const row = $(e),
        status = row
          .find('img[src*="status_icon_set_6"]')
          .first()
          .attr("src")
          ?.match(/\/(\d+)\.png/)?.[1];
      if (!status) return;
      const name = row.find(".td_icon_text_v3").first().text().trim();
      if (!name) return;
      const state =
        { 169: "Open", 94: "Closed", 205: "Open", 98: "Scheduled" }[status] ||
        "Unknown";
      if (row.find('img[src*="lift_type_set_7"]').length)
        lifts.push({
          Id: slug(name),
          Name: name,
          Status: state,
          WaitTimeInMinutes: null,
        });
      else if (row.find('img[src*="slope_diff_set_6"]').length)
        trails.push({
          Id: slug(name),
          Name: name,
          IsOpen: state === "Open",
          IsGroomed: status === "205",
          Difficulty: null,
        });
    });
  return {
    terrain: terrain(
      resort,
      [{ Name: "All Terrain", Trails: trails, Lifts: lifts }],
      lifts,
    ),
    sourceUpdated: null,
  };
}
function norquay(html, resort, now) {
  const $ = cheerio.load(html),
    trails = [],
    lifts = [];
  $(".conditions-run-name").each((i, e) => {
    const row = $(e).parent().parent();
    const name = $(e).text().trim();
    const status = row.find(".run-status").attr("class") || "";
    trails.push({
      Id: row.find("[data-run-id]").attr("data-run-id") || slug(name),
      Name: name,
      IsOpen: /\bstatus-open\b/.test(status),
      IsGroomed: row.find(".groomed-groomed").length > 0,
      Difficulty:
        row
          .find(".run-difficulty")
          .attr("class")
          ?.replace("run-difficulty", "")
          .trim() || null,
    });
  });
  $(".jet-toggle__label-text").each((i, e) => {
    const copy = $(e).clone(),
      status = copy.find(".lift-status");
    if (!status.length) return;
    const state = status.hasClass("is-open")
      ? "Open"
      : status.hasClass("is-closed")
        ? "Closed"
        : "Unknown";
    status.remove();
    const name = copy.text().trim();
    lifts.push({
      Id: slug(name),
      Name: name,
      Status: state,
      WaitTimeInMinutes: null,
    });
  });
  $("script,style,header,footer,nav").remove();
  const text = $("body").text().replace(/\s+/g, " ");
  const match = text.match(/Conditions update for \w+, ([A-Za-z]+ \d+)\./);
  const updated = match
    ? localTime(
        match[1] +
          ", " +
          formatInTimeZone(now, resort.timezone, "yyyy") +
          " 00:00",
        resort.timezone,
      )
    : null;
  const snow = text.match(
    /New Snow (\d+(?:\.\d+)?)cm Overnight (\d+(?:\.\d+)?)cm Last 24 Hours (\d+(?:\.\d+)?)cm Last 7 Days Snow Base - Lower Mountain (\d+(?:\.\d+)?)cm Lower Mountain (\d+(?:\.\d+)?)cm Year to Date Snowfall Snow Base - Upper Mountain (\d+(?:\.\d+)?)cm Upper Mountain (\d+(?:\.\d+)?)cm Year to Date Snowfall/,
  );
  return {
    terrain: terrain(
      resort,
      [{ Name: "All Terrain", Trails: trails, Lifts: lifts }],
      lifts,
    ),
    sourceUpdated: null,
    snow: snow
      ? snowRecord(
          resort,
          formatInTimeZone(now, resort.timezone, "yyyy-MM-dd"),
          now,
          updated,
          {
            overnight: snow[1],
            day: snow[2],
            week: snow[3],
            base: snow[6],
            season: snow[7],
          },
          "cm",
        )
      : null,
    snowUpdated: updated,
    snowTimePrecision: "day",
  };
}
function killington(html, resort) {
  const $ = cheerio.load(html),
    seen = new Set();
  const lifts = $(".lift-card")
    .toArray()
    .flatMap((e) => {
      const name = $(e).find(".lift-name").text().trim();
      if (!name || seen.has(name)) return [];
      seen.add(name);
      const status = $(e).attr("data-lift-status");
      return [
        {
          Id: slug(name),
          Name: name,
          Status:
            {
              open: "Open",
              closed: "Closed",
              expected: "Scheduled",
              hold: "On Hold",
            }[status] || "Unknown",
          Type: $(e).attr("data-lift-type"),
          WaitTimeInMinutes: null,
        },
      ];
    });
  const trails = $('.trail-card[data-type="alpine_trail"]')
    .toArray()
    .map((e) => ({
      Id: slug($(e).find(".trail-name").text()),
      Name: $(e).find(".trail-name").text().trim(),
      IsOpen: $(e).attr("data-trail-status") === "open",
      IsGroomed: ($(e).attr("data-filter-values") || "")
        .split("|")
        .includes("trail-feature::groomed"),
      Difficulty: $(e).attr("data-difficulty"),
    }));
  return {
    terrain: terrain(
      resort,
      [{ Name: "All Terrain", Trails: trails, Lifts: lifts }],
      lifts,
    ),
    sourceUpdated: null,
  };
}
function banffSnow(html, resort, now) {
  const $ = cheerio.load(html);
  $("script,style,header,footer,nav").remove();
  const text = $("body").text().replace(/\s+/g, " ");
  const time = text.match(
    /Updated: (\w+, [A-Za-z]+ \d+(?:st|nd|rd|th)?, \d{4} \d+:\d+ [AP]M)/,
  );
  const section = text
    .split("Mid Mountain Snow Report")[1]
    ?.split("Extended Forecast")[0];
  if (!section || !time) throw Error("Missing Sunshine snow report");
  const val = (label) =>
    section.match(new RegExp(label + " ([0-9.]+) cm"))?.[1];
  const updated = localTime(time[1], resort.timezone);
  return snowRecord(
    resort,
    formatInTimeZone(now, resort.timezone, "yyyy-MM-dd"),
    now,
    updated,
    {
      day: val("24 Hours"),
      week: val("7 Days"),
      base: val("Settled Base"),
      season: val("Cumulative"),
    },
    "cm",
  );
}

function taos(html, resort) {
  const texts = [];
  for (const match of html.matchAll(
    /self\.__next_f\.push\((.*?)\)<\/script>/gs,
  )) {
    try {
      const a = JSON.parse(match[1]);
      if (typeof a[1] === "string") texts.push(a[1]);
    } catch {}
  }
  let areas;
  function visit(x) {
    if (!x || typeof x !== "object") return;
    if (Array.isArray(x.areas) && x.areas.some((a) => Array.isArray(a.slopes)))
      areas = x.areas;
    for (const v of Object.values(x)) visit(v);
  }
  for (const text of texts)
    for (const line of text.split("\n")) {
      const value = line.slice(line.indexOf(":") + 1);
      try {
        visit(JSON.parse(value));
      } catch {}
    }
  if (!areas) throw Error("Missing Taos terrain data");
  const normalized = areas.map((a) => ({
    Name: a.name,
    Trails: a.slopes.map((t) => ({
      Id: t.slug,
      Name: t.name,
      IsOpen: t.open,
      IsGroomed: String(t.conditions).startsWith("grooming-"),
      Difficulty:
        {
          easy: "Green",
          intermediate: "Blue",
          expert: "Black",
          "extreme-terrain": "DoubleBlack",
        }[t.difficulty] || t.difficulty,
    })),
    Lifts: a.lifts.map((l) => ({
      Id: l.slug,
      Name: l.name,
      Mountain: a.name,
      Status:
        { open: "Open", closed: "Closed", hold: "On Hold" }[l.status] ||
        l.status,
      WaitTimeInMinutes: null,
    })),
  }));
  return {
    terrain: terrain(
      resort,
      normalized,
      normalized.flatMap((a) => a.Lifts),
    ),
    sourceUpdated: null,
  };
}

const urls = {
  taos: "https://www.skitaos.com/weather",
  killington: "https://killington.com/lifts-and-trails-status",
  alta: "https://www.alta.com/lift-terrain-status",
  telluride: "https://tellurideskiresort.com/snow-report/",
  lakelouise: "https://ski-louise-status-page.vercel.app/api/ski-data",
  banff:
    "https://sdds4.intermaps.com/sunshine_village/sunshine_village.aspx?lang=en&region_id=2486",
  norquay: "https://banffnorquay.com/conditions/",
};
const parsers = {
  taos,
  killington,
  alta,
  telluride,
  lakelouise: louise,
  banff,
  norquay,
};
async function fetchCustom(resort, request, now) {
  return parsers[resort.key](
    await request(urls[resort.key], { json: false }),
    resort,
    now,
  );
}
module.exports = {
  urls,
  fetchCustom,
  taos,
  killington,
  banffSnow,
  alta,
  telluride,
  louise,
  banff,
  norquay,
  localTime,
  snowRecord,
};
