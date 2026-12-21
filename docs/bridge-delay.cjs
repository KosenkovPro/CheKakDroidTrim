// Use only the instrumented build made by docs/build-delayed-bridge.py.
const assert = require("node:assert/strict");
process.env.TRIM_COVERAGE_EXE = "target/slow.exe";
const { main, guard } = require("./tasks-lab.cjs");
main({
  names: [],
  async session({ status, rpc, pause }) {
    guard();
    const start = Date.now();
    const slow = assert.rejects(status(), /-32001 WebView status timeout/);
    await pause(500);
    assert.deepEqual(await rpc("ping"), {});
    await slow;
    const elapsed = Date.now() - start;
    assert(elapsed >= 29000 && elapsed < 40000);
    assert.equal((await status()).policy, "read");
    await pause(6000);
    assert.deepEqual(await rpc("ping"), {});
    console.log(
      "PASS timeout, second status, discarded late reply, ping",
      elapsed,
    );
  },
}).catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
