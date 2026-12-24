// Live WebView on the disposable Api36 only. Select Next once per plan.
// The MCP client cancels each subsequent warning. Do not approve any writes.
const { main, guard, serial } = require("./tasks-lab.cjs");
const { execFileSync } = require("node:child_process");
const assert = require("node:assert/strict");
const exe = process.env.TRIM_COVERAGE_EXE;
const identifier = JSON.parse(process.env.TAURI_CONFIG).identifier;
assert.match(identifier, /^store\.chekak\.droidtrim\.settingstest\d+$/);
assert(require("node:fs").readFileSync(exe).includes(Buffer.from(identifier)));
const pkg = "com.android.egg";
const args = { serial, user: 0, packages: [pkg] };
function inventory() {
  guard();
  const shell = (...params) => execFileSync("adb", ["-s", serial, "shell", ...params],
    { timeout: 10000, encoding: "utf8" }).trim();
  const packages = ["-e", "-d", "-u"].map(option =>
    shell("pm", "list", "packages", "-s", option, "--user", "0").split(/\r?\n/).sort());
  assert(packages[0].includes("package:" + pkg));
  return [shell("cat", "/proc/sys/kernel/random/boot_id"), ...packages];
}
main({
  names: ["preview", "apply", "snapshot", "history"],
  async session({ rpc, status, lastId, notifyCancel, pause }) {
    const initial = await status();
    assert.equal(initial.serial, serial);
    assert.equal(initial.profile, 0);
    assert.equal(initial.policy, "advanced");
    assert(!initial.stale && !initial.busy);
    assert.equal(initial.confirmationStage, null);
    const tool = (name, args) => rpc("tools/call", {name, arguments: args});
    async function read(name, args) {
      const reply = await tool(name, args);
      assert.equal(reply.isError, false, reply.content[0].text.slice(0, 100));
      return JSON.parse(reply.content[0].text);
    }
    const before = inventory();
    const snapshots = await read("snapshot", { serial, action: "list" });
    async function recent(previous) {
      const entries = await read("history", { limit: 500 });
      if (!previous) return entries[0];
      const index = entries.findIndex(e => e.id === previous.id && e.time === previous.time &&
        e.entry.stage === previous.entry.stage);
      assert(index > 0, "Missing or truncated operation log");
      const commands = entries.slice(0, index).map(({ entry }) => {
        assert(!entry.goal && !entry.batch);
        assert.match(entry.stage, /^(devices -l$|shell (am get-current-user|cmd (activity help|package (help|resolve-activity)|role get-role-holders)|dumpsys user|getprop |pm (help|list )|settings --user \d+ get ))/);
        return entry.stage;
      });
      return commands.sort();
    }
    for (const [stage, change] of [
      ["remove", { to: "Uninstalled" }],
      ["clear", { to: "Disabled", clear: true }],
    ]) {
      guard();
      const request = { ...args, ...change };
      const start = await recent();
      const plan = await read("preview", request);
      const commands = await recent(start);
      const marker = await recent();
      assert.equal(plan.applicable.length, 1);
      assert.match(plan.digest, /^[0-9a-f]{64}$/);
      const pending = tool("apply", { ...request, expectedDigest: plan.digest });
      const id = lastId();
      let reviewed = false, cancelled = false;
      try {
        const deadline = Date.now() + 180000;
        while (Date.now() < deadline) {
          await pause(150);
          const info = await status();
          assert(info.busy);
          if (!info.awaitingConfirmation) continue;
          if (info.confirmationStage === "review") {
            if (!reviewed) console.log("Review", stage, plan.digest, "Next only");
            reviewed = true;
            continue;
          }
          notifyCancel(id);
          cancelled = true;
          assert(reviewed);
          assert.equal(info.confirmationStage, stage);
          break;
        }
      } finally {
        if (!cancelled) notifyCancel(id);
      }
      const reply = await pending;
      assert(cancelled && reply.isError);
      assert.equal(JSON.parse(reply.content[0].text), "cancelled");
      const done = await status();
      assert(!done.busy && !done.awaitingConfirmation && !done.stale);
      assert.equal(done.confirmationStage, null);
      assert.deepEqual(inventory(), before);
      assert.deepEqual(await read("snapshot", { serial, action: "list" }), snapshots);
      assert.deepEqual(await recent(marker), commands);
      console.log("PASS review then cancel", stage, "unchanged boot, package lists, snapshots,", commands.length, "read-only log entries matching preview");
    }
  },
}).catch(error => {
  console.error(error);
  process.exitCode = 1;
});
