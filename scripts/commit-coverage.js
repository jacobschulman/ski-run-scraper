// Only current observations and derived indexes may be published by the server.
const fs = require("node:fs");
const { execFileSync } = require("node:child_process");
const { allowed } = require("./run-coverage");
const root = process.env.COVERAGE_DATA_REPO;
if (!root || !process.env.COVERAGE_MANIFEST)
  throw Error("Explicit data checkout and manifest required");
const git = (...args) =>
  execFileSync("git", args, {
    cwd: root,
    encoding: "utf8",
    maxBuffer: 128 * 1024 * 1024,
  });
const manifest = JSON.parse(
  fs.readFileSync(process.env.COVERAGE_MANIFEST, "utf8"),
);
if (!manifest.length || manifest.some((f) => !allowed(f)))
  throw Error("Unsafe publication manifest");
const files = manifest.map((f) => "data/" + f);
// Git 2.43 can crash in diff's sparse-index traversal after new files are
// written outside existing sparse directories. Status refreshes the index and
// gives both tracked and untracked paths without rename or quoting ambiguity.
const changes = git("status", "--porcelain=v1", "--untracked-files=all", "-z")
  .split("\0")
  .filter(Boolean);
for (const entry of changes) {
  const state = entry.slice(0, 2),
    file = entry.slice(3);
  if (/[DRCU]/.test(state)) throw Error("Unsafe publication change: " + entry);
  if (!files.includes(file))
    throw Error("Unrelated change in data checkout: " + file);
}
// Existing NDJSON must remain an exact prefix; failures to read history abort.
const streams = files.filter((f) => f.endsWith(".ndjson"));
const tracked = new Set(
  streams.length
    ? git("ls-files", "--", ...streams)
        .trim()
        .split("\n")
    : [],
);
for (const f of streams) {
  if (!tracked.has(f)) continue;
  const old = execFileSync("git", ["show", "HEAD:" + f], {
    cwd: root,
    encoding: "utf8",
    maxBuffer: 128 * 1024 * 1024,
    stdio: ["ignore", "pipe", "pipe"],
  });
  if (!fs.readFileSync(root + "/" + f, "utf8").startsWith(old))
    throw Error("Publication would truncate history: " + f);
}
git("add", "--sparse", "--", ...files);
git("commit", "-m", "data: refresh all-resort coverage");
console.log(git("rev-parse", "HEAD").trim());
