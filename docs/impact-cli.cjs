const { execFileSync: run } = require("node:child_process"),
  assert = require("node:assert/strict");
const serial = "emulator-5584",
  opts = { encoding: "utf8", timeout: 120000, maxBuffer: 32 * 1024 * 1024 };
const overlay = "android.auto_generated_characteristics_rro";
for (const [mode, args] of [
  ["predict_impact", { package: overlay }],
  ["simulate_removal", { packages: ["com.android.vending", overlay] }],
  ["validate_plan", { packages: ["com.android.systemui"], to: "Disabled" }],
]) {
  assert.deepEqual(
    run("adb", ["devices"], opts).trim().split(/\r?\n/).slice(1),
    [serial + "\tdevice"],
  );
  for (const [prop, val] of [
    ["ro.boot.qemu.avd_name", "Api36"],
    ["ro.kernel.qemu", "1"],
  ])
    assert.equal(
      run("adb", ["-s", serial, "shell", "getprop", prop], opts).trim(),
      val,
    );
  const report = JSON.parse(
    run(
      process.env.TRIM_COVERAGE_EXE || "target/lab.exe",
      ["--call", mode, JSON.stringify({ serial, user: 0, ...args })],
      opts,
    ),
  );
  assert.equal(report.mode, mode);
  assert(report.readOnly);
  if (mode === "validate_plan") {
    assert.equal(report.verdict, "blocked");
    assert(report.targets[0].blocks.includes("protected"));
  } else {
    assert(
      report.manifestLinks.some(
        (x) =>
          x.from === overlay &&
          x.to === "android" &&
          x.kind === "overlay" &&
          x.split === "base",
      ),
    );
    if (mode === "simulate_removal") {
      assert(report.targets[0].parts.length > 1);
      assert.equal(report.targets[0].features.updates, "possible");
    }
  }
  console.log(
    mode,
    report.verdict,
    report.targets.length,
    report.manifestLinks.map((x) => x.kind),
    "PASS",
  );
}
