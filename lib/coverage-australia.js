// Public Australian report pages replaced the former FR embedded feeds.
const cheerio = require("cheerio");
const { formatInTimeZone, fromZonedTime } = require("./coverage-time");
const keys = new Set(["perisher", "fallscreek", "hotham"]);
const urls = {
  perisher: {
    terrain:
      "https://www.perisher.com.au/reports-cams/reports/trail-status-grooming-report",
    lifts: "https://www.perisher.com.au/reports-cams/reports/lift-report",
    snow: "https://www.perisher.com.au/reports-cams/reports/snow-report",
  },
  fallscreek: {
    terrain:
      "https://www.skifalls.com.au/discover-falls-creek/conditions-maps/lifts-terrain",
    snow: "https://www.skifalls.com.au/discover-falls-creek/conditions-maps/snow-weather-report",
  },
  hotham: {
    terrain: "https://www.mthotham.com.au/mountain/conditions/lifts-terrain",
    snow: "https://www.mthotham.com.au/mountain/conditions/snow-reports",
  },
};
const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-");
const plain = ($) => $("body").text().replace(/\s+/g, " ");
function shortTime(text, resort, now) {
  if (!text) return null;
  const { localTime } = require("./coverage-custom");
  // These pages omit the year. Use the most recent occurrence of this date.
  const year = Number(formatInTimeZone(now, resort.timezone, "yyyy"));
  const parts = text.match(
    /(\d{1,2})\s+([A-Za-z]+),?\s+(\d{1,2}:\d{2}\s*[ap]m)/i,
  );
  if (!parts) return null;
  let d = localTime(
    `${parts[2]} ${parts[1]}, ${year} ${parts[3]}`,
    resort.timezone,
  );
  if (Date.parse(d) > +now + 86400000)
    d = localTime(
      `${parts[2]} ${parts[1]}, ${year - 1} ${parts[3]}`,
      resort.timezone,
    );
  return d;
}
function report(resort, trails, lifts, updated = null) {
  if (!trails.length && !lifts.length)
    throw Error("Missing Australian terrain/lift report");
  return {
    terrain: {
      ResortId: resort.key,
      IsSuccessful: true,
      Lifts: lifts,
      GroomingAreas: [{ Name: "All Terrain", Trails: trails, Lifts: lifts }],
    },
    sourceUpdated: updated,
  };
}
function parseTerrain(html, resort, now, liftHtml) {
  const $ = cheerio.load(html),
    trails = [],
    lifts = [];
  if (resort.key === "perisher") {
    $("td.p-trail-status__run").each((i, e) => {
      const row = $(e).closest("tr"),
        name = $(e).text().trim();
      const status = row.find(".p-trail-status__status");
      if (!status.find(".fa-check,.fa-times").length)
        throw Error("Unknown Perisher trail status");
      trails.push({
        Id: slug(name),
        Name: name,
        IsOpen: !!status.find(".fa-check").length,
        IsGroomed: !!row.find(
          ".p-trail-status__groomed .fa-check,.p-trail-status__groomed img[alt=Groomed]",
        ).length,
        Difficulty: row.find(".p-trail-status__difficulty img").attr("alt"),
      });
    });
    const l = cheerio.load(liftHtml || "");
    const planned = /expected to open\s+tomorrow/i.test(plain(l));
    l("img.lift_image").each((i, e) => {
      const cells = l(e).closest("tr").children("td"),
        name = cells.eq(1).text().trim(),
        status = l(e).attr("alt");
      lifts.push({
        Id: slug(name),
        Name: name,
        Status:
          status?.toLowerCase() === "open"
            ? planned
              ? "Scheduled"
              : "Open"
            : status,
        OpenTime: cells.eq(2).text().trim(),
        CloseTime: cells.eq(3).text().trim(),
        WaitTimeInMinutes: null,
      });
    });
    const stamp = plain($).match(
      /Last Updated:\s*(\d{2})\/(\d{2})\/(\d{4}) (\d{1,2}):(\d{2})([ap]m)/i,
    );
    if (!stamp) throw Error("Missing Perisher trail timestamp");
    const hour =
      (Number(stamp[4]) % 12) + (stamp[6].toLowerCase() === "pm" ? 12 : 0);
    const updated = fromZonedTime(
      `${stamp[3]}-${stamp[2]}-${stamp[1]}T${String(hour).padStart(2, "0")}:${stamp[5]}:00`,
      resort.timezone,
    ).toISOString();
    const age = (+now - Date.parse(updated)) / 3600000;
    if (age < -0.25 || age > 30)
      throw Error("Stale or future Perisher trail report");
    // Lift page has no source timestamp; do not borrow the separate trail timestamp.
    const d = report(resort, trails, lifts);
    d.terrain.reportTimes = { terrain: updated, lifts: null };
    return d;
  }
  if (resort.key === "fallscreek") {
    const updated = shortTime(
      plain($).match(/Last Update:\s*([^]*?[AP]M)/)?.[1],
      resort,
      now,
    );
    const planned = /Expected To Open Tomorrow/i.test(plain($));
    $("table").each((i, e) => {
      const headers = $(e)
        .find("th")
        .map((i, t) => $(t).text().trim())
        .get();
      const isLift = headers.includes("Lift"),
        isTrail = headers.includes("Run");
      if (!isLift && !isTrail) return;
      $(e)
        .find("tbody tr")
        .each((j, row) => {
          const cells = $(row).children("td");
          if (!cells.length) return;
          if (isLift) {
            const name = cells.eq(1).text().trim(),
              cell = cells.eq(0);
            lifts.push({
              Id: slug(name),
              Name: name,
              Status: cell.find(".fa-check").length
                ? planned
                  ? "Scheduled"
                  : "Open"
                : cell.find(".fa-times").length
                  ? "Closed"
                  : "On Hold",
              WaitTimeInMinutes: null,
            });
          } else {
            const name = cells.eq(0).text().trim(),
              status = cells.last();
            if (!status.find(".fa-check,.fa-times").length)
              throw Error("Unknown Falls trail status");
            trails.push({
              Id: slug(name),
              Name: name,
              IsOpen: !!status.find(".fa-check").length,
              IsGroomed: !!cells.eq(1).find(".fa-check").length,
            });
          }
        });
    });
    return report(resort, trails, lifts, updated);
  }
  // Hotham mixes cross-country routes, parks and lifts under the same CSS class.
  $(".lift--item").each((i, e) => {
    const target = $(e).find("[data-bs-target]").attr("data-bs-target");
    if (!/^#liftmodal-/.test(target || "")) return;
    const name = $(e).find("span.mx-3").text().trim();
    lifts.push({
      Id: slug(name),
      Name: name,
      Status: $(e).find(".btn-status").text().trim(),
      WaitTimeInMinutes: null,
    });
  });
  // Trail cards describe cover, not explicit open/closed status; leave terrain unavailable.
  return report(resort, trails, lifts);
}
function parseSnow(html, resort, now) {
  const { snowRecord } = require("./coverage-custom");
  const $ = cheerio.load(html);
  $("script,style,header,footer,nav").remove();
  const text = plain($);
  let updated, values;
  if (resort.key === "perisher") {
    updated = shortTime(
      text.match(/Report Updated:\s*(.*?[ap]m)/i)?.[1],
      resort,
      now,
    );
    const block = text.match(
      /Snowfall 24 Hrs ([\d.]+)cm 7 Days ([\d.]+)cm Natural Depth\*? ([\d.]+)cm/,
    );
    if (block) values = { day: block[1], week: block[2], base: block[3] };
  } else if (resort.key === "fallscreek") {
    const block = text.match(
      /Last Measured:\s*(.*?[AP]M) ([\d.]+)cm 24 HOURS ([\d.]+)cm 7 DAYS ([\d.]+)cm SEASON ([\d.]+)cm DEPTH/,
    );
    if (block) {
      updated = shortTime(block[1], resort, now);
      values = {
        day: block[2],
        week: block[3],
        season: block[4],
        base: block[5],
      };
    }
  } else {
    const block = text.match(
      /Natural snow fall and depth Issued:\s*(.*?[AP]M) Last 24hrs ([\d.]+)cm Last 7 Days ([\d.]+)cm Season Total ([\d.]+)cm Depth ([\d.]+)cm/,
    );
    if (block) {
      updated = shortTime(block[1], resort, now);
      values = {
        day: block[2],
        week: block[3],
        season: block[4],
        base: block[5],
      };
    }
  }
  if (!updated || !values)
    throw Error("Missing dated Australian snow measurements");
  return snowRecord(
    resort,
    formatInTimeZone(now, resort.timezone, "yyyy-MM-dd"),
    now,
    updated,
    values,
    "cm",
  );
}
async function terrain(resort, request, now) {
  const u = urls[resort.key];
  const [html, lifts] = await Promise.all([
    request(u.terrain, { json: false }),
    u.lifts ? request(u.lifts, { json: false }) : null,
  ]);
  return parseTerrain(html, resort, now, lifts);
}
async function snow(resort, request, now) {
  return parseSnow(
    await request(urls[resort.key].snow, { json: false }),
    resort,
    now,
  );
}
module.exports = { keys, urls, terrain, snow, parseTerrain, parseSnow };
