const fs = require("node:fs");
const assert = require("node:assert/strict");
const [installed, portable] = process.argv
  .slice(2)
  .map((p) => fs.readFileSync(p));
assert.equal(installed.length, portable.length);
if (!installed.equals(portable)) {
  const i = installed.findIndex((b, i) => b !== portable[i]);
  assert.equal(installed.toString("ascii", i, i + 3), "NSS");
  assert.equal(portable.toString("ascii", i, i + 3), "UNK");
  assert(installed.subarray(i + 3).equals(portable.subarray(i + 3)));
}
console.log("NSIS executable verified");
