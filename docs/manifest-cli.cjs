const { execFileSync: run } = require("node:child_process");
const assert = require("node:assert/strict");
const fs = require("node:fs"),
  os = require("node:os"),
  path = require("node:path");
const serial = "emulator-5584",
  pkg = "com.android.vending";
const opt = { encoding: "utf8", timeout: 120000, maxBuffer: 32 * 1024 * 1024 };
const adb = (...args) => run("adb", ["-s", serial, ...args], opt).trim();
function guard() {
  assert.deepEqual(
    run("adb", ["devices"], opt).trim().split(/\r?\n/).slice(1),
    [serial + "\tdevice"],
  );
  assert.equal(adb("shell", "getprop", "ro.boot.qemu.avd_name"), "Api36");
  assert.equal(adb("shell", "getprop", "ro.kernel.qemu"), "1");
}
guard();
const build = path.join(
  process.env.ANDROID_HOME ||
    path.join(process.env.LOCALAPPDATA, "Android/Sdk"),
  "build-tools",
);
const aapt = fs
  .readdirSync(build)
  .sort()
  .map((v) => path.join(build, v, "aapt.exe"))
  .filter((x) => fs.existsSync(x))
  .at(-1);
const apks = adb("shell", "pm", "path", "--user", "0", pkg)
  .split(/\r?\n/)
  .map((x) => x.slice(8));
assert(apks.length > 1);
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "trim-axml-"));
const expected = [];
try {
  for (const [i, remote] of apks.entries()) {
    assert(remote.startsWith("/") && remote.endsWith(".apk"));
    const file = path.join(temp, i + ".apk");
    adb("pull", remote, file);
    const tree = run(
      aapt,
      ["dump", "xmltree", file, "AndroidManifest.xml"],
      opt,
    );
    const tags = [...tree.matchAll(/^\s*E: ([\w:-]+)/gm)].map((x) =>
      x[1].replace(/^dist:/, "{http://schemas.android.com/apk/distribution}"),
    );
    assert.equal(tags[0], "manifest");
    expected.push(tags);
  }
} finally {
  fs.rmSync(temp, { recursive: true, force: true });
}
for (const mode of ["apk_manifest", "apk_components"]) {
  guard();
  const v = JSON.parse(
    run(
      process.env.TRIM_COVERAGE_EXE || "target/lab.exe",
      ["--call", mode, JSON.stringify({ serial, user: 0, package: pkg })],
      opt,
    ),
  );
  assert.equal(v.mode, mode);
  assert.equal(v.parts.length, expected.length);
  for (const [i, part] of v.parts.entries()) {
    if (mode === "apk_manifest") {
      const visit = (e) => [e.tag, ...(e.children || []).flatMap(visit)];
      assert.deepEqual(visit(part.manifest), expected[i]);
    } else {
      const tags = expected[i].filter((t) =>
        [
          "activity",
          "receiver",
          "service",
          "activity-alias",
          "provider",
        ].includes(t),
      );
      // Providers in queries are declarations, not application components.
      const queries = part.declarations
        .filter((x) => x.tag === "queries")
        .flatMap((x) => x.children || [])
        .filter((x) => x.tag === "provider").length;
      assert.equal(part.components.length, tags.length - queries);
      assert.equal(
        part.components.filter((x) => x.kind === "provider").length,
        tags.filter((x) => x === "provider").length - queries,
      );
      assert.equal(
        part.components.flatMap((x) => x.filters).length,
        expected[i].filter((t) => t === "intent-filter").length,
      );
    }
  }
  console.log(
    mode,
    "PASS",
    v.parts.length,
    "APKs",
    expected.flat().length,
    "XML elements",
  );
}
