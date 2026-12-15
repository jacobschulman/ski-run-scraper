const { test } = require("node:test");
const assert = require("node:assert/strict");
const { terrain, snow } = require("../lib/coverage-revelstoke");
const { resorts } = require("../config.json");
const resort = resorts.find((r) => r.key === "revelstoke");
const now = new Date("2026-12-15T05:00:00Z");

// Representative rows from Revelstoke's Dec 14 lifts/grooming and printable reports.
const terrainHtml = `
  <div class="lifts-runs__timestamp"><p><strong>2026-12-14 00:49:01</strong></p></div>
  <div class="lifts-runs__lift">
    <div class="lifts-runs__header"><h2>Stoke Chair</h2>
      <span class="lift-status lift-status--open"><span class="status-text">Open</span></span>
    </div>
    <table class="lifts-runs__table">
      <tr><td class="run-difficulty green"></td><td class="run-name">The Last Spike</td>
      <td><span class="run-status run-status--groomed"><span class="status-text">Groomed<span class="status-ampm">am</span></span></span></td></tr>
      <tr><td class="run-difficulty blue"></td><td class="run-name">Critical Path</td>
      <td><span class="run-status run-status--standby"><span class="status-text">Marginal</span></span></td></tr>
    </table>
  </div>
  <div class="lifts-runs__lift">
    <div class="lifts-runs__header"><h2>Revelation Lodge to Village Base</h2></div>
    <table class="lifts-runs__table">
      <tr><td class="run-difficulty green"></td><td class="run-name">The Last Spike</td>
      <td><span class="run-status run-status--closed"><span class="status-text">Out of bounds</span></span></td></tr>
    </table>
  </div>`;
const snowHtml = `<div class="printable-snow-report__header"><h2>Monday, December 14, 2026 9:56pm</h2></div>
  <table class="snow-report-table">
    <tr><th>New Snow (reset at 3pm)</th><th>24h Snow</th><th>7 Day Snow</th><th>Season Total</th><th>Base Depth</th>
      <td rowspan="4"><table><tr><th>Alpine</th><td>4 - High</td></tr></table></td></tr>
    <tr><td>0 cm</td><td>5 cm</td><td>68 cm</td><td>283 cm</td><td>108 cm</td></tr>
  </table>`;

test("Revelstoke preserves distinct run sections without inventing lift or open status", async () => {
  const d = await terrain(resort, async () => terrainHtml);
  assert.equal(d.sourceUpdated, "2026-12-14T07:49:01.000Z");
  assert.equal(d.terrain.Lifts.length, 1);
  assert.equal(d.terrain.Lifts[0].Status, "Open");
  const [upper, marginal, lower] = d.terrain.GroomingAreas.flatMap(
    (a) => a.Trails,
  );
  assert.notEqual(upper.Id, lower.Id);
  assert.equal(upper.IsGroomed, true);
  assert.equal(upper.IsOpen, null);
  assert.equal(marginal.IsOpen, null);
  assert.equal(marginal.IsGroomed, null);
  assert.equal(lower.IsOpen, false);
});
test("Revelstoke uses the local printable report's timestamp and metric snowfall", async () => {
  const d = await snow(resort, async () => snowHtml, now);
  assert.equal(d.sourceLastUpdated, "2026-12-15T04:56:00.000Z");
  assert.equal(d.snowfall["24hour_cm"], 5);
  assert.equal(d.snowfall["7day_cm"], 68);
  assert.equal(d.snowfall.season_total_cm, 283);
  assert.equal(d.snowfall.overnight_cm, null);
  assert.equal(d.baseDepth.cm, 108);
});
test("Revelstoke rejects missing report dates, mislabelled units and missing snowfall", async () => {
  await assert.rejects(
    terrain(resort, async () => "<html/>"),
    /timestamp/,
  );
  await assert.rejects(
    snow(resort, async () => "<html/>", now),
    /timestamp/,
  );
  await assert.rejects(
    snow(resort, async () => snowHtml.replaceAll("cm", "mm"), now),
    /measurements/,
  );
});
