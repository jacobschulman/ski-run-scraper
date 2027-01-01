#!/usr/bin/env node
const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { formatInTimeZone } = require("../lib/coverage-time");
const config = require("../config.json");
const { buildAggregate } = require("../lib/coverage-aggregates");
const { collect } = require("../lib/coverage-sources");
const { seasonOutputs, seasonFor } = require("../lib/season-reports");
const { readSnowAggregate } = require("../lib/recover-snow-aggregate");
const slug = (s) =>
  String(s)
    .toLowerCase()
    .replace(/[^\w\s-]/g, "")
    .replace(/\s+/g, "-")
    .replace(/--+/g, "-")
    .trim();
// Installed Groomd versions read this index separately from the terrain report.
// Never turn a missing or partial observation into a closed/ungroomed trail.
function currentTrailIndex(report, terrain, date) {
  if (!report?.snapshot || report.snapshot.date !== date || terrain.coverageScope ||
      report.snapshot.collectedAt !== terrain.scrapedAt) return null;
  const current = report.trails.filter((t) => t.date === date);
  if (!current.length || current.some((t) =>
    typeof t.isGroomed !== "boolean" || typeof t.isOpen !== "boolean"
  )) return null;
  return {
    resort: report.resort,
    resortName: report.resortName,
    lastUpdated: terrain.sourceLastUpdated || terrain.Date || terrain.scrapedAt,
    trailCount: current.length,
    trails: current.map((t) => ({
      name: t.name,
      slug: t.slug,
      area: t.area,
      difficulty: t.difficulty,
      isGroomedToday: t.isGroomed,
      isOpen: t.isOpen,
      groomingPercentage: Math.round(100 * t.groomedDays / t.observedDays),
      currentStreak: t.currentStreak,
      longestStreak: t.longestStreak,
    })),
  };
}

