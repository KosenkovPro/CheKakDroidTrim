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

async function longSeries() {
  let series;
  await main({
    names: ["performance"],
    async session({ rpc }) {
      guard();
      const reply = await rpc("tools/call", {
        name: "performance",
        arguments: { serial, action: "record", samples: 120, intervalMs: 1000 },
      });
      assert(!reply.isError, reply.content[0].text.slice(0, 100));
      series = JSON.parse(reply.content[0].text);
      assert.equal(series.samples.length, 120);
      assert.equal(series.count, 120);
      const keys = new Set(series.samples.flatMap(s => Object.keys(s.metrics)));
      let percentiles = 0;
      for (const key of keys) {
        const sorted = series.samples.map(s => s.metrics[key]).filter(Number.isFinite)
          .sort((a, b) => a - b);
        const row = series.summary[key];
        if (!sorted.length) {
          assert.equal(row, undefined);
          continue;
        }
        assert.equal(row.missing, 120 - sorted.length);
        assert.equal(row.count, sorted.length);
        assert.equal(row.p95, sorted.length < 20 ? null : sorted[Math.ceil(sorted.length * 0.95) - 1]);
        if (row.p95 !== null) percentiles++;
      }
      assert(percentiles > 0);
      console.log("PASS 120 samples, independently verified p95 for", percentiles, "metrics");
    },
  });
  guard();
  assert.deepEqual(cli("show", { id: series.id }), series);
  console.log("PASS 120 samples match CLI");
}

async function run() {
  guard();
  if (process.argv.includes("--long-only")) return longSeries();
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
