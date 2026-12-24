// Disposable Api36 only. Disable EasterEgg temporarily, never approve an app write.
const { main, guard, serial } = require("./tasks-lab.cjs");
const { execFileSync } = require("node:child_process");
const { basename } = require("node:path");
const assert = require("node:assert/strict");
const exe = process.env.TRIM_COVERAGE_EXE;
const id = JSON.parse(process.env.TAURI_CONFIG).identifier;
assert.match(id, /^store\.chekak\.droidtrim\.selecttest\d+$/);
assert(require("node:fs").readFileSync(exe).includes(Buffer.from(id)));
const pkg = "com.android.egg";
function shell(...args) {
  guard();
  return execFileSync("adb", ["-s", serial, "shell", ...args], {
    encoding: "utf8",
    timeout: 15000,
  }).trim();
}
function state(flag) {
  return (
    shell("pm", "list", "packages", flag, "--user", "0", pkg) ===
    "package:" + pkg
  );
}
function cli(name, args) {
  guard();
  return JSON.parse(
    execFileSync(exe, ["--call", name, JSON.stringify(args)], {
      encoding: "utf8",
      timeout: 90000,
    }),
  );
}
async function check() {
  assert.equal(shell("am", "get-current-user"), "0");
  assert(state("-e"));
  const boot = shell("cat", "/proc/sys/kernel/random/boot_id");
  const snapshot = basename(cli("snapshot", { serial, action: "save" }));
  const args = {
    serial,
    user: 0,
    packages: [pkg],
    snapshot,
    action: "preview",
  };
  const before = cli("restore_selected", args);
  assert.deepEqual(before.unchanged, [pkg]);
  assert.match(before.digest, /^[a-f0-9]{64}$/);
  try {
    shell("pm", "disable-user", "--user", "0", pkg);
    assert(state("-d"));
    const preview = cli("restore_selected", args);
    assert.notEqual(before.digest, preview.digest);
    assert.equal(preview.goals[0].from, "Disabled");
    assert.equal(preview.goals[0].to, "Enabled");
    await main({
      names: ["restore_selected"],
      async session({ rpc, status }) {
        assert.equal((await status()).policy, "read");
        const call = (expectedDigest) =>
          rpc("tools/call", {
            name: "restore_selected",
            arguments: { ...args, expectedDigest },
          });
        const stale = await call(before.digest);
        assert(stale.isError);
        assert.match(stale.content[0].text, /Plan changed|План изменился/);
        const live = await call(preview.digest);
        assert(!live.isError, live.content[0].text);
        const result = JSON.parse(live.content[0].text);
        for (const key of [
          "digest",
          "goals",
          "applicable",
          "profileIdentity",
          "blocked",
        ])
          assert.deepEqual(result[key], preview[key], key);
        assert.equal((await status()).awaitingConfirmation, false);
        assert(state("-d"));
      },
    });
  } finally {
    assert.equal(shell("cat", "/proc/sys/kernel/random/boot_id"), boot);
    if (state("-d")) shell("pm", "enable", "--user", "0", pkg);
    assert(state("-e"));
  }
  const restored = cli("restore_selected", {
    ...args,
    expectedDigest: before.digest,
  });
  assert.deepEqual(restored.unchanged, [pkg]);
  console.log(
    "PASS selective restore CLI/MCP digest, stale refusal, original Enabled state",
  );
}
check().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
