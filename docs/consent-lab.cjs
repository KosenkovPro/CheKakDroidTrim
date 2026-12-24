// No dialog is accepted. Run only on an isolated Api36 laboratory emulator.
const { main, guard, serial } = require("./tasks-lab.cjs");
const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const matrix = process.argv.includes("--matrix");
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
  const secondary = matrix ? ["-e", "-d", "-u"].map((flag) =>
    shell("pm", "list", "packages", "-s", flag, "--user", "10")
      .split(/\r?\n/).sort()) : [];
  if (matrix) assert(secondary[0].includes("package:" + pkg));
  return [
    shell("cat", "/proc/sys/kernel/random/boot_id"),
    ...["-e", "-d", "-u"].map((flag) =>
      shell("pm", "list", "packages", "-s", flag, "--user", "0")
        .split(/\r?\n/)
        .sort(),
    ),
    shell(
      "cmd",
      "appops",
      "get",
      "--user",
      "0",
      pkg,
      "RUN_ANY_IN_BACKGROUND",
    ).split(";")[0],
    ...secondary,
  ];
}
const mode = process.argv.includes("--advanced")
  ? "advanced"
  : process.argv.includes("--safe")
    ? "safe"
    : "read";
const cases = [
  ["reboot", { serial }],
  ["backup_apk", batch],
  [
    "archive_transfer",
    { ...target, package: pkg, action: "export", archiveId: "123" },
  ],
  ["archive_transfer", { ...target, package: pkg, action: "import" }],
  ["settings", { key: "manual", value: true }],
  ["settings", { key: "archive", value: false }],
  ["files", { action: "path" }],
  ["policy", null],
  ...(mode !== "read"
    ? [
        ["safe_apply", { ...batch, to: "Disabled" }],
        ["emergency_restore", { ...batch, snapshot: "123-test.json" }],
        ["apply", { ...batch, to: "Disabled" }],
      ]
    : []),
  ...(mode === "advanced"
    ? [
        ["safe_apply", { ...batch, to: "Uninstalled" }],
        [
          "privacy_profile",
          { ...target, package: pkg, preset: "background", action: "apply" },
        ],
        ["apply", { ...batch, to: "Disabled", clear: true }],
      ]
    : []),
];
if (matrix) {
  assert.equal(mode, "advanced");
  cases.push(
    ...["all", "disable", "force", "wipe", "expert", "auto", "legacyClear"]
      .map((key) => ["settings", { key, value: true }]),
    ...["pair", "disconnect", "connect"].map((action) => ["wireless", {
      action, addr:"localhost:1", ...(action === "pair" ? {pin:"123456"} : {}),
    }]),
    ["policy", {serial, mode:"safe"}],
    ["apply", {...batch, to:"Disabled", stop:true}],
    ["apply", {...batch, to:"Disabled", stop:true, clear:true}],
    ["apply", {...batch, to:"Uninstalled"}],
    ...[false, true].flatMap((stop) => [false, true].map((clear) =>
      ["apply", {...batch, to:"Disabled", all:true, stop, clear}])),
    ["apply", {...batch, to:"Uninstalled", all:true}],
  );
}
main({
  names: ["cancel", ...new Set(cases.map(([name]) => name))],
  async session({ rpc, status, pause, notifyCancel, lastId }) {
    const initial = await status();
    assert.equal(initial.serial, serial);
    assert.equal(initial.profile, 0);
    assert(!initial.busy && !initial.stale);
    assert.equal(initial.policy, mode);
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
      const deadline = Date.now() + 15000;
      let waiting;
      do {
        await pause(100);
        waiting = await status();
        if (!waiting.busy && !waiting.awaitingConfirmation)
          assert.fail(
            name +
              " ended before consent " +
              JSON.stringify(await request).slice(0, 250),
          );
      } while (!waiting.awaitingConfirmation && Date.now() < deadline);
      assert(
        waiting.busy && waiting.awaitingConfirmation,
        name + " did not wait for consent",
      );
      notifyCancel(id + 100);
      await pause(150);
      assert(
        (await status()).awaitingConfirmation,
        name + " cancelled by a different ID",
      );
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
      assert.equal(after.awaitingConfirmation, false);
      assert.deepEqual(after.settings, initial.settings);
      assert.equal(after.serial, serial);
      assert.equal(after.profile, 0);
      console.log(
        "PASS",
        name,
        args?.key || args?.action || args?.to || "",
        args?.clear ? "clear" : "",
        args?.stop ? "stop" : "",
        args?.all ? "all" : "",
        args?.mode || "",
      );
    }
    assert.deepEqual(inventory(), before);
    console.log("PASS cancelled", cases.length);
    console.log(
      "PASS unchanged boot ID, settings, access mode, background AppOp and system package lists",
    );
  },
}).catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
