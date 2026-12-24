// Isolated Windows build on the disposable API 36 emulator. No package changes.
const { main, guard, serial } = require("./tasks-lab.cjs");
const { execFileSync } = require("node:child_process");
const assert = require("node:assert/strict");
const exe = process.env.TRIM_COVERAGE_EXE;
const identifier = JSON.parse(process.env.TAURI_CONFIG).identifier;
assert.match(identifier, /^store\.chekak\.droidtrim\.perftest\d+$/);
assert(require("node:fs").readFileSync(exe).includes(Buffer.from(identifier)));

function cli(action, options = {}) {
  guard();
  return JSON.parse(execFileSync(exe, [
    "--call", "performance", JSON.stringify({ serial, action, ...options }),
    "--allow-tools", "performance", "--access", action === "record" ? "full" : "inspect",
  ], { encoding: "utf8", timeout: 90000 }));
}

async function run() {
  const options = { samples: 2, intervalMs: 1000 };
  const first = cli("record", options);
  const app = cli("record", { ...options, package: "com.android.vending", user: 0 });
  let last;
  const checks = [];
  await main({
    names: ["performance"],
    async session({ rpc, status }) {
      assert.equal((await status()).policy, "read");
      async function perf(action, args = {}, failure = false) {
        guard();
        const reply = await rpc("tools/call", {
          name: "performance", arguments: { serial, action, ...args },
        });
        assert.equal(reply.isError, failure, reply.content[0].text.slice(0, 100));
        if (failure) return;
        const data = JSON.parse(reply.content[0].text);
        if (action !== "record") checks.push({ action, args, data });
        return data;
      }
      last = await perf("record", options);
      const history = await perf("history");
      assert.equal(history.before, first.id);
      assert.deepEqual(history.series.slice(0, 3).map(r => r.comparisonIssue),
        [null, "target", "baseline"]);
      assert.equal(history.series[0].endedAt, last.endedAt);
      const explicit = await perf("history", { before: last.id });
      assert.equal(explicit.series[2].comparisonIssue, "order");
      assert.equal((await perf("history", { before: app.id })).series[0].comparisonIssue, "target");
      await perf("history", { before: "missing" }, true);
      await perf("compare", { before: app.id, id: last.id }, true);
      assert.deepEqual(await perf("show", { id: first.id }), first);
      const comparison = await perf("compare", { before: first.id, id: last.id });
      assert.equal(Object.keys(comparison.delta).length, 10);
    },
  });
  assert.deepEqual(cli("show", { id: last.id }), last);
  for (const { action, args, data } of checks)
    assert.deepEqual(cli(action, args), data);
  console.log("PASS CLI and MCP record, history, show, compare with interleaved app series");
}
run().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
