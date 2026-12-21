// Run only with the isolated Windows lab build and Api36.
const { guard, main, serial } = require("./tasks-lab.cjs");
const { spawnSync } = require("node:child_process");
const assert = require("node:assert/strict");
const exe = process.env.TRIM_COVERAGE_EXE || "target/lab.exe";

function verify(info) {
  assert.equal(info.serial, serial);
  assert.equal(info.profile, 0);
  assert.equal(info.policy, "read");
  assert(!info.stale && !info.busy);
  assert.equal(info.awaitingConfirmation, false);
}

(async () => {
  const rounds = process.argv.includes("--extended") ? 25 : 5;
  for (let i = 0; i < rounds; i++) {
    guard();
    const start = Date.now();
    const response = spawnSync(
      exe,
      ["--call", "status", "{}", "--access", "inspect"],
      {
        timeout: 90000,
        encoding: "utf8",
        maxBuffer: 2 ** 21,
      },
    );
    if (response.stderr) process.stderr.write(response.stderr);
    if (response.error) throw response.error;
    assert.equal(response.status, 0);
    verify(JSON.parse(response.stdout));
    const cli = Date.now();
    await main({
      names: [],
      async session({ status }) {
        verify(await status());
      },
    });
    console.log(
      "PASS",
      i + 1,
      "CLI ms",
      cli - start,
      "MCP ms",
      Date.now() - cli,
    );
  }
})().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
