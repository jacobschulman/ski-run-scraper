const cheerio = require("cheerio");
const { formatInTimeZone, fromZonedTime } = require("./coverage-time");
const { localTime, snowRecord } = require("./coverage-custom");

const base = "https://www.revelstokemountainresort.com";
const groomingUrl = base + "/mountain/conditions/lifts-grooming/";
const snowUrl = base + "/internal/printable-avalanche-report/";
const slug = (name) => name.toLowerCase().replace(/[^a-z0-9]+/g, "-");

async function terrain(resort, request) {
  const $ = cheerio.load(await request(groomingUrl, { json: false }));
  const stamp = $(".lifts-runs__timestamp strong").first().text().trim();
  if (!/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/.test(stamp))
    throw Error("Missing Revelstoke grooming timestamp");
  const updated = fromZonedTime(stamp.replace(" ", "T"), resort.timezone);
  if (
    !Number.isFinite(+updated) ||
    formatInTimeZone(updated, resort.timezone, "yyyy-MM-dd HH:mm:ss") !== stamp
  )
    throw Error("Invalid Revelstoke grooming timestamp");
  const areas = [],
    lifts = [];
  $(".lifts-runs__lift").each((_, el) => {
    const block = $(el);
    const area = block.find(".lifts-runs__header h2").text().trim();
    if (!area) return;
    // Some headings are trail sections, not lifts. Only count explicit lift statuses.
    const state = block
      .find(".lifts-runs__header .lift-status .status-text")
      .text()
      .trim();
    const lift = state
      ? {
          Id: slug(area),
          Name: area,
          Status: state,
          WaitTimeInMinutes: null,
        }
      : null;
    if (lift) lifts.push(lift);
    const trails = [];
    block.find(".lifts-runs__table tr").each((_, tr) => {
      const row = $(tr);
      const name = row.find(".run-name").text().trim();
      const status = row.find(".run-status .status-text").clone();
      status.find(".status-ampm").remove();
      const label = status.text().trim();
      if (!name || !label) return;
      const difficulty = row
        .find(".run-difficulty")
        .attr("class")
        ?.match(/\b(green|blue|black)\b/)?.[1];
      // A trail can be groomed in one section and out of bounds in another.
      // Neither "Groomed" nor "Marginal" explicitly confirms public access.
      trails.push({
        Id: slug(area + "-" + name),
        Name: name,
        Status: label,
        IsOpen:
          { Open: true, Closed: false, "Out of bounds": false }[label] ?? null,
        IsGroomed: { Groomed: true, Ungroomed: false }[label] ?? null,
        Difficulty:
          { green: "Green", blue: "Blue", black: "Black" }[difficulty] || null,
      });
    });
    if (trails.length || lift)
      areas.push({ Name: area, Trails: trails, Lifts: lift ? [lift] : [] });
  });
  return {
    terrain: {
      ResortId: resort.key,
      provider: resort.provider,
      IsSuccessful: true,
      GroomingAreas: areas,
      Lifts: lifts,
      sourceUrl: groomingUrl,
      coverageScope: "reported-grooming-sections",
    },
    sourceUpdated: updated.toISOString(),
  };
}

async function snow(resort, request, now) {
  // The public printable report dates the measurements. The main snow page
  // only dates its weather forecast, which is not a snow observation.
  const $ = cheerio.load(await request(snowUrl, { json: false }));
  const stamp = $(".printable-snow-report__header h2")
    .text()
    .trim()
    .match(/([A-Za-z]+ \d{1,2}, \d{4} \d{1,2}:\d\d\s*[ap]m)$/i)?.[1];
  if (!stamp) throw Error("Missing Revelstoke snow timestamp");
  const updated = localTime(stamp, resort.timezone);
  const rows = $(".snow-report-table").first().children("tbody").children("tr");
  const cells = rows.eq(1).children("td");
  const values = {};
  rows
    .first()
    .children("th")
    .each((index, th) => {
      const value = cells
        .eq(index)
        .text()
        .trim()
        .match(/^(\d+(?:\.\d+)?)\s*cm$/i);
      if (value) values[$(th).text().trim()] = Number(value[1]);
    });
  const measurements = {
    day: values["24h Snow"],
    week: values["7 Day Snow"],
    season: values["Season Total"],
    base: values["Base Depth"],
  };
  if (
    ![measurements.day, measurements.week, measurements.season].some(
      Number.isFinite,
    )
  )
    throw Error("Missing Revelstoke snowfall measurements");
  return {
    ...snowRecord(
      resort,
      formatInTimeZone(now, resort.timezone, "yyyy-MM-dd"),
      now,
      updated,
      measurements,
      "cm",
    ),
    sourceUrl: snowUrl,
  };
}

module.exports = { terrain, snow };
