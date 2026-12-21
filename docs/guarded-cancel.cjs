// Isolated Api36 only. Accept the first disable prompt manually. Never accept removal.
const { main, guard, serial } = require("./tasks-lab.cjs");
const { execFileSync } = require("node:child_process");
const assert = require("node:assert/strict");
const pkg = "com.android.egg";
function state() {
  guard();
  return ["-e", "-d", "-u"].map((flag) =>
    execFileSync(
      "adb",
      [
        "-s",
        serial,
        "shell",
        "pm",
        "list",
        "packages",
        "-s",
        flag,
        "--user",
        "0",
      ],
      { encoding: "utf8", timeout: 10000 },
    )
      .trim()
      .split(/\r?\n/)
      .sort(),
  );
}

main({
  names: ["safe_apply", "sync"],
  async session({ rpc, status, pause, lastId, notifyCancel }) {
    const initial = await status();
    assert.equal(initial.serial, serial);
    assert.equal(initial.profile, 0);
    assert.equal(initial.policy, "advanced");
    assert(!initial.busy && !initial.stale);
    const before = state();
    assert(before[0].includes("package:" + pkg));
    const pending = rpc("tools/call", {
      name: "safe_apply",
      arguments: { serial, user: 0, packages: [pkg], to: "Uninstalled" },
    });
    const id = lastId();
    async function waitForDialog(open) {
      const deadline = Date.now() + 120000;
      do {
        await pause(150);
        const info = await status();
        assert(info.busy && info.serial === serial && info.profile === 0);
        if (info.awaitingConfirmation === open) return;
      } while (Date.now() < deadline);
      throw Error("Confirmation transition timed out");
    }
    try {
      await waitForDialog(true);
      console.log("Awaiting local permission to disable com.android.egg only");
      await waitForDialog(false);
      await waitForDialog(true);
      assert(state()[1].includes("package:" + pkg));
      console.log("Disabled, cancelling before removal");
    } finally {
      notifyCancel(id);
    }
    const result = await pending;
    const report = JSON.parse(result.content[0].text);
    assert(!result.isError, JSON.stringify(report).slice(0, 200));
    assert.equal(report.applied, false);
    assert.deepEqual(
      report.steps.map((x) => [x.package, x.to]),
      [[pkg, "Disabled"]],
    );
    assert(report.error);
    assert(
      report.recovery?.verified && report.recovery.complete,
      JSON.stringify(report.recovery),
    );
    assert.equal(report.recovery.items[0].finalState, "Enabled");
    assert.deepEqual(state(), before);
    console.log("PASS automatic rollback", report.error, report.recovery.items);
    const sync = await rpc("tools/call", {
      name: "sync",
      arguments: { serial },
    });
    assert(!sync.isError);
    const final = await status();
    assert(!final.busy && !final.stale && !final.awaitingConfirmation);
  },
}).catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
