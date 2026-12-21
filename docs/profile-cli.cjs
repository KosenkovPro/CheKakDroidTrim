const { execFileSync: run } = require("node:child_process"),
  assert = require("node:assert/strict");
const serial = "emulator-5584",
  opts = { encoding: "utf8", timeout: 1200000, maxBuffer: 128 * 1024 * 1024 };
const shell = (...args) =>
  run("adb", ["-s", serial, "shell", ...args], opts).trim();
assert.deepEqual(run("adb", ["devices"], opts).trim().split(/\r?\n/).slice(1), [
  serial + "\tdevice",
]);
assert.equal(shell("getprop", "ro.kernel.qemu"), "1");
assert.equal(shell("getprop", "ro.boot.qemu.avd_name"), "Api36");
assert.equal(shell("getprop", "sys.boot_completed"), "1");
const inventory = new Map(
  shell("pm", "list", "packages", "-s", "--show-versioncode", "--user", "0")
    .split(/\r?\n/)
    .map((x) => x.slice(8).split(" versionCode:")),
);
console.log("expected", inventory.size);
const v = JSON.parse(
  run(
    "target/lab.exe",
    ["--call", "profile_dependencies", JSON.stringify({ serial, user: 0 })],
    opts,
  ),
);
assert(v.full);
console.log(
  "read",
  v.inspected,
  "issues",
  v.issues.length,
  v.issues.slice(0, 8),
);
console.log(
  "matches",
  v.dexLinks.length,
  "manifests",
  v.manifestLinks.length,
  "pm",
  v.pmLinks.length,
);
console.log(
  "DEX",
  v.nodes.reduce((n, x) => n + (x.dexFiles || 0), 0),
  "classes",
  v.nodes.reduce((n, x) => n + (x.classes || 0), 0),
);
console.log("link types", [...new Set(v.manifestLinks.map((x) => x.kind))]);
assert.equal(v.inventory, v.nodes.length);
let parts = 0;
for (const node of v.nodes) {
  if (!inventory.has(node.package)) {
    assert.equal(node.state, "Uninstalled");
    continue;
  }
  const count = shell("pm", "path", "--user", "0", node.package)
    .split(/\r?\n/)
    .filter((x) => x.startsWith("package:")).length;
  assert.equal(node.parts.length, count, node.package);
  assert.equal(String(node.version), inventory.get(node.package), node.package);
  assert.equal(node.parts[0].split, "");
  assert.equal(new Set(node.parts.map((x) => x.split)).size, count);
  assert(node.parts.every((x) => /^[a-f0-9]{64}$/.test(x.sha256)));
  assert(Number.isInteger(node.dexFiles));
  parts += count;
}
assert.equal(v.inspected, inventory.size);
assert(v.manifestLinks.some((x) => x.kind === "overlay"));
assert(v.dexLinks.length > 0);
assert(
  v.dexLinks.every(
    (x) =>
      x.from !== x.to && x.count >= x.examples.length && x.examples.length > 0,
  ),
);
console.log("PASS", parts, "APK parts");
