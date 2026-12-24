// No dialog is accepted. Run only on an isolated Api36 laboratory emulator.
const { main, guard, serial } = require("./tasks-lab.cjs");
const assert = require("node:assert/strict");
const { execFileSync, spawnSync } = require("node:child_process");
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
if (matrix || mode === "read") {
  cases.push(
    ...["all", "disable", "force", "wipe", "expert", "auto", "legacyClear"]
      .map((key) => ["settings", { ...target, key, value: true }]),
  );
}
if (matrix) {
  assert.equal(mode, "advanced");
  cases.push(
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
const presetTest = process.argv.includes("--preset-refusal");
const presetName = "Trim consent " + Date.now();
if (presetTest) {
  assert(!process.argv.includes("--cli"));
  const id = JSON.parse(process.env.TAURI_CONFIG).identifier;
  assert.match(id, /^store\.chekak\.droidtrim\.(?:transfertest|settingstest)\d+$/);
  assert(require("node:fs").readFileSync(process.env.TRIM_COVERAGE_EXE).includes(Buffer.from(id)));
  cases.push(
    ["presets", {...target, action:"save", name:presetName, packages:["com.android.dreams.basic"]}],
    ["presets", {...target, action:"delete", name:presetName}],
  );
}
function checkCli() {
  const exe = process.env.TRIM_COVERAGE_EXE;
  const identifier = JSON.parse(process.env.TAURI_CONFIG).identifier;
  assert.match(identifier, /^store\.chekak\.droidtrim\.settingstest\d+$/);
  assert(require("node:fs").readFileSync(exe).includes(Buffer.from(identifier)));
  function call(name, args, expected = 0) {
    guard();
    const r = spawnSync(exe, ["--call", name, JSON.stringify(args), "--allow-tools", name],
      {encoding: "utf8", timeout: 90000});
    assert.equal(r.status, expected, r.stderr);
    return JSON.parse(r.stdout);
  }
  const first = call("status", {});
  assert.equal(first.policy, "read");
  assert.equal(first.serial, serial);
  assert.equal(first.profile, 0);
  const settings = {key: "expert", value: true};
  assert.equal(call("settings", settings, 1), "Explicit serial required");
  assert.equal(call("settings", {...settings, serial: "OTHER"}, 1), "Device mismatch");
  assert.equal(call("settings", {...settings, serial, user: 10}, 1), "Profile mismatch");
  assert.deepEqual(call("settings", {...target, key: "expert", value: false}), {serial, mode: "read"});
  const last = call("status", {});
  assert.equal(last.policy, first.policy);
  assert.deepEqual(last.settings, first.settings);
  console.log("PASS CLI explicit target, mismatched device and profile, read retained");
}
const pinPlans = process.argv.includes("--pin-plans");
let cliPlan;
if (pinPlans) {
  assert(matrix);
  guard();
  const exe = process.env.TRIM_COVERAGE_EXE;
  const identifier = JSON.parse(process.env.TAURI_CONFIG).identifier;
  assert.match(identifier, /^store\.chekak\.droidtrim\.settingstest\d+$/);
  assert(require("node:fs").readFileSync(exe).includes(Buffer.from(identifier)));
  const args = { ...batch, all: true, to: "Disabled" };
  cliPlan = JSON.parse(execFileSync(exe, [
    "--call", "preview", JSON.stringify(args), "--allow-tools", "preview", "--access", "inspect",
  ], { encoding: "utf8", timeout: 90000 }));
  assert.match(cliPlan.digest, /^[0-9a-f]{64}$/);
  assert.deepEqual(cliPlan.applicable.map(g => g.user).sort(), [0, 10]);
  guard();
  const changed = spawnSync(exe, [
    "--call", "apply", JSON.stringify({ ...args, stop: true, expectedDigest: cliPlan.digest }),
    "--allow-tools", "apply",
  ], { encoding: "utf8", timeout: 90000 });
  assert.equal(changed.status, 1, changed.stderr);
  assert.match(JSON.parse(changed.stdout), /Plan changed|План изменился/);
  console.log("PASS CLI rejects changed stop flag");
}
if (process.argv.includes("--cli")) checkCli();
else main({
  names: ["cancel", ...(pinPlans ? ["preview"] : []), ...new Set(cases.map(([name]) => name))],
  async session({ rpc, status, pause, notifyCancel, lastId }) {
    const initial = await status();
    assert.equal(initial.serial, serial);
    assert.equal(initial.profile, 0);
    assert(!initial.busy && !initial.stale);
    assert.equal(initial.policy, mode);
    const before = inventory();
    assert(before[1].includes("package:" + pkg));
    for (const [arguments_, error] of [
      [{key: "expert", value: false}, null],
      [{key: "expert", value: true}, "Explicit serial required"],
      [{key: "expert", value: true, serial: "OTHER"}, "Device mismatch"],
      [{key: "wipe", value: true, serial, user: 10}, "Profile mismatch"],
    ]) {
      const request = rpc("tools/call", {name: "settings", arguments: arguments_});
      const result = await Promise.race([request, pause(3000).then(() => null)]);
      if (!result) {
        await rpc("tools/call", {name: "cancel", arguments: {}});
        assert.fail("Unexpected settings prompt");
      }
      assert.equal(result.isError, !!error);
      assert.deepEqual(JSON.parse(result.content[0].text), error || {serial, mode});
      const current = await status();
      assert.equal(current.policy, mode);
      assert.deepEqual(current.settings, initial.settings);
    }
    console.log("PASS expert=false retains access, invalid target and implicit escalation rejected");
    async function presets(action, extra = {}) {
      const result = await rpc("tools/call", {
        name: "presets", arguments: {...target, action, ...extra},
      });
      assert(!result.isError, result.content[0].text);
      return JSON.parse(result.content[0].text);
    }
    let saved;
    if (presetTest) {
      guard();
      assert(before[1].includes("package:com.android.dreams.basic"));
      const prior = await presets("list");
      assert(!prior.some(p => p.name === presetName));
      saved = await presets("save", {name:presetName, packages:[pkg]});
      assert.deepEqual(saved.slice(0, -1), prior);
      assert.equal(saved.at(-1).name, presetName);
      assert.deepEqual(saved.at(-1).packages, [pkg]);
      assert.deepEqual(await presets("list"), saved);
    }
    const digests = new Set();
    for (const [name, args] of cases) {
      guard();
      if (pinPlans && name === "apply") {
        const reply = await rpc("tools/call", {name: "preview", arguments: args});
        assert(!reply.isError, reply.content[0].text);
        const plan = JSON.parse(reply.content[0].text);
        assert.match(plan.digest, /^[0-9a-f]{64}$/);
        if (args.all && !args.stop && !args.clear && args.to === "Disabled")
          assert.deepEqual(plan, cliPlan);
        assert(!digests.has(plan.digest));
        digests.add(plan.digest);
        args.expectedDigest = plan.digest;
      }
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
      const expectedStage = {
        apply: args?.clear || args?.to === "Uninstalled" ? "review" : "apply",
        safe_apply: "guardedApply",
        emergency_restore: "emergencyRestore",
        privacy_profile: "privacyApply",
      }[name] || "confirm";
      assert.equal(waiting.confirmationStage, expectedStage, name);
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
      assert.equal(after.confirmationStage, null);
      assert.deepEqual(after.settings, initial.settings);
      assert.equal(after.serial, serial);
      assert.equal(after.profile, 0);
      if (name === "presets") assert.deepEqual(await presets("list"), saved);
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
    if (pinPlans) {
      assert.equal(digests.size, 10);
      console.log("PASS CLI and MCP preview match, ten distinct pinned plans");
    }
    console.log("PASS cancelled", cases.length);
    console.log(
      "PASS unchanged boot ID, settings, access mode, background AppOp and system package lists",
    );
  },
}).catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
