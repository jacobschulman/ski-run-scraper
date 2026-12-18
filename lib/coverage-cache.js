const fs = require("node:fs");
const path = require("node:path");
const { gzipSync } = require("node:zlib");
const stamp = /^\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z$/;
// Only this collector's reproducible diagnostics, never published resort history.
function maintainCache(root, now = new Date()) {
  for (const name of fs.readdirSync(root)) {
    if (!stamp.test(name)) continue;
    const dir = path.join(root, name);
    const stat = fs.lstatSync(dir);
    if (!stat.isDirectory() || stat.isSymbolicLink()) continue;
    const time = Date.parse(
      name.slice(0, 13) +
        ":" +
        name.slice(14, 16) +
        ":" +
        name.slice(17, 19) +
        "." +
        name.slice(20),
    );
    if (!Number.isFinite(time)) continue;
    if (+now - time > 7 * 86400000) {
      fs.rmSync(dir, { recursive: true });
      continue;
    }
    const file = path.join(dir, "candidate.json");
    if (fs.existsSync(file) && fs.lstatSync(file).isFile()) {
      const compressed = file + ".gz";
      if (!fs.existsSync(compressed))
        fs.writeFileSync(compressed, gzipSync(fs.readFileSync(file)));
      fs.unlinkSync(file);
    }
  }
}
module.exports = { maintainCache };
