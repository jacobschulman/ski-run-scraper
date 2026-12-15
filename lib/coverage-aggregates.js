const config = require("../config.json");
const { getRegion } = require("./regions");
const {
  computeSuperlatives,
  computeRankings,
  computeRegionalAggregates,
  computeTotals,
  extractForecast,
} = require("../generate-aggregates");
function buildAggregate(candidate) {
  const resorts = {};
  for (const r of config.resorts) {
    const record = candidate.records.find((x) => x.key === r.key),
      snow = record?.snow,
      terrain = record?.terrain;
    const d = (resorts[r.key] = {
      name: r.name,
      region: getRegion(r.key),
      has_data: !!(snow || terrain),
      snow: null,
      terrain: null,
      forecast: null,
      lastSnowDate: snow ? record.date : null,
      lastTerrainDate: terrain ? record.date : null,
    });
    if (snow) {
      d.snow = {
        overnight: snow.snowfall?.overnight_inches ?? null,
        "24h": snow.snowfall?.["24hour_inches"] ?? null,
        "48h": snow.snowfall?.["48hour_inches"] ?? null,
        "7day": snow.snowfall?.["7day_inches"] ?? null,
        season: snow.snowfall?.season_total_inches ?? null,
        base_depth: snow.baseDepth?.inches ?? null,
      };
      d.forecast = extractForecast(snow);
    }
    // A grooming section is not a complete inventory of open terrain.
    // Preserve it in individual reports, but keep it out of resort rankings.
    if (terrain && !terrain.coverageScope) {
      const trails = [
        ...new Map(
          terrain.GroomingAreas.flatMap((a) => a.Trails || []).map((t) => [
            String(t.Id ?? t.Name),
            t,
          ]),
        ).values(),
      ];
      const lifts = terrain.Lifts;
      const open = trails.filter((t) => t.IsOpen),
        groomed = open.filter((t) => t.IsGroomed),
        running = lifts.filter((l) => l.Status === "Open");
      const ratio = (n, d) => (d ? Math.round((n / d) * 1000) / 1000 : 0);
      d.terrain = {
        trails_open: open.length,
        trails_total: trails.length,
        trails_open_pct: ratio(open.length, trails.length),
        trails_groomed: groomed.length,
        trails_groomed_pct: ratio(groomed.length, open.length),
        lifts_open: lifts.length ? running.length : null,
        lifts_total: lifts.length || null,
        lifts_open_pct: lifts.length ? ratio(running.length, lifts.length) : null,
      };
    }
  }
  const keys = (kind) =>
    Object.entries(resorts)
      .filter(([, v]) => !!v[kind])
      .map(([k]) => k);
  const missing = (kind) =>
    Object.entries(resorts)
      .filter(([, v]) => !v[kind])
      .map(([k]) => k);
  return {
    date: candidate.collectedAt.slice(0, 10),
    generated: candidate.collectedAt,
    superlatives: computeSuperlatives(resorts),
    rankings: computeRankings(resorts),
    regions: computeRegionalAggregates(resorts, config.resorts),
    resorts,
    totals: computeTotals(resorts, config.resorts),
    coverage: {
      with_snow_data: keys("snow"),
      with_terrain_data: keys("terrain"),
      missing_snow_data: missing("snow"),
      missing_terrain_data: missing("terrain"),
      stale_data: candidate.records.flatMap((r) =>
        Object.entries(r.outcomes)
          .filter(([, v]) => /stale|future|timestamp/i.test(v.reason || ""))
          .map(([kind, v]) => ({
            resort: r.key,
            type: kind,
            reason: v.reason,
          })),
      ),
    },
  };
}
module.exports = { buildAggregate };
