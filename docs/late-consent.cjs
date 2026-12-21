// Only on a disposable Api36 AVD in advanced mode. See TESTING.md for each decision.
const { main, guard, serial } = require("./tasks-lab.cjs");
const { execFileSync } = require("node:child_process");
const assert = require("node:assert/strict");
const pkg = "com.android.egg";
const target = { serial, user: 0, package: pkg };
function shell(...args) {
  guard();
  return execFileSync("adb", ["-s", serial, "shell", ...args], {
    encoding: "utf8",
    timeout: 15000,
  }).trim();
}
function enabled() {
  return (
    shell("pm", "list", "packages", "-e", "--user", "0", pkg) ===
    "package:" + pkg
  );
}
const background = () =>
  shell("cmd", "appops", "get", "--user", "0", pkg, "RUN_ANY_IN_BACKGROUND")
    .split(";")[0]
    .replace(/^No operations\.\r?\nDefault mode: /, "RUN_ANY_IN_BACKGROUND: ");

main({
  names: ["sync", "apply", "privacy_profile", "install_apk", "verify_apk"],
  async session({ rpc, status, pause, lastId, notifyCancel }) {
    const initial = await status();
    assert.equal(initial.serial, serial);
    assert.equal(initial.profile, 0);
    assert.equal(initial.policy, "advanced");
    assert(!initial.stale && !initial.busy && enabled());
    const tool = (name, args) => rpc("tools/call", { name, arguments: args });
    const success = async (request) => {
      const response = await request;
      const result = JSON.parse(response.content[0].text);
      assert(!response.isError, JSON.stringify(result).slice(0, 200));
      return result;
    };
    async function denied(request, automatic = true) {
      const id = lastId();
      if (automatic) {
        for (let i = 0; i < 300; i++) {
          await pause(120);
          const info = await status();
          if (!info.busy) break;
          if (info.awaitingConfirmation) {
            notifyCancel(id);
            break;
          }
        }
      }
      const result = await request;
      assert(result.isError);
      assert.equal(JSON.parse(result.content[0].text), "cancelled");
      assert(!(await status()).awaitingConfirmation);
    }
    const saved = await success(tool("verify_apk", target));
    assert(
      saved.sameBuild &&
        saved.packageMatches &&
        saved.sdkSupported &&
        saved.abiSupported,
    );
    assert(/^\d+$/.test(saved.archiveId));
    console.log("Accept preview only, then reject clear");
    await denied(
      tool("apply", {
        serial,
        user: 0,
        packages: [pkg],
        to: "Disabled",
        clear: true,
      }),
      false,
    );
    assert(enabled());
    console.log("PASS apply cancelled, package enabled");
    const baseline = background();
    const profile = (action) =>
      tool("privacy_profile", { ...target, preset: "background", action });
    console.log("Approve background restriction");
    await success(profile("apply"));
    try {
      const limited = background();
      assert.match(limited, /ignore/);
      await denied(profile("rollback"));
      assert.equal(background(), limited);
      console.log(
        "PASS cancelled rollback, approve a fresh rollback to restore access",
      );
    } finally {
      await success(profile("rollback"));
    }
    assert.equal(background(), baseline);
    console.log("PASS background access restored");
    assert(enabled());
    try {
      assert.equal(
        shell("pm", "uninstall", "-k", "--user", "0", pkg),
        "Success",
      );
      assert(!enabled());
      await success(tool("sync", { serial }));
      await denied(
        tool("install_apk", { ...target, archiveId: saved.archiveId }),
      );
      assert.equal(shell("pm", "list", "packages", "--user", "0", pkg), "");
      console.log("PASS install cancelled before package registration");
    } finally {
      if (!enabled())
        shell("cmd", "package", "install-existing", "--user", "0", pkg);
    }
    assert(enabled());
    await success(tool("sync", { serial }));
    assert(!(await status()).stale);
    console.log("PASS re-registered system package");
  },
}).catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
