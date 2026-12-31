// Local licensed images only. No OEM binaries or raw snapshots leave this AVD lab.
const { main, serial } = require("./tasks-lab.cjs");
const { execFileSync } = require("node:child_process");
const assert = require("node:assert/strict");
const path = require("node:path");
const env = process.env,
  api = env.TRIM_POLESTAR_API;
assert.match(api ?? "", /^(28|29)$/);
assert.match(
  JSON.parse(env.TAURI_CONFIG).identifier,
  /^store\.chekak\.droidtrim\.firmwaretest\d+$/,
);
const output = (file, ...args) =>
  execFileSync(file, args, {
    encoding: "utf8",
    timeout: 120000,
    maxBuffer: 8 << 20,
  }).trim();
const adb = (...args) => output("adb", "-s", serial, ...args);
const sh = (...args) => adb("shell", ...args);
const prop = (key) => sh("getprop", key);
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const name = "Polestar" + api,
  pkg = "com.android.htmlviewer";
function check() {
  assert.deepEqual(output("adb", "devices").split(/\r?\n/).slice(1), [
    serial + "\tdevice",
  ]);
  assert.equal(
    adb("emu", "avd", "path").split(/\r?\n/)[0].trim(),
    path.resolve("target/avd-220", name + ".avd"),
  );
  assert.equal(prop("ro.kernel.qemu"), "1");
  assert.equal(prop("ro.build.version.sdk"), api);
  assert.equal(prop("sys.boot_completed"), "1");
  assert.match(prop("ro.build.fingerprint"), /^Polestar\/.*\/ihu_emulator:/i);
}
function cli(tool, args = {}) {
  check();
  return JSON.parse(
    output(
      env.TRIM_COVERAGE_EXE,
      "--call",
      tool,
      JSON.stringify({ serial, ...args }),
      "--allow-tools",
      tool,
    ),
  );
}
async function run() {
  check();
  if (process.argv[2] === "--counters") {
    const run = cli("performance", {
      action: "record",
      samples: 3,
      intervalMs: 1000,
    });
    assert.equal(run.samples.length, 3);
    for (const row of run.samples) {
      console.log(api, row.metrics, row.missing, row.counterIssues);
      assert(row.metrics.dataFreeMiB > 0);
      assert(row.metrics.availableMiB > 0);
      if (/present:\s*false/i.test(sh("dumpsys", "battery"))) {
        assert.equal(row.batteryStatus, null);
        for (const key of ["batteryPct", "batteryC"]) {
          assert(row.missing.includes(key));
          assert(!Object.hasOwn(row.metrics, key));
        }
      }
    }
    return;
  }
  const user = Number(sh("am", "get-current-user"));
  assert([0, 10].includes(user));
  const options = ["--user", String(user)];
  const state = (flag) =>
    assert.equal(
      sh("pm", "list", "packages", "-s", flag, ...options, pkg),
      "package:" + pkg,
    );
  const set = (on) => {
    check();
    sh("pm", on ? "enable" : "disable-user", ...options, pkg);
    state(on ? "-e" : "-d");
  };
  // Check isolation of the driver profile across mutations and a cold boot.
  assert.equal(user, 10);
  const ownerState = () => {
    const list = flag => sh("pm","list","packages","-s",flag,"--user","0",pkg);
    if (list("-e") === "package:"+pkg) return "Enabled";
    if (list("-d") === "package:"+pkg) return "Disabled";
    throw Error("HTML viewer missing from the owner profile");
  };
  const initialOwner = ownerState();
  const initiallyDisabled = sh("pm","list","packages","-s","-d",...options,pkg)==="package:"+pkg;
  state(initiallyDisabled ? "-d" : "-e");
  const apk = "target/service-fixtures/client.apk";
  if (!sh("pm", "list", "packages", "-u", ...options, "lab.trim.client"))
    assert.match(adb("install", ...options, apk), /Success/);
  const remote = sh("pm", "path", ...options, "lab.trim.client").replace(
    /^package:/,
    "",
  );
  assert.match(remote, /^\/data\/app\/[a-zA-Z0-9._+=/-]+\/base.apk$/);
  assert.equal(
    sh("sha256sum", remote).split(" ")[0],
    require("node:crypto")
      .createHash("sha256")
      .update(require("node:fs").readFileSync(apk))
      .digest("hex"),
  );
  const token = require("node:crypto").randomBytes(8).toString("hex");
  sh(
    "am",
    "start",
    ...options,
    "-n",
    "lab.trim.client/lab.trim.ServiceFixture",
    "--es",
    "query",
    "lab.trim.SOLE",
    "--es",
    "token",
    token,
    "--ez",
    "optional",
    "true",
  );
  await pause(2500);
  assert(
    adb("logcat", "-d", "-s", "TrimBinding:I").includes(token + " fallback"),
  );
  console.log("PASS fixture", api, user);
  const audit = cli("oem_audit");
  console.log(
    "OEM",
    audit.family,
    audit.profiles.map((p) => [p.user, p.complete]),
  );
  require("./check-oem-state.cjs")(audit,check,sh);
  assert.equal(audit.family, "Polestar");
  assert(audit.profiles.some((p) => p.user === user && p.complete));
  function save(expected) {
    assert.equal(ownerState(), initialOwner);
    const file = cli("snapshot", { action: "save" });
    const snap = JSON.parse(require("node:fs").readFileSync(file, "utf8"));
    for (const [id, value] of [[0, initialOwner],[user,expected]]) {
      const row = snap.users.find(p=>p.id===id).packages.find(p=>p.name===pkg);
      assert.equal(row.state,value);
      assert(Number.isInteger(snap.meta.profileGenerations[id]));
    }
    console.log("PASS snapshot", api, initialOwner, expected);
    assert.equal(String(snap.meta.versions[user][pkg]), api);
    assert.match(snap.meta.bootDigest, /^[a-f0-9]{64}$/);
    return path.basename(file);
  }
  try {
    if (initiallyDisabled) set(true);
    set(false);
    const id = save("Disabled");
    check();
    await pause(12000);
    check();
    state("-d");
    adb("reboot");
    await pause(9000);
    adb("wait-for-device");
    for (let i = 0; i < 90; i++) {
      if (
        prop("sys.boot_completed") === "1" &&
        sh("am", "get-current-user") === String(user)
      )
        break;
      await pause(2000);
    }
    check();
    const disabled = sh("pm", "list", "packages", "-s", "-d", ...options, pkg);
    if (disabled === "package:" + pkg) {
      console.log("Controlled reactivation");
      set(true);
    } else {
      state("-e");
      console.log("Enabled on reboot");
    }
    const other = save("Enabled");
    set(false);
    const recovery = save("Disabled");
    const args = { id, other, recovery, user, transition: "unknown" };
    const report = cli("ota_report", args);
    assert.equal(report.transition.bootChanged, true);
    assert.equal(report.profileIdentity, "matched");
    assert(report.reactivated.some((p) => p.package === pkg));
    assert(report.recovery.restored.some((p) => p.package === pkg));
    await main({
      names: ["ota_report", "oem_audit"],
      emulatorGuard: check,
      async session({ rpc }) {
        for (const [name, input, expected] of [
          ["ota_report", args, report],
          ["oem_audit", {}],
        ]) {
          check();
          const reply = await rpc("tools/call", {
            name,
            arguments: { serial, ...input },
          });
          assert(!reply.isError, reply.content[0].text.slice(0, 200));
          const result = JSON.parse(reply.content[0].text);
          if (expected) assert.deepEqual(result, expected);
          else {
            require("./check-oem-state.cjs")(result,check,sh);
            assert.equal(result.family, audit.family);
            assert.deepEqual(result.profiles.map(p=>[p.user,p.complete]),audit.profiles.map(p=>[p.user,p.complete]));
          }
        }
      },
    });
    console.log("PASS MCP CLI", report.transition, report.recovery.status);
  } finally {
    set(!initiallyDisabled);
    // Let PackageManager persist the final package state before a cold stop.
    await pause(12000);
    check();
    state(initiallyDisabled ? "-d" : "-e");
    assert.equal(ownerState(),initialOwner);
  }
}
run().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
