const { execFileSync } = require("node:child_process");
const { formatInTimeZone } = require("../lib/coverage-time");
const config = require("../config.json");
const root = process.env.COVERAGE_DATA_REPO;
if (!root) throw Error("Explicit data checkout required");
const now = new Date(),
  dates = new Set(
    config.resorts.map((r) => formatInTimeZone(now, r.timezone, "yyyy-MM-dd")),
  );
const patterns = [
  "/*",
  "!/data/*",
  "/data/*.json",
  "/data/aggregates/index.json",
  "/data/aggregates/latest.json",
  "/data/*/terrain/index.json",
  "/data/*/terrain/latest.json",
  "/data/*/snow/latest.json",
  "/data/*/lifts/index.json",
  "/data/*/trails/index.json",
  "/data/*/seasons/",
];
// Only current-season terrain bodies are needed; tracked filenames preserve all archive indexes.
for (const year of new Set([now.getUTCFullYear() - 1, now.getUTCFullYear()]))
  patterns.push(`/data/*/terrain/${year}-*.json`);
for (const date of dates) {
  patterns.push(
    `/data/*/snow/${date}.*`,
    `/data/*/lifts/${date}.ndjson`,
    `/data/aggregates/${date}.json`,
  );
}
execFileSync("git", ["sparse-checkout", "set", "--no-cone", "--stdin"], {
  cwd: root,
  input: patterns.join("\n") + "\n",
  stdio: ["pipe", "inherit", "inherit"],
});
