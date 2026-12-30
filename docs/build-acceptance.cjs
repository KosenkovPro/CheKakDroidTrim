// Compare the real CLI and MCP responses without any Android target.
const { main } = require("./tasks-lab.cjs");
const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const exe = process.env.TRIM_COVERAGE_EXE;
const output = (file, ...args) =>
  execFileSync(file, args, { encoding: "utf8", timeout: 120000 }).trim();
const guard = () =>
  assert.equal(output("adb", "devices"), "List of devices attached");
const reports = process.argv[2]
  ? JSON.parse(fs.readFileSync(process.argv[2], "utf8"))
  : null;
const report = (run) => ({
  format: 1,
  run,
  commit: "1".repeat(40),
  target: "x86_64-pc-windows-msvc",
  executable: "a".repeat(64),
  files: { "CheKakDroidTrim_demo.msi": run.repeat(64) },
});
const pairs = reports ? reports.pairs : [[report("1"), report("2")]];
assert.equal(pairs.length, reports ? 6 : 1);
main({
  names: ["build_compare", "dex_engines_status"],
  emulatorGuard: guard,
  async session({ rpc }) {
    async function check(name, args) {
      guard();
      const response = await rpc("tools/call", { name, arguments: args });
      assert(!response.isError, response.content[0].text.slice(0, 200));
      const data = JSON.parse(response.content[0].text);
      const cli = JSON.parse(
        output(
          exe,
          "--call",
          name,
          JSON.stringify(args),
          "--access",
          "inspect",
        ),
      );
      assert.deepEqual(cli, data);
      return data;
    }
    const status = await check("dex_engines_status", {});
    assert.equal(status.files.length, 12);
    assert(status.verified && status.files.every((f) => f.valid));
    console.log("PASS engine hashes", status.files.length);
    for (const [a, b] of pairs) {
      const args = { left: JSON.stringify(a), right: JSON.stringify(b) };
      const row = await check("build_compare", args);
      assert.equal(row.target, a.target);
      assert.equal(row.executable.equal, a.executable === b.executable);
      assert.equal(row.files.length, Object.keys(a.files).length);
      for (const f of row.files)
        assert.equal(f.equal, a.files[f.name] === b.files[f.name]);
      console.log(
        "PASS",
        row.target,
        "executable",
        row.executable.equal,
        "files",
        row.files.filter((f) => f.equal).length,
        "/",
        row.files.length,
      );
    }
    const input = JSON.stringify(pairs[0][0]);
    const invalid = await rpc("tools/call", {
      name: "build_compare",
      arguments: { left: input, right: input },
    });
    assert.equal(invalid.isError, true);
  },
}).catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
