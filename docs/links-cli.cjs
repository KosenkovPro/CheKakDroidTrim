const { execFileSync: run } = require("node:child_process"),
  assert = require("node:assert/strict");
const serial = "emulator-5584";
const opts = { encoding: "utf8", timeout: 90000 };
for (const [mode, root, expected] of [
  ["dependency_tree", "android.auto_generated_characteristics_rro", "android"],
  ["dependency_paths", "android", "android.auto_generated_characteristics_rro"],
]) {
  assert.deepEqual(
    run("adb", ["devices"], opts).trim().split(/\r?\n/).slice(1),
    [serial + "\tdevice"],
  );
  assert.equal(
    run(
      "adb",
      ["-s", serial, "shell", "getprop", "ro.boot.qemu.avd_name"],
      opts,
    ).trim(),
    "Api36",
  );
  require("./tasks-lab.cjs").guard();
  const v = JSON.parse(
    run(
      process.env.TRIM_COVERAGE_EXE || "target/lab.exe",
      ["--call", mode, JSON.stringify({ serial, user: 0, package: root })],
      opts,
    ),
  );
  assert.equal(v.mode, mode);
  assert(v.nodes.some((x) => x.id === expected && x.distance === 1));
  console.log(mode, v.nodes.length, "PASS");
}
