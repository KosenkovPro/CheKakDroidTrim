// Run only with the isolated Windows lab build and Api36.
const { guard, main, serial } = require("./tasks-lab.cjs");
const { execFileSync } = require("node:child_process");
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
  for (let i = 0; i < 5; i++) {
    guard();
    const start = Date.now();
    verify(
      JSON.parse(
        execFileSync(exe, ["--call", "status", "{}", "--access", "inspect"], {
          timeout: 90000,
          encoding: "utf8",
          maxBuffer: 2 ** 21,
        }),
      ),
    );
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
