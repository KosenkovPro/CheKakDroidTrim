const { execFileSync: run } = require("node:child_process"),
  assert = require("node:assert/strict");
const serial = "emulator-5584",
  pkg = "com.android.egg";
const opts = { encoding: "utf8", timeout: 180000 };
const shell = (...args) =>
  run("adb", ["-s", serial, "shell", ...args], opts).trim();
function call(name, args) {
  assert.deepEqual(
    run("adb", ["devices"], opts).trim().split(/\r?\n/).slice(1),
    [serial + "\tdevice"],
  );
  assert.equal(shell("getprop", "ro.kernel.qemu"), "1");
  assert.equal(shell("getprop", "ro.boot.qemu.avd_name"), "Api36");
  const result = JSON.parse(
    run(
      "target/lab.exe",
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
assert(enabled());
const args = { user: 0, packages: [pkg] };
try {
  assert.equal(call("policy", { mode: "safe" }).mode, "safe");
  const v = call("safe_apply", { ...args, to: "Disabled" });
  assert(v.applied && v.snapshot && !enabled());
  const r = call("emergency_restore", { ...args, snapshot: v.snapshot });
  assert(r.recovery.verified && enabled());
  console.log("PASS CLI disable and recover");
} finally {
  call("policy", { mode: "read" });
}
