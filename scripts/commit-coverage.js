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
  }).trim();
const manifest = JSON.parse(
  fs.readFileSync(process.env.COVERAGE_MANIFEST, "utf8"),
);
if (!manifest.length || manifest.some((f) => !allowed(f)))
  throw Error("Unsafe publication manifest");
const files = manifest.map((f) => "data/" + f),
  changed = git("diff", "--name-only", "HEAD").split("\n").filter(Boolean),
  untracked = git("ls-files", "--others", "--exclude-standard")
    .split("\n")
    .filter(Boolean);
if ([...changed, ...untracked].some((f) => !files.includes(f)))
  throw Error("Unrelated changes in dedicated data checkout");
if (git("diff", "--name-only", "--diff-filter=D", "HEAD"))
  throw Error("Publication would delete files");
// Existing NDJSON must remain an exact prefix; no history loss even on current dates.
for (const f of files.filter((f) => f.endsWith(".ndjson"))) {
  let old;
  try {
    old = execFileSync("git", ["show", "HEAD:" + f], {
      cwd: root,
      encoding: "utf8",
      maxBuffer: 128 * 1024 * 1024,
      stdio: ["ignore", "pipe", "ignore"],
    });
  } catch {
    continue;
  }
  if (!fs.readFileSync(root + "/" + f, "utf8").startsWith(old))
    throw Error("Publication would truncate history: " + f);
}
git("add", "--sparse", "--", ...files);
git("commit", "-m", "data: refresh all-resort coverage");
console.log(git("rev-parse", "HEAD"));
