// Resort-wide counts are useful when a resort publishes no individual rows.
// They must never become synthetic trail or lift records.
const cheerio = require("cheerio");
const { ageCheck } = require("./coverage-time");
const { fallbackSummary } = require("./coverage-onthesnow");
const aspen = require("./coverage-aspen");

function vailSummary(html, resort, sourceUpdated, now) {
  // Jack Frost/Big Boulder and Boston Mills/Brandywine share their totals.
  if (!html || resort.groomingAreaFilter || !sourceUpdated) return null;
  ageCheck(sourceUpdated, now);
  const $ = cheerio.load(html);
  const counts = (kind) => {
    const el = $('.terrain_summary__tab_main[data-terrain-status-id="' + kind +
      '"] .terrain_summary__circle');
    const open = el.attr("data-open"), total = el.attr("data-total");
    if (el.length !== 1 || !/^\d+$/.test(open) || !/^\d+$/.test(total) ||
        !Number.isSafeInteger(+total) || +total <= 0 || +open > +total)
      return [null, null];
    return [+open, +total];
  };
  const [openTrails, totalTrails] = counts("runs");
  const [openLifts, totalLifts] = counts("lifts");
  if (totalTrails === null && totalLifts === null) return null;
  return {
    dataSource: "Vail Resorts",
    sourceUrl: resort.terrainUrl,
    sourceLastUpdated: sourceUpdated,
    openTrails, totalTrails, openLifts, totalLifts,
  };
}

async function operations(resort, request, now, vailReport) {
  if (resort.apiProvider === "aspensnowmass") return aspen.summary(resort, request, now);
  const official = vailReport &&
    vailSummary(vailReport.html, resort, vailReport.updated, now);
  const supplemental = await fallbackSummary(resort, request, now);
  if (!official) return supplemental;
  // Keep the dates and attribution separate. The resort's own counts take
  // precedence, even when the two sources cover different terrain.
  if (supplemental && supplemental.status !== "open" &&
      !official.openLifts && !official.openTrails) {
    const { dataSource, sourceUrl, sourceLastUpdated, status, openingDate } = supplemental;
    official.outlook = { dataSource, sourceUrl, sourceLastUpdated, status, openingDate };
  }
  return official;
}
module.exports = { operations, vailSummary };