function publicationPlan(candidate, root, trackedFiles = [], now = new Date()) {
  if (
    !Number.isFinite(Date.parse(candidate.collectedAt)) ||
    Math.abs(+now - Date.parse(candidate.collectedAt)) > 3600000
  )
    throw Error("Expired collection");
  const read = (file) =>
    JSON.parse(fs.readFileSync(path.join(root, file), "utf8"));
  const latest = read("latest.json"),
    snow = readSnowAggregate(
      fs.readFileSync(path.join(root, "latest-snow.json"), "utf8"),
    ),
    lifts = read("latest-lifts.json"),
    index = read("index.json");
  const writes = new Map(),
    health = {
      checkedAt: candidate.collectedAt,
      intervalMinutes: 15,
      resorts: {},
    };
  const append = (file, lines) => {
    if (trackedFiles.includes(file) && !fs.existsSync(path.join(root, file)))
      throw Error(`Existing stream not checked out: ${file}`);
    const old = fs.existsSync(path.join(root, file))
      ? fs.readFileSync(path.join(root, file), "utf8")
      : "";
    if (old && !old.endsWith("\n")) throw Error("Malformed existing stream");
    writes.set(
      file,
      old + lines.map((x) => JSON.stringify(x)).join("\n") + "\n",
    );
  };
  const dates = (key, kind, ext) =>
    [
      ...new Set(
        [...trackedFiles, ...writes.keys()]
          .filter(
            (f) =>
              f.startsWith(`${key}/${kind}/`) &&
              new RegExp("^\\d{4}-\\d{2}-\\d{2}" + ext + "$").test(
                path.basename(f),
              ),
          )
          .map((f) => path.basename(f)),
      ),
    ]
      .sort()
      .reverse();
  if (
    new Set(candidate.records.map((r) => r.key)).size !==
    candidate.records.length
  )
    throw Error("Duplicate resorts");
  for (const r of candidate.records) {
    const resort = config.resorts.find((x) => x.key === r.key);
    if (!resort) throw Error("Unknown resort");
    if (r.date !== formatInTimeZone(now, resort.timezone, "yyyy-MM-dd"))
      throw Error("Collection crossed local midnight");
    const { key, date } = r;
    const row = (health.resorts[key] = {
      name: resort.name,
      provider: resort.provider,
      capabilities: structuredClone(r.outcomes),
    });
    if (r.operatingSummary) row.operatingSummary = r.operatingSummary;
    if (r.summaryError) row.summaryError = r.summaryError;
    row.status = ["terrain", "snow", "lifts"].every((k) => r[k]) && !r.terrain.coverageScope
      ? "current"
      : ["terrain", "snow", "lifts"].some((k) => r[k])
        ? "partial"
        : r.operatingSummary ? "summary-only" : "unavailable";
    if (
      resort.timezone.startsWith("Australia/") &&
      !["05", "06", "07", "08", "09", "10"].includes(date.slice(5, 7))
    )
      row.status = "off-season";
    for (const kind of ["terrain", "snow", "lifts"]) {
      const value = r[kind];
      if (!value) continue;
      const previous =
        kind === "terrain"
          ? latest[key]?.data?.scrapedAt || latest[key]?.data?.Date
          : kind === "snow"
            ? snow[key]?.data?.timestamp
            : lifts[key]?.generated;
      if (previous && Date.parse(previous) > Date.parse(candidate.collectedAt))
        throw Error("Refusing to replace newer data");
      if (kind === "terrain") {
        const data = { ...value, provider: resort.provider };
        writes.set(`${key}/terrain/${date}.json`, data);
        const utcDate = candidate.collectedAt.slice(0, 10);
        if (utcDate !== date)
          writes.set(`${key}/terrain/${utcDate}.json`, data);
        writes.set(`${key}/terrain/latest.json`, data);
        latest[key] = {
          date,
          name: resort.name,
          provider: resort.provider,
          data,
        };
        const files = dates(key, "terrain", "\\.json").map((f) =>
          f.slice(0, -5),
        );
        writes.set(`${key}/terrain/index.json`, {
          resort: key,
          resortName: resort.name,
          provider: resort.provider,
          files,
          latest: files[0],
          count: files.length,
          generated: candidate.collectedAt,
        });
        const old = index.resorts[key] || {};
        index.resorts[key] = {
          ...old,
          name: resort.name,
          provider: resort.provider,
          files: [
            ...new Set([
              ...(old.files || []),
              ...files.map((f) => f + ".json"),
            ]),
          ]
            .sort()
            .reverse(),
          latest: date + ".json",
        };
      }
      if (kind === "snow") {
        writes.set(`${key}/snow/${date}.json`, value);
        writes.set(`${key}/snow/latest.json`, value);
        append(`${key}/snow/${date}.ndjson`, [value]);
        snow[key] = {
          date,
          name: resort.name,
          provider: resort.provider,
          data: value,
        };
      }
      if (kind === "lifts") {
        const oldPath = `${key}/lifts/index.json`;
        const old = fs.existsSync(path.join(root, oldPath))
          ? read(oldPath)
          : {};
        const records = value.Lifts.map((l) => {
          const previous = (old.lifts || []).find(
            (x) =>
              x.name === l.Name &&
              (!x.mountain ||
                x.mountain === (l.Mountain || l.GroomingArea || "")),
          );
          const wait =
            typeof l.WaitTimeInMinutes === "number" &&
            Number.isFinite(l.WaitTimeInMinutes)
              ? l.WaitTimeInMinutes
              : null;
          return {
            timestamp: candidate.collectedAt,
            localTime: formatInTimeZone(
              now,
              resort.timezone,
              "yyyy-MM-dd HH:mm:ss",
            ),
            resort: key,
            liftId: String(
              previous?.liftId ?? l.Id ?? l.LiftId ?? slug(l.Name),
            ),
            name: l.Name,
            status: l.Status,
            type: l.Type || null,
            waitMinutes: wait,
            openTime: l.OpenTime || null,
            closeTime: l.CloseTime || null,
            mountain: l.Mountain || l.GroomingArea || "",
            sourceLastUpdated: value.sourceLastUpdated,
            freshnessBasis: value.freshnessBasis,
          };
        });
        append(`${key}/lifts/${date}.ndjson`, records);
        const summaries = records.map((l) => ({
          ...l,
          slug: slug(l.name),
          lastUpdated: l.timestamp,
        }));
        const hasWaits = records.some((l) => l.waitMinutes !== null);
        const entry = {
          ...old,
          resort: key,
          resortName: resort.name,
          provider: resort.provider,
          liftWaitTimesAvailable: hasWaits,
          liftCount: records.length,
          lifts: summaries,
          generated: candidate.collectedAt,
          dataSource: "periodic-status",
          pollIntervalMinutes: 15,
        };
        writes.set(oldPath, entry);
        lifts[key] = {
          date,
          name: resort.name,
          provider: resort.provider,
          liftWaitTimesAvailable: hasWaits,
          dataSource: "periodic-status",
          liftCount: records.length,
          lifts: summaries,
          generated: candidate.collectedAt,
          pollIntervalMinutes: 15,
        };
      }
    }
    if (r.terrain || r.snow || r.lifts)
      for (const [file, value] of seasonOutputs(root, resort, writes, now, {
        currentOnly: true,
        trackedFiles,
      }))
        writes.set(file, value);
    if (r.terrain && trackedFiles.includes(`${key}/trails/index.json`)) {
      const report = writes.get(`${key}/seasons/${seasonFor(date, resort).id}/report.json`);
      const current = currentTrailIndex(report, r.terrain, date);
      if (current) writes.set(`${key}/trails/index.json`, current);
    }
    for (const kind of ["terrain", "snow", "lifts"]) {
      const entry =
        kind === "terrain"
          ? latest[key]?.data
          : kind === "snow"
            ? snow[key]?.data
            : lifts[key];
      row.capabilities[kind].lastPublished =
        entry?.scrapedAt || entry?.timestamp || entry?.generated || null;
    }
  }
  health.summary = {
    total: candidate.records.length,
    current: 0,
    partial: 0,
    unavailable: 0,
    "summary-only": 0,
    "off-season": 0,
  };
  for (const row of Object.values(health.resorts)) health.summary[row.status]++;
  for (const kind of ["terrain", "snow", "lifts"])
    health.summary[kind] = Object.values(health.resorts).filter(
      (r) => r.capabilities[kind].status === "accepted",
    ).length;
  index.lastUpdated = candidate.collectedAt;
  writes.set("latest.json", latest);
  writes.set("latest-snow.json", snow);
  writes.set("latest-lifts.json", lifts);
  writes.set("index.json", index);
  writes.set("coverage.json", health);
  const aggregate = buildAggregate(candidate),
    day = candidate.collectedAt.slice(0, 10);
  writes.set("aggregates/latest.json", aggregate);
  writes.set(`aggregates/${day}.json`, aggregate);
  const aggregateDates = trackedFiles
    .filter((f) => /^aggregates\/\d{4}-\d{2}-\d{2}\.json$/.test(f))
    .map((f) => f.slice(11, -5));
  writes.set("aggregates/index.json", {
    files: [...new Set([...aggregateDates, day])].sort().reverse(),
    lastUpdated: candidate.collectedAt,
  });
  return writes;
}
function allowed(file, now = new Date()) {
  if (
    [
      "latest.json",
      "latest-snow.json",
      "latest-lifts.json",
      "index.json",
      "coverage.json",
    ].includes(file)
  )
    return true;
  if (
    file === "aggregates/index.json" ||
    file === "aggregates/latest.json" ||
    file === `aggregates/${now.toISOString().slice(0, 10)}.json`
  )
    return true;
  const [key, kind, name, ...rest] = file.split("/");
  const resort = config.resorts.find((r) => r.key === key);
  if (!resort) return false;
  const local = formatInTimeZone(now, resort.timezone, "yyyy-MM-dd"),
    utc = now.toISOString().slice(0, 10);
  if (kind === "seasons")
    return (
      (name === "index.json" && !rest.length) ||
      (name === seasonFor(local, resort).id &&
        rest.length === 1 &&
        ["index.json", "report.json"].includes(rest[0]))
    );
  if (kind === "trails") return name === "index.json" && !rest.length;
  if (rest.length || !["terrain", "snow", "lifts"].includes(kind)) return false;
  if (name === "index.json" || name === "latest.json") return true;
  const m = /^(\d{4}-\d{2}-\d{2})\.(json|ndjson)$/.exec(name);
  return (
    !!m &&
    (m[1] === local || (kind === "terrain" && m[1] === utc)) &&
    (m[2] === "json" || kind !== "terrain")
  );
}
async function main() {
  const selected = process.env.SCRAPER_RESORTS?.split(",");
  if (selected && process.argv.includes("--publish"))
    throw Error(
      "Production publication requires the complete configured resort list",
    );
  if (selected?.some((k) => !config.resorts.some((r) => r.key === k)))
    throw Error("Unknown selected resort");
  const candidate = await collect({
    resorts: config.resorts.filter(
      (r) => !selected || selected.includes(r.key),
    ),
  });
  const out = path.resolve(
    ".cache/coverage",
    candidate.collectedAt.replace(/[:.]/g, "-"),
  );
  fs.mkdirSync(out, { recursive: true });
  fs.writeFileSync(
    path.join(out, "candidate.json"),
    JSON.stringify(candidate, null, 2),
  );
  require("../lib/coverage-cache").maintainCache(path.dirname(out));
  let count = 0;
  for (const r of candidate.records) {
    console.log(
      `${r.key}: ` +
        Object.entries(r.outcomes)
          .map(
            ([k, v]) =>
              `${k}=${v.status}${v.reason ? " (" + v.reason + ")" : ""}`,
          )
          .join("; "),
    );
    count += Object.values(r.outcomes).filter(
      (x) => x.status === "accepted",
    ).length;
  }
  console.log(
    `Accepted ${count} capabilities across ${candidate.records.length} resorts. Evidence: ${out}`,
  );
  if (!count) throw Error("All sources unavailable");
  if (process.argv.includes("--publish")) {
    const root = path.resolve(process.env.DATA_ROOT || "data");
    const tracked = execFileSync("git", ["ls-files", "data/"], {
      cwd: path.dirname(root),
      encoding: "utf8",
      maxBuffer: 128 * 1024 * 1024,
    })
      .trim()
      .split("\n")
      .filter(Boolean)
      .map((f) => f.slice(5));
    const writes = publicationPlan(candidate, root, tracked);
    if ([...writes.keys()].some((f) => !allowed(f)))
      throw Error("Unsafe publication path");
    for (const [file, value] of writes) {
      const target = path.join(root, file);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(
        target,
        typeof value === "string" ? value : JSON.stringify(value, null, 2),
      );
    }
    fs.writeFileSync(
      path.join(out, "manifest.json"),
      JSON.stringify([...writes.keys()]),
    );
    if (process.env.COVERAGE_MANIFEST)
      fs.writeFileSync(
        process.env.COVERAGE_MANIFEST,
        JSON.stringify([...writes.keys()]),
      );
  }
}
if (require.main === module)
  main().catch((e) => {
    console.error(e.message);
    process.exitCode = 1;
  });
module.exports = { publicationPlan, allowed };
