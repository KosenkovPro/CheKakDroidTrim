const assert = require("node:assert/strict");
const path = require("node:path");
const fs = require("node:fs");
const { execFileSync } = require("node:child_process");
const id = JSON.parse(process.env.TAURI_CONFIG).identifier;
assert.match(id, /^store\.chekak\.droidtrim\.prefrepair\d+$/);
const dir = path.resolve("target", id);
const fixture = path.join(dir, "fixture.exe");
const normal = process.env.TRIM_COVERAGE_EXE;
for (const exe of [fixture, normal]) {
  const b = fs.readFileSync(exe);
  assert(b.includes(Buffer.from(id)));
}
assert(!fs.existsSync(path.join(process.env.LOCALAPPDATA, id)));
process.env.TRIM_COVERAGE_EXE = fixture;
const { guard, main, serial } = require("./tasks-lab.cjs");
function verify(result, state) {
  assert.equal(result.serial, serial);
  assert.equal(result.profile, 0);
  assert.equal(result.policy, "read");
  assert.equal(result.settingsStorage, state);
  assert.equal(result.settings.manual, true);
  assert.equal(result.settings.disable, true);
  assert(
    !result.settings.all && !result.settings.wipe && !result.settings.expert,
  );
  assert(!JSON.stringify(result).includes("LAB-PRIVATE"));
}
async function run() {
  await main({
    names: [],
    async session({ status, rpc }) {
      verify(await status(), "recovered");
      assert.deepEqual(await rpc("ping"), {});
      console.log("PASS damaged preferences, MCP status and ping");
    },
  });
  guard();
  const result = execFileSync(
    normal,
    ["--call", "status", "{}", "--allow-tools", "status"],
    {
      encoding: "utf8",
      timeout: 90000,
    },
  );
  verify(JSON.parse(result), undefined);
  console.log("PASS repaired settings on CLI restart without injected fault");
}
run().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
