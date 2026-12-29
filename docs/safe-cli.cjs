const { execFileSync: run } = require("node:child_process"),
  assert = require("node:assert/strict");
const { guard } = require("./tasks-lab.cjs");
const serial = "emulator-5584",
  pkg = "com.android.egg";
const opts = { encoding: "utf8", timeout: 180000 };
const shell = (...args) =>
  run("adb", ["-s", serial, "shell", ...args], opts).trim();
function call(name, args) {
  guard();
  const result = JSON.parse(
    run(
      process.env.TRIM_COVERAGE_EXE || "target/lab.exe",
      ["--call", name, JSON.stringify({ serial, ...args })],
      opts,
    ),
  );
  console.log(name, result.mode);
  return result;
}
const enabled = () =>
  shell("pm", "list", "packages", "-e", "--user", "0", pkg) ===
  "package:" + pkg;
guard();
assert(enabled());
if (process.env.TRIM_COVERAGE_ID) {
  const fs = require("node:fs");
  const path = require("node:path");
  const id = process.env.TRIM_COVERAGE_ID;
  assert.match(id, /^store\.chekak\.droidtrim\.coveragetest\d+$/);
  assert(fs.readFileSync(process.env.TRIM_COVERAGE_EXE).includes(Buffer.from(id)));
  const root = path.join(process.env.LOCALAPPDATA, id);
  fs.mkdirSync(root);
  const key = require("node:crypto").createHash("sha256").update(serial).digest("hex");
  const mode = path.join(root, "mode-" + key);
  fs.writeFileSync(mode, "safe", { flag: "wx" });
  process.on("exit", () => {
    if (fs.readFileSync(mode, "utf8") === "safe") fs.writeFileSync(mode, "read");
  });
}
const args = { user: 0, packages: [pkg] };
try {
  assert.equal(call("policy", { mode: "safe" }).mode, "safe");
  const v = call("safe_apply", { ...args, to: "Disabled" });
  assert(v.applied && v.snapshot && !enabled());
  const r = call("emergency_restore", { ...args, snapshot: v.snapshot });
  assert(r.recovery.verified && enabled());
  assert.equal(r.recovery.complete, true);
  assert.equal(r.recovery.finalScanError, null);
  assert.equal(r.recovery.health.Ok.verdict, "ok");
  const savedEnabled = r.recovery.items[0].savedEnabled;
  assert([0,1].includes(savedEnabled));
  assert.deepEqual(r.recovery.items, [
    {
      package: pkg,
      verified: true,
      stepVerified: true,
      finalState: "Enabled",
      savedEnabled,
      finalEnabled:savedEnabled,
      enabledSettingVerified:true,
      error: null,
    },
  ]);
  console.log("PASS CLI disable and recover", JSON.stringify(r.recovery.items));
} finally {
  call("policy", { mode: "read" });
}
