const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const { main, guard, serial } = require("./tasks-lab.cjs");
const exe = process.env.TRIM_COVERAGE_EXE;
const identifier = JSON.parse(process.env.TAURI_CONFIG).identifier;
assert.match(identifier, /^store\.chekak\.droidtrim\.diagnostics\d+$/);
assert(require("node:fs").readFileSync(exe).includes(Buffer.from(identifier)));

const text =
  "com.android.egg\r\ncom.android.egg\ncom.android.systemui\nmissing.app";
const expected = {
  selected: ["com.android.egg"],
  skipped: ["com.android.systemui", "missing.app"],
};
function check(report) {
  assert.equal(report.sdk, 36);
  assert(report.profiles.some((u) => u.id === 0 && u.counts[0] > 50));
  assert(report.safe.length > 0);
  assert(report.safe.every((r) => r.length === 7));
  const raw = JSON.stringify(report);
  assert(!raw.includes(serial));
  assert.doesNotMatch(
    raw,
    /com\.android\.|missing\.app|\/data\/|--user|[A-Z]:\\/i,
  );
  assert(report.safe.some((r) => r[1] === "shell pm list packages"));
}
function cli(args) {
  guard();
  return JSON.parse(
    execFileSync(
      exe,
      [
        "--call",
        "files",
        JSON.stringify({ inline: true, ...args }),
        "--allow-tools",
        "files",
      ],
      { encoding: "utf8", timeout: 90000 },
    ),
  );
}
async function run() {
  let report;
  await main({
    names: ["files", "details"],
    async session({ rpc, status }) {
      assert.equal((await status()).policy, "read");
      async function call(name, args) {
        const r = await rpc("tools/call", { name, arguments: args });
        assert.equal(r.isError, false);
        return JSON.parse(r.content[0].text);
      }
      const files = (action, args) =>
        call("files", { action, inline: true, ...args });
      assert.deepEqual(await files("txt", { text }), expected);
      assert.deepEqual(await files("export"), { text: "com.android.egg" });
      await call("details", { package: "com.android.egg", inspect: true });
      report = await files("report");
      check(report);
      assert(report.safe.some((r) => r[1] === "shell dumpsys package"));
      console.log(
        "PASS MCP diagnostics with package inspection",
        report.safe.length,
      );
    },
  });
  const result = cli({ action: "report" });
  check(result);
  assert.deepEqual(result.profiles, report.profiles);
  assert.equal(result.adb, report.adb);
  assert.deepEqual(cli({ action: "txt", text }), expected);
  assert.deepEqual(cli({ action: "export" }), { text: "" });
  console.log(
    "PASS CLI diagnostic parity, protected selection and fresh export",
  );
}
run().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
