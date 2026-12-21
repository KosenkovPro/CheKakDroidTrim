// Disposable Api36 only. Reboots Android and checks a system app.
const { main, guard, serial } = require("./tasks-lab.cjs");
const { execFileSync } = require("node:child_process");
const assert = require("node:assert/strict");
const pkg = "com.android.egg";
function adb(...args) {
  guard();
  return execFileSync("adb", ["-s", serial, ...args], {
    encoding: "utf8",
    timeout: 30000,
  }).trim();
}
const shell = (...args) => adb("shell", ...args);
const state = () =>
  shell("cmd", "appops", "get", "--user", "0", pkg, "RUN_ANY_IN_BACKGROUND");
const boot = () => shell("cat", "/proc/sys/kernel/random/boot_id");
main({
  names: ["policy", "sync", "privacy_profile"],
  async session({ rpc, pause }) {
    async function tool(name, args) {
      guard();
      const res = await rpc("tools/call", {
        name,
        arguments: { serial, ...args },
      });
      const v = JSON.parse(res.content[0].text);
      if (res.isError) throw Error(String(v));
      return v;
    }
    const run = (action, digest) =>
      tool("privacy_profile", {
        action,
        digest,
        user: 0,
        package: pkg,
        preset: "background",
      });
    const restrict = async () => {
      const before = await run("preview");
      assert.match(before.identity.version, /^\d+$/);
      assert((await run("apply", before.digest)).verified);
      assert.match(state(), /RUN_ANY_IN_BACKGROUND: ignore/);
    };
    assert.match(state(), /allow/);
    await tool("sync");
    await tool("policy", { mode: "read" });
    try {
      await tool("policy", { mode: "advanced" });
      await restrict();
      const id = boot();
      console.log("Restricted, rebooting Api36");
      adb("reboot");
      execFileSync("adb", ["-s", serial, "wait-for-disconnect"], {
        timeout: 30000,
      });
      console.log("ADB disconnected");
      for (let i = 0; i < 120; i++) {
        await pause(1000);
        try {
          guard();
          break;
        } catch {}
      }
      guard();
      assert.notEqual(boot(), id);
      shell("svc", "wifi", "disable");
      shell("svc", "data", "disable");
      assert.match(state(), /RUN_ANY_IN_BACKGROUND: ignore/);
      await tool("sync");
      const restore = await run("preview_rollback");
      assert((await run("rollback", restore.digest)).verified);
      assert.match(state(), /allow/);
      console.log("PASS restored after reboot");
    } finally {
      await tool("policy", { mode: "read" });
      console.log("Read mode");
    }
  },
}).catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
