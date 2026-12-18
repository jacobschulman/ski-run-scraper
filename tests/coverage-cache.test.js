const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs"),
  os = require("node:os"),
  path = require("node:path");
const { gunzipSync } = require("node:zlib");
const { maintainCache } = require("../lib/coverage-cache");
test("diagnostic retention compresses recent evidence and preserves unrelated directories and symlinks", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "coverage-cache-"));
  try {
    const names = [
      "2026-12-08T08-22-20-805Z",
      "2026-11-01T08-22-20-805Z",
      "manual-audit",
    ];
    for (const name of names) {
      fs.mkdirSync(path.join(root, name));
      fs.writeFileSync(path.join(root, name, "candidate.json"), "{}");
    }
    const link = path.join(root, "2026-10-01T08-22-20-805Z");
    fs.symlinkSync(path.join(root, "manual-audit"), link);
    maintainCache(root, new Date("2026-12-08T09:00:00Z"));
    assert.equal(
      gunzipSync(
        fs.readFileSync(path.join(root, names[0], "candidate.json.gz")),
      ).toString(),
      "{}",
    );
    assert(!fs.existsSync(path.join(root, names[0], "candidate.json")));
    assert(!fs.existsSync(path.join(root, names[1])));
    assert(fs.existsSync(path.join(root, "manual-audit", "candidate.json")));
    assert(fs.lstatSync(link).isSymbolicLink());
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
