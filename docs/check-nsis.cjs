const fs = require("node:fs");
const assert = require("node:assert/strict");
const [installed, portable] = process.argv
  .slice(2, 4)
  .map((p) => fs.readFileSync(p));
const type = process.argv[4] ?? "NSS";
assert(["MSI", "NSS"].includes(type));
const marker = "__TAURI_BUNDLE_TYPE_VAR_";
const index = portable.indexOf(marker + "UNK");
assert(index >= 0);
assert.equal(portable.indexOf(marker + "UNK", index + 1), -1);
portable.write(type, index + marker.length, "ascii");
assert(
  installed.equals(portable),
  "Unexpected installer payload or bundle marker",
);
console.log(type + " executable verified");
