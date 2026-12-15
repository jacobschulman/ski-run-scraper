const { test } = require("node:test");
const assert = require("node:assert/strict");
const { formatInTimeZone } = require("../lib/coverage-time");
const fs = require("node:fs"),
  os = require("node:os"),
  path = require("node:path");
const { execFileSync, spawnSync } = require("node:child_process");
for (const mode of ["append", "truncate", "unrelated", "delete"])
  test(`publication git guard: ${mode}`, () => {
    const base = fs.mkdtempSync(path.join(os.tmpdir(), "coverage-git-")),
      root = path.join(base, "repo");
    fs.mkdirSync(root);
    const git = (...args) =>
      execFileSync("git", args, { cwd: root, stdio: "pipe" });
    try {
      git("init", "-q");
      git("config", "user.name", "Test");
      git("config", "user.email", "test@example.invalid");
      git("config", "commit.gpgsign", "false");
      git("config", "core.hooksPath", "/dev/null");
      const relative = `vail/lifts/${formatInTimeZone(new Date(), "America/Denver", "yyyy-MM-dd")}.ndjson`,
        file = path.join(root, "data", relative);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, '{"old":true}\n');
      git("add", ".");
      git("commit", "-qm", "baseline");
      const before = git("rev-parse", "HEAD").toString();
      if (mode === "truncate") fs.writeFileSync(file, '{"new":true}\n');
      else if (mode === "delete") fs.unlinkSync(file);
      else {
        fs.appendFileSync(file, '{"new":true}\n');
        if (mode === "unrelated")
          fs.writeFileSync(path.join(root, "unrelated.txt"), "keep");
      }
      const manifest = path.join(base, "manifest.json");
      fs.writeFileSync(manifest, JSON.stringify([relative]));
      const result = spawnSync(
        process.execPath,
        [path.resolve(__dirname, "../scripts/commit-coverage.js")],
        {
          env: {
            ...process.env,
            COVERAGE_DATA_REPO: root,
            COVERAGE_MANIFEST: manifest,
          },
          encoding: "utf8",
        },
      );
      if (mode === "append") {
        assert.equal(result.status, 0, result.stderr);
        assert.notEqual(git("rev-parse", "HEAD").toString(), before);
      } else {
        assert.notEqual(result.status, 0);
        assert.equal(git("rev-parse", "HEAD").toString(), before);
        assert.match(
          result.stderr,
          /truncate|Unrelated|Unsafe publication change/,
        );
      }
    } finally {
      fs.rmSync(base, { recursive: true, force: true });
    }
  });
