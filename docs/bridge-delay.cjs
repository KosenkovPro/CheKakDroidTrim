// Use only the instrumented build made by docs/build-delayed-bridge.py.
const assert = require("node:assert/strict");
process.env.TRIM_COVERAGE_EXE = "target/slow.exe";
const { main, guard } = require("./tasks-lab.cjs");
main({
  names: [],
  async session({ status, rpc, pause }) {
    guard();
    const start = Date.now();
    const slow = assert.rejects(status(), (error) => {
      assert.match(error.message, /-32001 WebView status timeout/);
      assert.deepEqual(error.data, { lastStage: "Received" });
      return true;
    });
    await pause(500);
    assert.deepEqual(await rpc("ping"), {});
    await slow;
    const elapsed = Date.now() - start;
    assert(elapsed >= 29000 && elapsed < 40000);
    const retry = Date.now();
    assert.equal((await status()).policy, "read");
    const recovered = Date.now() - retry;
    assert(recovered >= 1900 && recovered < 10000);
    console.log("PASS dropped status redelivered", recovered);
    await pause(6000);
    assert.deepEqual(await rpc("ping"), {});
    console.log(
      "PASS timeout, second status, discarded late reply, ping",
      elapsed,
    );
  },
}).then(() => {
  guard();
  const result = require("node:child_process").spawnSync(
    process.env.TRIM_COVERAGE_EXE,
    ["--call", "status", "{}", "--access", "inspect"],
    { encoding: "utf8", timeout: 95000 },
  );
  if (result.error) throw result.error;
  assert.equal(result.status, 5, result.stderr);
  const error = JSON.parse(result.stdout).error;
  assert.equal(error.code, -32001);
  assert.deepEqual(error.data, { lastStage: "Received" });
  console.log("PASS CLI timeout and exit 5");
}).catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
