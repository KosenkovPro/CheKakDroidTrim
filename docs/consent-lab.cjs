// No dialog is accepted. Run only on an isolated Api36 laboratory emulator.
const { main, guard, serial } = require("./tasks-lab.cjs");
const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const target = { serial, user: 0 };
const pkg = "com.android.egg";
const batch = { ...target, packages: [pkg] };
function inventory() {
  guard();
  const shell = (...args) =>
    execFileSync("adb", ["-s", serial, "shell", ...args], {
      encoding: "utf8",
      timeout: 10000,
    }).trim();
  return [
    shell("cat", "/proc/sys/kernel/random/boot_id"),
    ...["-e", "-d", "-u"].map((flag) =>
      shell("pm", "list", "packages", "-s", flag, "--user", "0")
        .split(/\r?\n/)
        .sort(),
    ),
  ];
}
const cases = [
  ["reboot", { serial }],
  ["backup_apk", batch],
  [
    "archive_transfer",
    { ...target, package: pkg, action: "export", archiveId: "123" },
  ],
  ["policy", null],
];
main({
  names: ["cancel", ...cases.map(([name]) => name)],
  async session({ rpc, status, pause, notifyCancel, lastId }) {
    const initial = await status();
    assert.equal(initial.serial, serial);
    assert.equal(initial.profile, 0);
    assert(!initial.busy && !initial.stale);
    const before = inventory();
    assert(before[1].includes("package:" + pkg));
    for (const [name, args] of cases) {
      guard();
      const request = rpc("tools/call", {
        name,
        arguments: args || {
          serial,
          mode: initial.policy === "expert" ? "safe" : "expert",
        },
      });
      const id = lastId();
      await pause(350);
      assert((await status()).busy, name + " did not wait for consent");
      notifyCancel(id + 100);
      await pause(150);
      assert((await status()).busy, name + " cancelled by a different ID");
      if (name === "reboot" || name === "archive_transfer") notifyCancel(id);
      else {
        const cancel = await rpc("tools/call", {
          name: "cancel",
          arguments: {},
        });
        assert.equal(JSON.parse(cancel.content[0].text).stopRequested, true);
      }
      const result = await request;
      assert.equal(result.isError, true);
      assert.equal(JSON.parse(result.content[0].text), "cancelled");
      const after = await status();
      assert.equal(after.policy, initial.policy);
      assert.equal(after.busy, false);
      assert.equal(after.serial, serial);
      assert.equal(after.profile, 0);
      console.log("PASS", name);
    }
    assert.deepEqual(inventory(), before);
    console.log("PASS unchanged boot ID, access mode and system package lists");
  },
}).catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
