// Launch only against the disposable Api36 instance prepared as described in TESTING.md.
const { spawn, execFileSync } = require("node:child_process");
const assert = require("node:assert/strict");
const recoveryOnly = process.argv.includes("--recovery-only");
const rebootOnly = process.argv.includes("--reboot-only");
const installOnly = process.argv.includes("--install-only");
const isolatedOwner = recoveryOnly || rebootOnly || installOnly;
if (isolatedOwner) {
  assert.equal(process.argv.length, 3);
  assert.equal(process.env.TRIM_FULL_TEST, "emulator-5584");
}
const safeOnly = process.argv.includes("--safe-only");
const healthOnly = process.argv.includes("--health-only");
const serial = healthOnly
    ? process.env.TRIM_HEALTH_SERIAL || "emulator-5584"
    : "emulator-5584",
  pkg = "com.android.egg";
const adb = (...args) =>
  execFileSync("adb", ["-s", serial, "shell", ...args], {
    encoding: "utf8",
  }).trim();
function guard() {
  if (healthOnly) {
    const avds = new Map([
      ["emulator-5584", "Api36"],
      ["emulator-5586", "Medium_Phone"],
      ["emulator-5590", "Pixel_7"],
    ]);
    assert(avds.has(serial));
    assert.equal(
      execFileSync("adb", ["-s", serial, "emu", "avd", "name"], {
        encoding: "utf8",
      })
        .split(/\r?\n/)[0]
        .trim(),
      avds.get(serial),
    );
  } else assert.equal(adb("getprop", "ro.boot.qemu.avd_name"), "Api36");
  assert.equal(adb("getprop", "ro.kernel.qemu"), "1");
  if (
    isolatedOwner ||
    process.argv.includes("--desktop-only") ||
    process.argv.includes("--stub-hints-only") ||
    process.argv.includes("--privacy-profiles-only") ||
    process.argv.includes("--reactivation-only") ||
    process.argv.includes("--list-only") ||
    process.argv.includes("--compare-only") ||
    process.argv.includes("--performance-only") ||
    process.argv.includes("--privacy-only") ||
    process.argv.includes("--kit-only") ||
    process.argv.includes("--restore-only") ||
    process.argv.includes("--archive-only") ||
    process.argv.includes("--oem-only") ||
    process.argv.includes("--plan-only") ||
    process.argv.includes("--engines-only") ||
    process.argv.includes("--library-only") ||
    process.argv.includes("--apk-view-only") ||
    process.argv.includes("--dex-index-only") ||
    process.argv.includes("--profile-links-only") ||
    safeOnly ||
    healthOnly ||
    process.argv.includes("--impact-only") ||
    process.argv.includes("--links-only") ||
    process.argv.includes("--manifest-only")
  ) {
    assert.equal(adb("getprop", "sys.boot_completed"), "1");
    if (isolatedOwner) {
      assert.equal(adb("getprop", "ro.build.version.sdk"), "36");
      assert.equal(adb("am", "get-current-user"), "0");
      const users = adb("pm", "list", "users");
      assert.equal(users.match(/UserInfo[{]/g)?.length, 2);
      assert.match(users, /UserInfo\{10:TrimPrivacy:/);
      assert.match(
        adb("dumpsys", "package", pkg),
        /User 10: .*installed=true .*enabled=0\b/,
      );
    }
    assert.deepEqual(
      execFileSync("adb", ["devices"], { encoding: "utf8" })
        .trim()
        .split(/\r?\n/)
        .slice(1),
      [serial + "\tdevice"],
    );
    return;
  }
  assert.deepEqual(
    execFileSync("adb", ["devices"], { encoding: "utf8" })
      .trim().split(/\r?\n/).slice(1).sort(),
    [serial + "\tdevice", "emulator-5588\tdevice"],
  );
  for (const id of [serial, "emulator-5588"]) {
    for (const [prop, expected] of [
      ["ro.kernel.qemu", "1"],
      ["ro.boot.qemu.avd_name", "Api36"],
      ["ro.build.version.sdk", "36"],
      ["sys.boot_completed", "1"],
    ])
      assert.equal(execFileSync("adb", ["-s", id, "shell", "getprop", prop], {
        encoding: "utf8", timeout: 10000,
      }).trim(), expected);
  }
  if (process.argv.length === 3 && process.argv[2] === "--twins-only") return;
  assert.match(adb("pm", "list", "users"), /UserInfo\{10:TrimLab:/);
}
guard();
const exe = process.env.TRIM_COVERAGE_EXE || "target/lab.exe";
const hostedInstall = process.env.TRIM_HOSTED_INSTALL === "1";
if (hostedInstall) {
  assert(installOnly && process.platform === "linux");
  assert.equal(process.env.GITHUB_ACTIONS, "true");
  assert.equal(process.env.RUNNER_ENVIRONMENT, "github-hosted");
  assert.equal(exe, "/usr/bin/CheKakDroidTrim");
  const path = require("node:path");
  assert.equal(path.dirname(process.env.XDG_DATA_HOME), process.env.RUNNER_TEMP);
  assert.match(path.basename(process.env.XDG_DATA_HOME), /^trim-install\.[A-Za-z0-9]{8}$/);
}
// Optional fresh fixture for the full run. Test policy escalation
// separately. Keep every operation's local confirmation in this run.
const fresh = process.env.TRIM_FULL_TEST !== undefined;
if (fresh) {
  const fs = require("node:fs");
  const path = require("node:path");
  if (!hostedInstall) assert.equal(process.platform, "win32");
  assert.equal(process.argv.length, isolatedOwner ? 3 : 2);
  assert.equal(process.env.TRIM_FULL_TEST, serial);
  const id = hostedInstall ? "store.chekak.droidtrim" : JSON.parse(process.env.TAURI_CONFIG).identifier;
  if (!hostedInstall) {
    assert.match(id, /^store\.chekak\.droidtrim\.fulltest\d+$/);
    assert(fs.readFileSync(exe).includes(Buffer.from(id)));
  }
  const root = path.join(hostedInstall ? process.env.XDG_DATA_HOME : process.env.LOCALAPPDATA, id);
  fs.mkdirSync(root);
  const key = require("node:crypto").createHash("sha256").update(serial).digest("hex");
  const mode = path.join(root, "mode-" + key);
  fs.writeFileSync(mode, "advanced", { flag: "wx" });
  process.on("exit", () => {
    if (fs.readFileSync(mode, "utf8") === "advanced") fs.writeFileSync(mode, "read");
  });
  console.log("Fresh fixture, advanced preset. Policy upgrades excluded.");
}
const app = spawn(exe, ["--mcp"], {
  stdio: ["pipe", "pipe", "inherit"],
});
const reader = require("node:readline").createInterface({ input: app.stdout });
let seq = 0,
  pending = new Map(),
  passed = new Set();
reader.on("line", (line) => {
  const v = JSON.parse(line),
    p = pending.get(v.id);
  if (!p) return;
  pending.delete(v.id);
  if (v.error || v.result.isError)
    p.reject(Error(v.error?.message || v.result.content[0].text));
  else
    p.resolve(
      v.result.content ? JSON.parse(v.result.content[0].text) : v.result,
    );
});
function call(method, params) {
  return new Promise((resolve, reject) => {
    if (!app.stdin.writable || app.exitCode !== null)
      return reject(Error("MCP process ended"));
    let id = ++seq;
    pending.set(id, { resolve, reject });
    app.stdin.write(
      JSON.stringify({ jsonrpc: "2.0", method, id, params }) + "\n",
    );
  });
}
async function tool(name, args = {}) {
  if (
    [
      "apply",
      "install_apk",
      "reboot",
      "snapshot",
      "policy",
      "safe_apply",
      "emergency_restore",
      "privacy_profile",
      "restore_selected",
    ].includes(name) || (name === "rollback" && args.action === "apply")
  ) {
    guard();
    assert.equal(args.serial, serial);
  }
  console.log(">", name, args.action || args.target || "");
  let result = await call("tools/call", { name, arguments: args });
  passed.add(name);
  console.log("OK", name, args.action || args.target || "");
  return result;
}
const watchdog = setTimeout(() => {
  console.error("timeout");
  app.stdin.end();
  process.exitCode = 1;
}, 1200000);
let peerReport;
app.on("close", (code) => {
  clearTimeout(watchdog);
  if (code !== 0 || pending.size) process.exitCode = 1;
  for (const { reject } of pending.values()) reject(Error("MCP process ended"));
  pending.clear();
  if (peerReport && !process.exitCode) {
    guard();
    const cli = execFileSync(exe, ["--call", "compare_devices", JSON.stringify(peerReport.arg)], {
      encoding: "utf8", timeout: 120000, maxBuffer: 8 * 1024 * 1024,
    });
    assert.deepEqual(JSON.parse(cli), peerReport.data);
    console.log("PASS CLI and MCP profile reports match");
  }
});
async function checkLibrary(run) {
  const base = { serial, user: 0, package: pkg, run };
  const report = await tool("dex_quality_report", base);
  const list = await tool("dex_sources", { ...base, remaining: true });
  assert.equal(report.total, list.quality.remainingFiles);
  assert.equal(report.initialIssues, list.issueFiles);
  const first = await tool("dex_search", { ...base, query: "package " });
  assert.equal(first.hits.length, 50);
  const second = await tool("dex_search", {
    ...base,
    query: "package ",
    offset: first.next,
  });
  assert(second.hits.length && first.hits.at(-1).index < second.hits[0].index);
  const { index, offset, variant } = first.hits[0];
  const file = await tool("dex_sources", { ...base, index, offset, variant });
  assert(file.source.startsWith("package "));
  const zip = await tool("dex_export", { ...base, index, variant });
  assert.equal(zip.entries, 1);
  assert.equal(zip.sourceBytes, file.bytes);
  const all = await tool("dex_export", { ...base, variant: "all" });
  assert(all.entries >= report.javaFiles);
  const hash = require("node:crypto")
    .createHash("sha256")
    .update(require("node:fs").readFileSync(all.path))
    .digest("hex");
  assert.equal(all.sha256, hash);
  await assert.rejects(
    tool("dex_export", { ...base, run: "../" }),
    /Invalid run/,
  );
  await assert.rejects(
    tool("dex_export", { ...base, path: "outside.zip" }),
    /Invalid arguments/,
  );
  console.log(
    "PASS library",
    report.javaFiles,
    report.total,
    all.entries,
    all.bytes,
  );
}
async function verifyBackup(result) {
  console.log(result[0].error || result[0].files);
  assert(result[0].files.length);
  const generations = await tool("archive_versions", {
    serial,
    user: 0,
    package: pkg,
  });
  assert.equal(generations.versions[0].archiveId, result[0].archiveId);
  console.log("Select the APK files from the lab backup for", pkg);
  const inspected = await tool("inspect_archive");
  assert.equal(inspected.package, pkg);
  assert.deepEqual(
    inspected.files.map((file) => file.sha256).sort(),
    result[0].files.map((file) => file.sha256).sort(),
  );
  const transferTarget = { serial, user: 0, package: pkg };
  const exported = await tool("archive_transfer", {
    ...transferTarget,
    action: "export",
    archiveId: result[0].archiveId,
  });
  const imported = await tool("archive_transfer", {
    ...transferTarget,
    action: "import",
    transferId: exported.transferId,
  });
  assert.deepEqual(imported.files, result[0].files);
  assert.deepEqual(imported.verification, exported.verification);
  assert.notEqual(imported.archiveId, result[0].archiveId);
}

async function verifyRecovery(target) {
  guard();
  const guarded = await tool("safe_apply", {
    serial,
    user: 0,
    packages: [pkg],
    to: "Disabled",
  });
  assert(guarded.applied);
  assert.equal(guarded.kit.manifest.snapshot, guarded.snapshot);
  assert.deepEqual(
    (
      await tool("recovery_kit", {
        serial,
        user: 0,
        packages: [pkg],
        snapshot: guarded.snapshot,
      })
    ).sha256,
    guarded.kit.sha256,
  );
  assert(
    (
      await tool("emergency_restore", {
        serial,
        user: 0,
        packages: [pkg],
        snapshot: guarded.snapshot,
      })
    ).recovery.verified,
  );
  if (!fresh) await tool("policy", { mode: "advanced", serial });
  assert.equal(
    (await tool("apply", { ...target, all: false, to: "Uninstalled" })).counts
      .verified,
    1,
  );
  const install = await tool("install_apk", { serial, user: 0, package: pkg });
  assert(install.installed.includes("Success"));
  assert(adb("pm", "list", "packages", "-e", "--user", "0", pkg).includes(pkg));
  const after = await tool("reboot", { serial });
  assert.equal(after.serial, serial);
  assert(!after.stale);
  assert.equal(after.profiles.length, 2);
  await tool("policy", { mode: "read", serial });
}

// In CI, a separate desktop client exercises the same visible controls as a
// local reviewer. No approval messages, test hooks or changes to the app.
async function reviewedCall(name, args, verified = {}, refuse = false, changeSecond = false) {
  if (!hostedInstall) return tool(name,args);
  const review = name === "apply" && (args.clear || args.to === "Uninstalled");
  const request = tool(name,args);
  let settled = false;
  request.then(() => { settled = true; }, () => { settled = true; });
  try {
    for (let i=0; i<180; i++) {
      await new Promise(resolve => setTimeout(resolve,250));
      if (settled) {
        await request;
        throw Error("Completed without local review");
      }
      const state = await call("tools/call",{name:"status",arguments:{}});
      if (!state.awaitingConfirmation) continue;
      if (name === "safe_apply" && args.wizard) {
        assert(["Disabled","Uninstalled"].includes(args.to));
        assert.deepEqual(args.packages,["com.android.egg"]);
        assert.equal(args.user,0);
        for (const stage of ["wizardTarget","wizardRisk","wizardBackup",...(args.to==="Uninstalled"?["guardedRemove"]:[])]) {
          for (let attempt=0; ; attempt++) {
            assert(attempt<800 && !settled,stage);
            const info = await call("tools/call",{name:"status",arguments:{}});
            if (info.confirmationStage === stage && info.awaitingConfirmation) break;
            await new Promise(resolve=>setTimeout(resolve,150));
          }
          guard();
          execFileSync("/usr/bin/python3",["-I","docs/ci-install-dialog.py",String(app.pid),stage],
            {timeout:30000,input:JSON.stringify({to:args.to}),stdio:["pipe","inherit","inherit"]});
        }
        return await request;
      }
      const expected = {
        backup_apk:"confirm", install_apk:"installApk", safe_apply:"guardedApply",
        emergency_restore:"emergencyRestore", reboot:"confirm", apply:review ? "review" : "apply", archive_transfer:"confirm",
        privacy_profile: args.action === "apply" ? "privacyApply" : "privacyRollback",
      }[name];
      assert(expected && state.confirmationStage === expected, "Unexpected confirmation " + state.confirmationStage);
      guard();
      if (changeSecond) {
        assert.equal(process.env.TRIM_FIXTURE,"Api36-egg");
        assert.equal(name,"privacy_profile");
        assert.equal(args.action,"apply");
        assert.deepEqual(args.additionalPackages,["com.android.dreams.basic"]);
        adb("cmd","appops","set","--user","0","com.android.dreams.basic","RUN_ANY_IN_BACKGROUND","ignore");
      }
      if (!refuse) {
        execFileSync("/usr/bin/python3",["-I","docs/ci-install-dialog.py",String(app.pid),name],
          {timeout:30000,input:JSON.stringify(verified),stdio:["pipe","inherit","inherit"]});
      }
      if (review && !refuse) {
        const second = args.clear ? "clear" : "remove";
        for (let attempt=0; ; attempt++) {
          assert(attempt < 50 && !settled, "Second confirmation missing");
          await new Promise(resolve => setTimeout(resolve,150));
          const info = await call("tools/call",{name:"status",arguments:{}});
          if (info.awaitingConfirmation && info.confirmationStage === second) break;
          assert(!info.confirmationStage || info.confirmationStage === "review");
        }
        console.log("Observed second confirmation", second);
      }
      if (review && verified.fixture && !refuse) {
        guard();
        assert.equal(process.env.TRIM_FIXTURE,"Api36-egg");
        assert.deepEqual(args.packages,["com.android.egg"]);
        assert.equal(args.user,0);
        assert.equal(args.all,false);
        const stage = args.clear ? "clear" : "remove";
        execFileSync("/usr/bin/python3",["-I","docs/ci-install-dialog.py",String(app.pid),"fixture-"+stage],
          {timeout:30000,input:JSON.stringify({user:0,package:pkg}),stdio:["pipe","inherit","inherit"]});
        return await request;
      }
      if (review || refuse) {
        assert((await tool("cancel")).stopRequested);
        await assert.rejects(request, /cancelled/);
        const idle = await tool("status");
        assert(!idle.busy && !idle.awaitingConfirmation);
        return;
      }
      return await request;
    }
    throw Error("No local confirmation");
  } catch (error) {
    if (!settled) await tool("cancel").catch(()=>{});
    throw error;
  }
}

async function hostedRecovery() {
  assert(hostedInstall);
  guard();
  const target = { serial, user:0, packages:[pkg] };
  const enabled = () => {
    guard();
    const row = adb("dumpsys","package",pkg).split(/\r?\n/).find(s=>/User 0: .*installed=true /.test(s));
    assert(row);
    return row.match(/\benabled=(\d+)\b/)[1];
  };
  const initial = enabled();
  assert(["0","1"].includes(initial));
  for (const clear of [true,false]) {
    const goal = {...target, all:false, stop:false, clear, to:clear ? "Disabled" : "Uninstalled"};
    const plan = await tool("preview",goal);
    assert.deepEqual(plan.applicable.map(g=>[g.package,g.user,g.to]), [[pkg,0,goal.to]]);
    await reviewedCall("apply",{...goal,expectedDigest:plan.digest},{digest:plan.digest},true);
    assert.equal(enabled(),initial);
    await reviewedCall("apply",{...goal,expectedDigest:plan.digest},{digest:plan.digest});
    assert.equal(enabled(),initial);
    console.log("PASS refused",clear ? "clear" : "remove");
  }
  const privacy = {serial, user:0, package:pkg, preset:"background"};
  const mode = () => adb("cmd","appops","get","--user","0",pkg,"RUN_ANY_IN_BACKGROUND")
    .split(";")[0].trim().split(/:\s*/).at(-1);
  assert.equal(mode(),"allow");
  const plan = await tool("privacy_profile",{...privacy,action:"preview"});
  const change = await reviewedCall("privacy_profile",{...privacy,action:"apply"},plan);
  assert(change.verified && mode()==="ignore");
  const rollback = {...privacy,action:"rollback"};
  const reverse = await tool("privacy_profile",{...privacy,action:"preview_rollback"});
  await reviewedCall("privacy_profile",rollback,reverse,true);
  assert.equal(mode(),"ignore");
  const restored = await reviewedCall("privacy_profile",rollback,reverse);
  assert(restored.verified && mode()==="allow");
  console.log("PASS background profile, rollback cancellation and confirmed restore");
  const second = "com.android.dreams.basic";
  assert.equal(adb("pm","list","packages","-e","--user","0",second),"package:"+second);
  for (const reverse of [false,true]) {
    const grouped = {...privacy,additionalPackages:[second]};
    const proposal = await tool("privacy_profile",{...grouped,action:reverse?"preview_rollback":"preview"});
    assert.equal(proposal.plans.length,2);
    if (!reverse) {
      // Simulate an external AppOp change after preview. Only the first
      // verified write belongs to this group and may be compensated.
      try {
        await assert.rejects(reviewedCall("privacy_profile",{...grouped,action:"apply",digest:proposal.digest},
          proposal,false,true),error=>{
            let value = JSON.parse(error.message);
            if (typeof value === "string") value = JSON.parse(value);
            assert.equal(value.failed,second);
            assert.deepEqual(value.completed,[pkg]);
            assert.deepEqual(value.restored,[pkg]);
            assert.deepEqual(value.unresolved,[]);
            return true;
          });
        guard();
        assert.equal(mode(),"allow");
        assert(adb("cmd","appops","get","--user","0",second,"RUN_ANY_IN_BACKGROUND").includes("ignore"));
        console.log("PASS partial group reversed only the verified AppOp");
      } finally {
        guard();
        adb("cmd","appops","set","--user","0",second,"RUN_ANY_IN_BACKGROUND","allow");
      }
    }
    const change = await reviewedCall("privacy_profile",{...grouped,
      action:reverse?"rollback":"apply",digest:proposal.digest},proposal);
    assert(change.verified && change.plans.every(p=>p.verified));
    for (const id of [pkg,second]) {
      const state = adb("cmd","appops","get","--user","0",id,"RUN_ANY_IN_BACKGROUND");
      assert(state.includes(reverse?"allow":"ignore"));
    }
    console.log("PASS confirmed group AppOps",reverse?"rollback":"apply");
  }
  const preview = await tool("safe_apply",{...target,to:"Disabled",preview:true});
  assert.deepEqual(preview.blocked,[]);
  assert.equal(preview.includesAppData,false);
  const refused = await reviewedCall("safe_apply",{...target,to:"Uninstalled",wizard:true});
  assert.equal(refused.applied,false);
  assert(refused.recovery.verified);
  assert.equal(enabled(),initial);
  console.log("PASS removal wizard refusal at final step and verified rollback");
  const guarded = await reviewedCall("safe_apply",{...target,to:"Disabled",wizard:true});
  assert(guarded.applied && guarded.kit.manifest.snapshot === guarded.snapshot);
  assert.equal(enabled(),"3");
  const restore = {...target,snapshot:guarded.snapshot};
  const kit = await tool("recovery_kit",restore);
  assert.deepEqual(kit.sha256,guarded.kit.sha256);
  const boot = () => adb("cat","/proc/sys/kernel/random/boot_id");
  const before = boot();
  assert(before);
  const state = await reviewedCall("reboot",{serial});
  assert.equal(state.serial,serial);
  guard();
  assert(!state.stale && boot() && before !== boot());
  assert.equal(enabled(),"3");
  const result = await reviewedCall("emergency_restore",restore,{snapshot:guarded.snapshot});
  assert(result.recovery.verified);
  assert.equal(enabled(),initial);
  console.log("PASS safe_apply, recovery_kit, reboot and emergency_restore to enabled",initial);
  for (const to of ["Disabled","Enabled"]) {
    const goal = {...target, all:false, stop:false, clear:false, to};
    const plan = await tool("preview",goal);
    assert.deepEqual(plan.applicable.map(g=>[g.package,g.user,g.to]), [[pkg,0,to]]);
    const applied = await reviewedCall("apply",{...goal,expectedDigest:plan.digest},{digest:plan.digest,to});
    assert.equal(applied.digest,plan.digest);
    assert.equal(applied.counts.verified,1);
    assert.equal(enabled(),to==="Disabled" ? "3" : "1");
  }
  console.log("PASS reviewed apply disable and enable without removal or clear");
}

async function hostedArchive(target, backup, hashes) {
  guard();
  assert(hostedInstall && hashes.length === 1);
  const out = {...target,action:"export",archiveId:backup.archiveId};
  const encrypted = await reviewedCall("archive_transfer",out,out);
  assert.deepEqual(encrypted.files,backup.files);
  const input = {...target,action:"import",transferId:encrypted.transferId};
  const imported = await reviewedCall("archive_transfer",input,input);
  assert.deepEqual(imported.files,backup.files);
  assert.deepEqual(imported.verification,encrypted.verification);
  assert.notEqual(imported.archiveId,backup.archiveId);
  console.log("PASS protected archive export and import without MCP passphrase");
  guard();
  const remote = adb("pm","path","--user","0",pkg);
  assert.match(remote,/^package:\/[\w./=+~-]+\.apk$/);
  const file = require("node:path").join(process.env.XDG_DATA_HOME,"fixture.apk");
  execFileSync("adb",["-s",serial,"pull",remote.slice(8),file],{timeout:30000});
  const digest = require("node:crypto").createHash("sha256").update(require("node:fs").readFileSync(file)).digest("hex");
  assert.equal(digest,hashes[0]);
  const pending = tool("inspect_archive");
  pending.catch(()=>{});
  execFileSync("/usr/bin/python3",["-I","docs/ci-install-dialog.py",String(app.pid),"inspect_archive"],
    {timeout:40000,input:JSON.stringify({digest}),stdio:["pipe","inherit","inherit"]});
  const inspected = await pending;
  assert.equal(inspected.package,pkg);
  assert.deepEqual(inspected.files.map(f=>f.sha256),hashes);
  console.log("PASS native picker and archive digest");
}

async function verifyInstallConsent() {
  const target = { serial, user: 0, package: pkg };
  const enabled = () =>
    adb("pm", "list", "packages", "-e", "--user", "0", pkg) === "package:" + pkg;
  const absent = () => adb("pm", "list", "packages", "--user", "0", pkg) === "";
  function hashes(user) {
    guard();
    const paths = adb("pm", "path", "--user", String(user), pkg).split(/\r?\n/);
    return paths.map((line) => {
      assert.match(line, /^package:\/[\w./=+~-]+\.apk$/);
      const hash = adb("sha256sum", line.slice(8)).split(/\s/)[0];
      assert.match(hash, /^[a-f0-9]{64}$/);
      return hash;
    }).sort();
  }
  assert.equal((await tool("status")).policy, "advanced");
  assert(enabled());
  const original = hashes(0);
  if (hostedInstall) {
    await hostedRecovery();
    assert.deepEqual(hashes(0),original);
  }
  assert.deepEqual(hashes(10), original);
  const [backup] = await reviewedCall("backup_apk", { packages: [pkg] });
  assert.deepEqual(backup.files.map((file) => file.sha256).sort(), original);
  assert.match(backup.archiveId, /^\d+$/);
  const args = { ...target, archiveId: backup.archiveId };
  const verified = await tool("verify_apk", args);
  assert.equal(verified.profileIdentity, "matched");
  assert.equal(verified.archiveId, args.archiveId);
  assert(verified.packageMatches && verified.sameBuild &&
    verified.abiSupported && verified.sdkSupported && verified.signers.length);
  await assert.rejects(tool("install_apk", args), /removed packages/);
  guard();
  assert.match(adb("pm", "list", "packages", "-s", "--user", "0", pkg),
    /^package:com\.android\.egg$/);
  try {
    if (hostedInstall) {
      for (const [to,clear] of [["Disabled",true],["Enabled",false],["Uninstalled",false]]) {
        guard();
        const goal = {serial,user:0,packages:[pkg],all:false,stop:false,clear,to};
        const plan = await tool("preview",goal);
        assert.deepEqual(plan.applicable.map(g=>[g.package,g.user,g.to]), [[pkg,0,to]]);
        const result = await reviewedCall("apply",{...goal,expectedDigest:plan.digest},
          to==="Enabled" ? {digest:plan.digest,to} : {digest:plan.digest,fixture:true});
        assert.equal(result.counts.verified,1);
        assert.deepEqual(hashes(10),original);
        console.log("PASS fixture",to,clear);
      }
    } else assert.equal(adb("pm", "uninstall", "-k", "--user", "0", pkg), "Success");
    assert(absent());
    await tool("sync", { serial });
    const request = tool("install_apk", args)
      .then(() => new Error("unexpected approval"), (error) => error);
    let observed = false;
    try {
      for (let i = 0; i < 200; i++) {
        await new Promise((resolve) => setTimeout(resolve, 200));
        const s = await call("tools/call", { name: "status", arguments: {} });
        if (s.awaitingConfirmation) {
          assert.equal(s.confirmationStage, "installApk");
          observed = true;
          break;
        }
        if (!s.busy) break;
      }
    } finally {
      const canceled = await tool("cancel");
      assert.match((await request).message, /cancelled/);
      assert(observed && canceled.stopRequested);
    }
    const after = await tool("status");
    assert(!after.busy && !after.awaitingConfirmation && !after.confirmationStage);
    assert(absent());
    assert.deepEqual(hashes(10), original);
    console.log("PASS installApk cancelled, still absent in profile 0");
    console.log("Review installation from archive", backup.archiveId, original);
    const current = await tool("verify_apk", args);
    assert.equal(current.archiveDigest, verified.archiveDigest);
    assert.equal(current.profileIdentity,"matched");
    assert.deepEqual(current.otherProfiles,{"10":"Enabled"});
    assert.equal(current.archiveId, args.archiveId);
    assert.deepEqual(current.signers,verified.signers);
    const result = await reviewedCall("install_apk", args, current);
    assert.equal(result.approvalDigest,current.approvalDigest);
    assert.equal(result.installedState,"Enabled");
    assert.deepEqual(result.otherProfiles,current.otherProfiles);
    assert(result.installed.includes("Success"));
    assert.equal(result.verifiedInstalledFiles, original.length);
    assert.equal(result.pathsRechecked, true);
    assert(enabled());
    assert.deepEqual(hashes(0), original);
    assert.deepEqual(hashes(10), original);
    console.log("PASS verified install_apk and hashes in both profiles");
    if (hostedInstall) await hostedArchive(target,backup,original);
  } finally {
    guard();
    if (absent()) {
      console.log("Fallback registration only, not an install_apk success");
      adb("cmd", "package", "install-existing", "--user", "0", pkg);
    }
    assert(enabled());
    if (app.stdin.writable && app.exitCode === null) {
      await tool("policy", { mode: "read", serial });
      assert.equal((await tool("status")).policy, "read");
    }
  }
}

async function verifyRebootPersistence() {
  const bootId = () => {
    const value = adb("cat", "/proc/sys/kernel/random/boot_id");
    assert.match(value, /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/);
    return value;
  };
  function checkPackage(mode) {
    guard();
    const row = adb("dumpsys", "package", pkg)
      .split(/\r?\n/).find((s) => /User 0: .*installed=true /.test(s));
    assert(row);
    assert.equal(row.match(/\benabled=(\d+)\b/)?.[1], mode);
    console.log("PASS owner enabled", mode);
  }
  async function change(to) {
    const target = {
      serial, user: 0, packages: [pkg], all: false, stop: false, clear: false, to,
    };
    const plan = await tool("preview", target);
    assert.match(plan.digest, /^[a-f0-9]{64}$/);
    assert.deepEqual(plan.applicable.map((g) => [g.package, g.user, g.to]), [
      [pkg, 0, to],
    ]);
    const result = await tool("apply", { ...target, expectedDigest: plan.digest });
    assert.equal(result.digest, plan.digest);
    assert.equal(result.counts.verified, 1);
    assert(!result.stale && !result.cancelled);
  }
  assert.equal((await tool("status")).policy, "advanced");
  const original = bootId();
  checkPackage("1");
  for (const stage of ["clear", "remove"]) {
    const target = {
      serial, user: 0, packages: [pkg], all: false, stop: false,
      clear: stage === "clear", to: stage === "clear" ? "Disabled" : "Uninstalled",
    };
    const plan = await tool("preview", target);
    assert.match(plan.digest, /^[a-f0-9]{64}$/);
    assert.equal(plan.applicable.length, 1);
    console.log("Review only. Choose Next once. Never approve", stage);
    const pending = tool("apply", { ...target, expectedDigest: plan.digest })
      .then(() => new Error("unexpected approval"), (error) => error);
    let sawReview = false;
    const deadline = Date.now() + 120000;
    try {
      while (Date.now() < deadline) {
        const status = await call("tools/call", { name: "status", arguments: {} });
        if (status.confirmationStage === "review") sawReview = true;
        if (status.confirmationStage === stage) {
          assert(status.busy && status.awaitingConfirmation && sawReview);
          break;
        }
        if (sawReview && !status.busy) throw await pending;
        assert(!status.confirmationStage || status.confirmationStage === "review");
        await new Promise((resolve) => setTimeout(resolve, 150));
      }
      assert(Date.now() < deadline, "second dialog not observed");
    } finally {
      const cancel = await tool("cancel");
      assert.match((await pending).message, /cancelled/);
      assert.equal(cancel.stopRequested, true);
    }
    const after = await tool("status");
    assert(!after.busy && !after.awaitingConfirmation);
    assert.equal(after.confirmationStage, null);
    checkPackage("1");
    assert.equal(bootId(), original);
    console.log("PASS cancelled second dialog", stage);
  }
  await change("Disabled");
  checkPackage("3");
  assert.equal(bootId(), original);
  const state = await tool("reboot", { serial });
  assert.equal(state.serial, serial);
  assert(!state.stale);
  assert.equal(state.profiles.length, 2);
  checkPackage("3");
  const restarted = bootId();
  assert.notEqual(restarted, original);
  await change("Enabled");
  checkPackage("1");
  assert.equal(bootId(), restarted);
  await tool("policy", { mode: "read", serial });
  assert.equal((await tool("status")).policy, "read");
  console.log("PASS reboot persistence and restore");
}

async function main() {
  const init = await call("initialize", {
    protocolVersion: "2025-11-25",
    capabilities: {},
    clientInfo: { name: "trim-lab", version: "1" },
  });
  console.log(init.serverInfo);
  app.stdin.write(
    JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }) +
      "\n",
  );
  const advertised = (await call("tools/list", {})).tools;
  assert.deepStrictEqual(advertised, require("../mcp-tools.json"));
  const names = advertised.map((t) => t.name);
  assert.equal(new Set(names).size, names.length);
  let s = await tool("sync", { serial });
  assert.equal(s.serial, serial);
  if (installOnly) return verifyInstallConsent();
  if (rebootOnly) return verifyRebootPersistence();
  if (recoveryOnly) {
    assert.equal((await tool("status")).policy, "advanced");
    const enabled = () => assert.equal(
      adb("pm", "list", "packages", "-e", "--user", "0", pkg),
      "package:" + pkg,
    );
    enabled();
    await verifyBackup(await tool("backup_apk", { packages: [pkg] }));
    await verifyRecovery({ serial, user: 0, packages: [pkg] });
    guard();
    enabled();
    assert.equal((await tool("status")).policy, "read");
    console.log("PASS recovery", [...passed].join(", "));
    return;
  }
  if (process.argv.length === 3 && process.argv[2] === "--twins-only") {
    const other = "emulator-5588";
    guard();
    assert.equal(s.profile, 0);
    assert.equal(s.policy, "read");
    assert(Array.isArray(await tool("history", { limit: 3 })));
    const direct = await tool("compare_devices", { other });
    if (process.env.TRIM_TWIN_PROFILE === "10") {
      const arg = { serial, user:0, other, otherUser:10, detailed:true };
      guard();
      const same = await tool("compare_devices", {serial, user:0, other, detailed:true});
      assert.equal(same.target.profile,0);
      assert.equal(same.counts.states,direct.filter(x=>x.before && x.after).length);
      const data = await tool("compare_devices",arg);
      assert.equal(data.source.serial,serial);
      assert.equal(data.source.profile,0);
      assert.equal(data.target.serial,other);
      assert.equal(data.target.profile,10);
      assert.equal(data.total,data.entries.length + data.counts.identical);
      const egg = data.entries.find(x=>x.package===pkg);
      assert(egg && egg.before==="Enabled" && egg.after==="Disabled" && egg.stateChanged);
      assert.equal(egg.version,"same");
      assert(egg.sourceCode && egg.sourceCode===egg.targetCode);
      await assert.rejects(tool("compare_devices",{...arg,otherUser:9876}), /Profile unavailable|Профиль недоступен/);
      await tool("sync",{serial});
      peerReport = {arg, data};
      console.log("PASS peer profile",data.total,data.counts,egg.sourceCode);
    }
    assert(Array.isArray(direct));
    if (process.env.TRIM_TWIN_DIFFERENCE === pkg) {
      assert.deepEqual(direct.find(row => row.package === pkg), {
        package: pkg, before: "Enabled", after: "Disabled",
      });
    }
    guard();
    const second = await tool("sync", { serial: other });
    assert.equal(second.serial, other);
    assert.equal(second.profile, 0);
    assert.equal(second.policy, "read");
    const reverse = await tool("compare_devices", { other: serial });
    const order = (a,b) => a.package.localeCompare(b.package);
    assert.deepEqual(direct.slice().sort(order), reverse.map(({package:p,before,after}) =>
      ({package:p,before:after,after:before})).sort(order));
    guard();
    assert.equal((await tool("sync", { serial })).serial, serial);
    console.log("PASS bidirectional profile comparison", direct.length);
    return;
  }
  if (process.argv.includes("--stub-hints-only")) {
    guard();
    assert.equal(s.policy, "read");
    assert.equal(s.profile, 0);
    const target = {serial, user:0, package:pkg};
    const {run} = await tool("dex_sources", target);
    const report = await tool("dex_quality_report", {...target, run});
    assert.match(report.methodRun, /^[a-f0-9]{64}$/);
    const hints = report.unresolved.flatMap(row => row.methodHints || []);
    assert.deepEqual(hints.map(h=>h.query).sort(), [
      "AndroidParagraphIntrinsics;-><init>(", "BasicTextKt;->BasicText-RWo7tUw(",
      "ObservedScopeMap;->recordInvalidation(", "TextKt;->Text--4IGK_g(",
    ]);
    assert.equal(hints.filter(h=>h.renamed).length,2);
    for (const {query,line,signature} of hints) {
      guard();
      assert(line>0 && signature.includes("):"));
      const methods = await tool("dex_methods",{...target,run:report.methodRun,query});
      assert.equal(methods.run,report.methodRun);
      const selected = methods.rows.filter(m=>m.descriptor.includes(query) &&
        (!query.includes("Kt;") || m.descriptor.includes("(Ljava/lang/String;")));
      assert.equal(selected.length,1);
      const {descriptor,dex} = selected[0];
      const result = await tool("dex_compare",{...target,run:report.methodRun,descriptor,dex,engines:true});
      assert.equal(result.quality,"stub");
      assert.equal(result.alternatives.descriptor,descriptor);
      const vf = result.alternatives;
      const best = vf.vineflowerRetry || vf.vineflower;
      assert.equal(best.status,query.includes("<init>")?"pseudocode":"parsed");
      assert(!best.stubMarker && best.syntaxErrors===0 && best.declarations===1);
      console.log("PASS stub candidate",query,line,methods.matches,best.status);
    }
    await assert.rejects(tool("dex_methods",{...target,run,query:hints[0].query}),/fingerprint/);
    const status = await tool("status");
    assert(!status.busy && status.stale && status.policy === "read");
    const fresh = await tool("sync",{serial});
    assert(!fresh.stale && fresh.policy === "read" && fresh.profile === 0);
    console.log("PASS rejects mismatched run and refreshes after stale fingerprint");
    return;
  }
  if (process.argv.includes("--desktop-only")) {
    const id = JSON.parse(process.env.TAURI_CONFIG).identifier;
    assert.match(id, /^store\.chekak\.droidtrim\.transfertest\d+$/);
    const fs = require("node:fs");
    assert(fs.readFileSync(exe).includes(Buffer.from(id)));
    assert.equal(s.policy, "read");
    const target = { serial, user: 0 };
    assert.deepEqual(
      (await tool("select", { mode: "replace", packages: [pkg] })).selected,
      [pkg],
    );
    assert.equal(
      (await tool("files", { action: "export", inline: true })).text,
      pkg,
    );
    assert.equal((await tool("navigate", { page: "settings" })).tab, 3);
    const light = s.settings.light;
    assert.equal(
      (await tool("settings", { key: "light", value: !light })).settings.light,
      !light,
    );
    assert.equal(
      (await tool("settings", { key: "light", value: light })).settings.light,
      light,
    );
    await tool("navigate", { page: "apps" });
    await tool("view", { ...target, compact: !!s.settings.view?.compact });
    assert(Array.isArray(await tool("activity")));
    assert(
      (await tool("metadata", { ...target, package: pkg })).metadata.label,
    );
    await tool("presets", { ...target, action: "list" });
    assert(Array.isArray(await tool("wireless", { action: "list" })));
    const release = await tool("update", {
      target: "check",
      channel: "rollback",
    });
    assert.match(release.release.commit, /^[a-f0-9]{40}$/);
    const setup = await tool("jadx_setup");
    assert(setup.installed);
    assert.deepEqual(
      fs.readFileSync(setup.noticeFile),
      fs.readFileSync(
        require("node:path").join(__dirname, "../packaging/JADX-NOTICES.txt"),
      ),
    );
    const dec = await tool("decompile_dex", {
      ...target,
      package: pkg,
      mode: "quality",
    });
    assert(dec.javaFiles > 0);
    console.log("JADX", dec.javaFiles, "files, partial:", dec.partial);
    await checkLibrary(dec.run);
    const state = await tool("status");
    assert.equal(state.policy, "read");
    assert(!state.busy && !state.stale && !state.awaitingConfirmation);
    console.log("PASS isolated desktop tools", passed.size);
    return;
  }
  if (process.argv.includes("--plan-only")) {
    // The test only previews. Never upgrade the user's local policy.
    const cli = (name, args) => JSON.parse(execFileSync(
      exe, ["--call", name, JSON.stringify(args)], {encoding:"utf8",timeout:90000},
    ));
    for (const user of [10,0]) {
      guard();
      const profile = {serial, user};
      const enabled = () => adb("pm","list","packages","-e","--user",String(user),pkg);
      assert.equal(enabled(), "package:" + pkg);
      const args = {...profile,packages:[pkg],to:"Disabled",all:false};
      assert.equal((await tool("profile", profile)).profile,user);
      const preview = await tool("preview",args);
      assert.equal(preview.summary.length,1);
      assert(preview.summary[0].includes("#" + user + " · " + pkg));
      assert.equal(cli("profile",profile).profile,user);
      const other = cli("preview",args);
      assert.deepEqual(other.applicable,preview.applicable);
      assert.deepEqual(other.summary,preview.summary);
      assert.equal(enabled(), "package:" + pkg);
      console.log("PASS preview CLI and MCP",user,preview.applicable.length);
    }
    return;
  }
  if (process.argv.includes("--compare-only")) {
    const cliCompare = (input) => {
      guard();
      return JSON.parse(
        execFileSync(
          exe,
          ["--call", "compare_packages", JSON.stringify(input)],
          { timeout: 120000, encoding: "utf8", maxBuffer: 32 * 1024 * 1024 },
        ),
      );
    };
    if (process.argv.includes("--long-names")) {
      const packages = adb("pm", "list", "packages", "-s", "--user", "0")
        .split(/\r?\n/)
        .filter((name) => name.startsWith("package:") && name.includes("_rro") && name.length > 34)
        .map((name) => name.slice(8)).sort().slice(0, 4);
      assert.equal(packages.length, 4);
      const input = { serial, user: 0, packages };
      const matrix = await tool("compare_packages", input);
      assert.equal(matrix.partial, false);
      assert.deepEqual(matrix.packages.map((p) => p.package), packages);
      assert(matrix.rows.length && matrix.rows.every((row) => row.values.length === 4));
      assert.deepEqual(cliCompare(input), matrix);
      assert.deepEqual((await tool("status", {})).selected, s.selected);
      console.log("PASS four long package names", packages, matrix.rows.length);
      return;
    }
    const packages = [pkg, "com.android.vending"];
    const args = { serial, user: 0, packages };
    const compare = (opts = {}) =>
      tool("compare_packages", { ...args, ...opts });
    for (const invalid of [
      { user: 11 },
      { serial: "other" },
      { packages: [pkg] },
      { packages: [pkg, pkg] },
      { packages: [pkg, "unknown.invalid"] },
      {
        packages: [
          ...packages,
          "android",
          "com.android.settings",
          "com.android.phone",
        ],
      },
    ])
      await assert.rejects(compare(invalid));
    const pending = assert.rejects(compare(), /cancelled/i);
    await new Promise((resolve) => setTimeout(resolve, 300));
    const progress = await tool("status", {});
    assert(progress.busy);
    await tool("cancel", {});
    await pending;
    assert.equal((await tool("status", {})).busy, false);
    console.log("PASS cancelled package comparison");
    const full = await compare();
    assert.equal(
      full.partial,
      false,
      JSON.stringify(full.packages.map((p) => p.error)),
    );
    assert.deepEqual(
      full.packages.map((p) => p.package),
      packages,
    );
    const values = (key) =>
      full.rows.find((r) => r.group === "apk" && r.key === key).values;
    assert(values("apkCount")[1] > 1);
    for (const [index, id] of packages.entries()) {
      guard();
      const names = adb("pm", "path", "--user", "0", id)
        .split("\n")
        .filter((x) => x.startsWith("package:"));
      assert.equal(values("apkCount")[index], names.length);
      const { parts } = await tool("apk_components", {
        serial,
        user: 0,
        package: id,
      });
      assert.deepEqual(
        full.packages[index].files.map((f) => f.sha256),
        parts.map((p) => p.file.sha256),
      );
      assert.equal(
        values("bytes")[index],
        parts.reduce((n, p) => n + p.file.bytes, 0),
      );
      assert.equal(
        values("services")[index],
        parts.flatMap((p) => p.components).filter((c) => c.kind === "service")
          .length,
      );
    }
    const diff = await compare({ differencesOnly: true });
    assert.deepEqual(
      diff.rows,
      full.rows.filter((r) => r.comparison !== "same"),
    );
    assert(diff.rows.length < full.rows.length);
    assert.deepEqual(cliCompare(args), full);
    assert.deepEqual((await tool("status", {})).selected, s.selected);
    console.log(
      "PASS compare_packages",
      values("apkCount"),
      values("bytes"),
      full.rows.length,
      diff.rows.length,
    );
    return;
  }
  if (process.argv.includes("--list-only")) {
    const first = await tool("packages", {
      query: "",
      category: "",
      state: "",
      risk: "",
      limit: 1,
    });
    assert(first.total > 1);
    assert.deepEqual(first.cursor, { offset: 0, package: first.items[0].p });
    const last = await tool("packages", { offset: first.total - 1, limit: 1 });
    assert.deepEqual(last.cursor, {
      offset: first.total - 1,
      package: last.items[0].p,
    });
    assert.deepEqual((await tool("status", {})).cursor, last.cursor);
    const opened = await tool("details", { package: first.cursor.package });
    assert.deepEqual(opened.cursor, first.cursor);
    const closed = await tool("details", { package: "" });
    assert.deepEqual(closed.cursor, first.cursor);
    const empty = await tool("packages", { query: "no.such.package.zzzz" });
    assert.equal(empty.cursor, null);
    assert.deepEqual((await tool("status", {})).selected, s.selected);
    guard();
    const cli = JSON.parse(
      execFileSync(
        exe,
        [
          "--call",
          "packages",
          JSON.stringify({ offset: first.total - 1, limit: 1 }),
        ],
        { encoding: "utf8", timeout: 90000 },
      ),
    );
    assert.deepEqual(cli.cursor, last.cursor);
    console.log("PASS MCP + CLI cursor", last.cursor);
    return;
  }
  if (process.argv.includes("--reactivation-only")) {
    const watch = () => tool("reactivation_history", { serial });
    const sync = async () => {
      guard();
      const v = await tool("sync", { serial });
      assert.deepEqual(v.reactivation.skipped, []);
      return v.reactivation;
    };
    const users = adb("pm", "list", "users");
    assert.match(users, /UserInfo\{10:TrimWatch:/);
    assert.equal((users.match(/UserInfo\{/g) || []).length, 2);
    const set = (id, mode) => {
      guard();
      assert.match(adb("pm", "list", "users"), /UserInfo\{10:TrimWatch:/);
      adb("pm", mode, "--user", String(id), pkg);
      const flag = mode === "disable-user" ? "-d" : "-e";
      assert.equal(
        adb("pm", "list", "packages", flag, "--user", String(id), pkg),
        "package:" + pkg,
      );
    };
    const state = () =>
      adb("dumpsys", "package", pkg)
        .split("\nPackages:")[1]
        .split("Hidden system packages:")[0];
    const check = () => {
      const text = state();
      for (const id of [0, 10])
        assert.match(
          text,
          new RegExp("User " + id + ":.* installed=true .* enabled=0 "),
        );
    };
    check();
    const before = await watch();
    try {
      for (const id of [0, 10]) set(id, "disable-user");
      assert.deepEqual((await sync()).compared, [0, 10]);
      for (const id of [10, 0]) {
        set(id, "default-state");
        const event = await sync();
        assert.equal(event.reactivated, 1);
        const first = await watch();
        const row = first.events[0];
        assert.equal(row.profile, id);
        assert.equal(row.generation, id);
        assert.equal(row.from, row.to);
        assert.deepEqual(row.changes, [{ package: pkg, before: "Disabled" }]);
        assert.equal(first.unread, before.unread + 1);
        assert.equal((await sync()).added, 0);
        const again = await watch();
        assert.equal(again.events[0].id, row.id);
        const marked = await tool("reactivation_history", {
          serial,
          acknowledge: row.id,
        });
        assert.equal(marked.unread, before.unread);
        assert.equal(marked.events[0].acknowledged, true);
        console.log("PASS reactivation", id, row.id);
      }
      await assert.rejects(
        tool("reactivation_history", { serial, acknowledge: "unknown" }),
        /Unknown reactivation/,
      );
    } finally {
      for (const id of [0, 10]) set(id, "default-state");
      check();
    }
    return;
  }
  if (process.argv.includes("--performance-only")) {
    const perf = (action, options = {}) =>
      tool("performance", { action, serial, ...options });
    const options = { samples: 3, intervalMs: 1000 };
    await assert.rejects(perf("record", { samples: 1 }));
    await assert.rejects(perf("record", { intervalMs: 999 }));
    await assert.rejects(perf("show", { id: "../bad" }));
    const prior = await perf("history");
    const interrupted = assert.rejects(
      perf("record", { samples: 20, intervalMs: 2000 }),
      /cancelled/i,
    );
    await new Promise((resolve) => setTimeout(resolve, 1300));
    await tool("cancel", {});
    await interrupted;
    assert.deepEqual((await perf("history")).series, prior.series);
    const first = await perf("record", options);
    guard();
    adb("am", "start", "-a", "android.settings.SETTINGS");
    let second;
    try {
      second = await perf("record", options);
    } finally {
      guard();
      adb("input", "keyevent", "KEYCODE_HOME");
    }
    const history = await perf("history");
    assert.equal(history.series.length, prior.series.length + 2);
    assert.deepEqual(
      history.series.slice(0, 2).map((r) => r.id),
      [second.id, first.id],
    );
    const shown = await perf("show", { id: first.id });
    assert.equal(shown.id, first.id);
    for (const run of [first, second, shown]) {
      assert.equal(run.samples.length, 3);
      for (const row of run.samples) {
        assert.deepEqual(row.missing, []);
        assert.deepEqual(row.counterIssues, {});
        assert.equal(Object.keys(row.metrics).length, 10);
        assert(row.metrics.cpuPct >= 0 && row.metrics.cpuPct <= 100);
        assert(row.metrics.availableMiB > 0 && row.metrics.dataFreeMiB > 0);
        assert(row.elapsedMs >= 1000);
        assert(
          row.topRss.length === 12 &&
            row.topRss[0].rssKiB >= row.topRss[1].rssKiB,
        );
      }
    }
    const comparison = await perf("compare", {
      before: first.id,
      id: second.id,
    });
    assert.equal(Object.keys(comparison.delta).length, 10);
    for (const [key, row] of Object.entries(comparison.delta)) {
      const med = (run) =>
        run.samples.map((s) => s.metrics[key]).sort((a, b) => a - b)[1];
      assert(Math.abs(row.change - (med(second) - med(first))) < 1e-6);
    }
    await assert.rejects(perf("compare", { before: second.id, id: first.id }));
    await assert.rejects(perf("compare", { before: first.id, id: first.id }));
    const scoped = { ...options, package: "com.android.vending", user: 0 };
    for (const invalid of [
      { user: 0 },
      { package: scoped.package },
      { package: "android", user: 0 },
      { package: "com.missing.nonexistent", user: 0 },
      { package: "bad package", user: 0 },
      { package: scoped.package, user: 11 },
    ])
      await assert.rejects(perf("record", { ...options, ...invalid }));
    const a = await perf("record", scoped);
    const b = await perf("record", scoped);
    assert.equal(a.target.package, scoped.package);
    assert.equal(a.target.user, 0);
    assert.deepEqual((await perf("history")).series[0].target, b.target);
    for (const series of [a, b, await perf("show", { id: a.id })]) {
      assert.deepEqual(series.target, a.target);
      for (const row of series.samples) {
        assert.deepEqual(row.missing, []);
        assert.equal(Object.keys(row.metrics).length, 14);
        assert.equal(row.metrics.appProcesses, row.app.processes.length);
        assert.equal(
          row.metrics.appRssMiB,
          row.app.processes.reduce((sum, p) => sum + p.rssKiB, 0) / 1024,
        );
        assert.equal(row.metrics.appServices, row.app.services.length);
        assert(row.metrics.appJobs >= 0);
      }
    }
    await assert.rejects(perf("compare", { before: first.id, id: b.id }));
    const diff = await perf("compare", { before: a.id, id: b.id });
    assert.deepEqual(diff.target, b.target);
    assert.equal(Object.keys(diff.delta).length, 14);
    console.log("PASS package series, 14 median deltas", a.id, b.id);
    console.log(
      "PASS cancelled without publication, 2 series, 10 median deltas",
      first.id,
      second.id,
    );
    return;
  }
  if (process.argv.includes("--privacy-profiles-only")) {
    const common = { serial, user: 0, package: pkg, preset: "background" };
    const run = (a, action, digest) =>
      tool("privacy_profile", { ...a, action, digest });
    await tool("policy", { mode: "read", serial });
    await assert.rejects(
      run({ ...common, preset: "notifications" }, "preview"),
      /Fixed/,
    );
    await assert.rejects(
      run({ ...common, package: "com.android.systemui" }, "preview"),
      /noncritical/,
    );
    await assert.rejects(
      run({ ...common, user: 10 }, "preview"),
      /Profile mismatch/,
    );
    await assert.rejects(run({ ...common, preset: "INVALID" }, "preview"));
    await assert.rejects(run(common, "apply"), /advanced|расширенный/i);
    const targets = [
      common,
      { ...common, package: "com.android.camera2", preset: "microphone" },
      { ...common, package: "com.android.camera2", preset: "camera" },
      { ...common, package: "com.google.android.gm", preset: "contacts" },
      {
        ...common,
        package: "com.google.android.adservices.api",
        preset: "notifications",
      },
    ];
    const verify = (a, restricted) => {
      guard();
      if (a.preset === "background") {
        const state = adb(
          "cmd",
          "appops",
          "get",
          "--user",
          "0",
          pkg,
          "RUN_ANY_IN_BACKGROUND",
        );
        assert(
          state.includes(
            restricted
              ? "RUN_ANY_IN_BACKGROUND: ignore"
              : "RUN_ANY_IN_BACKGROUND: allow",
          ) ||
            (!restricted && state.includes("Default mode: allow")),
          state,
        );
      } else {
        const permission = {
          camera: "CAMERA",
          microphone: "RECORD_AUDIO",
          contacts: "READ_CONTACTS",
          notifications: "POST_NOTIFICATIONS",
        }[a.preset];
        const dump = adb("dumpsys", "package", a.package)
          .split("\nPackages:")[1]
          .split("Hidden system packages:")[0]
          .split("runtime permissions:")[1];
        assert(
          dump.includes(
            "android.permission." + permission + ": granted=" + !restricted,
          ),
        );
      }
    };
    for (const a of targets) verify(a, false);
    console.log("PASS blocked requests");
    try {
      await tool("policy", { mode: "advanced", serial });
      for (const a of targets) {
        const preview = await run(a, "preview");
        assert.equal(preview.verified, false);
        await assert.rejects(run(a, "apply", "invalid"), /plan changed/);
        verify(a, false);
        const applied = await run(a, "apply", preview.digest);
        assert.equal(applied.verified, true);
        verify(a, true);
        const reverse = await run(a, "preview_rollback");
        assert.equal(reverse.to, preview.from);
        const restored = await run(a, "rollback", reverse.digest);
        assert.equal(restored.verified, true);
        verify(a, false);
        await assert.rejects(run(a, "preview_rollback"), /No saved/);
        console.log("PASS verified and restored", a.package, a.preset);
      }
    } finally {
      await tool("policy", { mode: "read", serial });
    }
    return;
  }
  if (process.argv.includes("--privacy-only")) {
    for (const packageName of [pkg, "com.android.vending"]) {
      guard();
      const paths = () =>
        adb("pm", "path", "--user", "0", packageName).split("\n");
      const before = paths();
      const v = await tool("privacy_report", {
        serial,
        user: 0,
        package: packageName,
      });
      assert.deepEqual(paths(), before);
      assert.equal(v.package, packageName);
      assert.equal(v.profile, 0);
      assert.equal(v.parts.length, before.length);
      assert.deepEqual(v.issues, []);
      assert(v.android.permissions.runtime && v.android.permissions.install);
      assert(v.android.appOps.modes.length > 0);
      assert(v.parts.every((p) => p.urlHosts.every((h) => !/[\/@?#]/.test(h))));
      const hosts = v.parts.flatMap((p) => p.urlHosts);
      const startup = v.parts.flatMap((p) => p.startup);
      const grants = Object.entries(v.android.permissions.runtime);
      if (packageName === "com.android.vending") {
        assert(hosts.length > 0);
        assert(startup.length > 0);
        assert(grants.length > 0);
        const snapshot = adb(
          "cmd",
          "appops",
          "get",
          "--user",
          "0",
          packageName,
        );
        assert(v.android.appOps.events.length > 0);
        for (const e of v.android.appOps.events)
          assert(snapshot.includes(e.op + ":"));
      }
      console.log(
        "PASS",
        packageName,
        v.parts.length,
        "APK",
        hosts.length,
        "hosts",
        startup.length,
        "startup filters",
        grants.length,
        "runtime permissions",
        v.android.appOps.events.length,
        "AppOps records",
      );
    }
    await assert.rejects(
      tool("privacy_report", { serial, user: 11, package: pkg }),
      /Profile mismatch/,
    );
    return;
  }
  if (process.argv.includes("--kit-only")) {
    const snapshot = require("node:path").basename(
      await tool("snapshot", { action: "save", serial }),
    );
    const args = { serial, user: 0, packages: [pkg], snapshot };
    const generated = await tool("recovery_kit", args);
    assert.equal(generated.mode, "recovery_kit");
    assert.equal(generated.manifest.snapshot, snapshot);
    assert.deepEqual(generated.manifest.packages, [pkg]);
    for (const [name, digest] of Object.entries(generated.sha256)) {
      const buffer = require("node:fs").readFileSync(
        require("node:path").join(generated.folder, name),
      );
      assert.equal(
        require("node:crypto")
          .createHash("sha256")
          .update(buffer)
          .digest("hex"),
        digest,
      );
    }
    for (const bad of [
      { packages: [] },
      { packages: [pkg, pkg] },
      { packages: ["missing.pkg"] },
      { snapshot: "../wrong" },
      { user: 1111 },
    ]) {
      await assert.rejects(tool("recovery_kit", { ...args, ...bad }));
    }
    console.log("PASS kit", names.length, generated.manifest.snapshot);
    if (process.argv.includes("--auto-kit")) {
      await tool("policy", { mode: "safe", serial });
      try {
        const target = { serial, user: 0, packages: [pkg] };
        const safe = await tool("safe_apply", { ...target, to: "Disabled" });
        assert(safe.applied);
        assert.equal(safe.kit.manifest.snapshot, safe.snapshot);
        assert.deepEqual(safe.kit.manifest.packages, [pkg]);
        const recovery = await tool("emergency_restore", {
          ...target,
          snapshot: safe.snapshot,
        });
        assert(recovery.recovery.verified);
        console.log("PASS auto kit and emergency_restore");
      } finally {
        await tool("policy", { mode: "read", serial });
      }
    }
    return;
  }
  if (process.argv.includes("--restore-only")) {
    const other = "com.android.dreams.basic";
    const state = (id, flag) =>
      adb("pm", "list", "packages", flag, "--user", "0", id) ===
      "package:" + id;
    assert(state(pkg, "-e") && state(other, "-e"));
    assert.equal(
      (adb("pm", "list", "users").match(/UserInfo/g) || []).length,
      1,
    );
    const snapshot = require("node:path").basename(
      await tool("snapshot", { serial, action: "save" }),
    );
    const base = { serial, user: 0, packages: [pkg] };
    const restore = { ...base, snapshot, action: "preview" };
    const unchanged = await tool("restore_selected", restore);
    assert.deepEqual(unchanged.unchanged, [pkg]);
    assert.deepEqual(unchanged.goals, []);
    for (const bad of [
      { packages: [] },
      { packages: [pkg, pkg] },
      { packages: ["missing.pkg"] },
      { batch: "123" },
      { snapshot: "../bad.json" },
    ]) {
      await assert.rejects(tool("restore_selected", { ...restore, ...bad }));
    }
    await tool("policy", { mode: "read", serial });
    try {
      guard();
      adb("pm", "disable-user", "--user", "0", other);
      assert(state(other, "-d"));
      const blocked = await tool("restore_selected", {
        ...restore,
        packages: [other],
      });
      assert.equal(blocked.blocked, true);
      assert.deepEqual(blocked.applicable, []);
      await tool("policy", { mode: "safe", serial });
      for (const type of ["snapshot", "batch"]) {
        const disabled = await tool("apply", { ...base, to: "Disabled" });
        assert.equal(disabled.counts.verified, 1);
        assert(state(pkg, "-d") && state(other, "-d"));
        const args =
          type === "snapshot"
            ? restore
            : {
                ...base,
                batch: String(disabled.result[0].batch),
                action: "preview",
              };
        const preview = await tool("restore_selected", args);
        assert.equal(preview.applicable.length, 1);
        assert.deepEqual(preview.applicable[0], {
          user: 0,
          package: pkg,
          from: "Disabled",
          to: "Enabled",
          stop: false,
          clear: false,
        });
        await assert.rejects(
          tool("restore_selected", {
            ...args,
            action: "apply",
            expectedDigest: "wrong",
          }),
        );
        assert(state(pkg, "-d"));
        const undo = await tool("restore_selected", {
          ...args,
          action: "apply",
          expectedDigest: preview.digest,
        });
        assert.equal(undo.counts.verified, 1);
        assert.equal(undo.result[0].result.Ok, "Enabled");
        assert(state(pkg, "-e") && state(other, "-d"));
        if (type === "batch")
          await assert.rejects(
            tool("restore_selected", args),
            /Batch state changed/,
          );
        console.log(type, "verified", pkg, "enabled", other, "still disabled");
      }
    } finally {
      guard();
      for (const id of [pkg, other])
        if (state(id, "-d")) adb("pm", "enable", "--user", "0", id);
      await tool("policy", { mode: "read", serial });
    }
    assert(state(pkg, "-e") && state(other, "-e"));
    console.log("PASS restore_selected", names.length);
    return;
  }
  if (process.argv.includes("--archive-only")) {
    const args = { serial, user: 0, package: pkg };
    const list = await tool("archive_versions", args);
    assert(list.versions.length >= 2);
    assert(
      list.versions.every(
        (v, i) =>
          !i || BigInt(v.archiveId) < BigInt(list.versions[i - 1].archiveId),
      ),
    );
    const existing = list.versions
      .slice(1)
      .find((v) => v.status === "unchecked" && v.sameBuild);
    assert(existing);
    const chosen = await tool("verify_apk", {
      ...args,
      archiveId: existing.archiveId,
    });
    assert.equal(chosen.archiveId, existing.archiveId);
    assert.equal(chosen.verifiedFiles, existing.files);
    assert.equal(chosen.versionCode, existing.versionCode);
    assert.notEqual(chosen.approvalDigest, chosen.archiveDigest);
    await assert.rejects(
      tool("verify_apk", { ...args, archiveId: "../invalid" }),
    );
    await assert.rejects(
      tool("verify_apk", { ...args, archiveId: "0" }),
      /Unknown archive ID/,
    );
    await assert.rejects(
      tool("install_apk", { ...args, archiveId: existing.archiveId }),
      /removed packages/,
    );
    console.log(
      "PASS archive",
      names.length,
      list.versions.length,
      existing.archiveId,
      "legacy",
      existing.legacy,
    );
    return;
  }
  const oemOnly = process.argv.includes("--oem-only");
  if (oemOnly || !process.argv.some((x) => x.endsWith("-only"))) {
    const catalog = await tool("oem_catalog");
    assert.equal(catalog.count, 37);
    assert.equal(catalog.identityKeys.length, 8);
    if (oemOnly) {
      const audit = await tool("oem_audit");
      const profile = await tool("oem_profile");
      for (const field of [
        "family",
        "firmware",
        "signals",
        "basis",
        "conflict",
        "families",
        "firmwareFamilies",
        "firmwareMismatch",
        "firmwareUnreadable",
        "evidence",
        "missing",
        "unreadable",
      ]) {
        assert.deepEqual(profile[field], audit[field], field);
      }
      const path = require("node:path");
      const fs = require("node:fs");
      const snapshot = await tool("snapshot", { action: "save", serial });
      const id = path.basename(snapshot);
      const current = await tool("ota_report", { id, serial, user: 0 });
      assert.equal(current.profileIdentity, "matched");
      assert.equal(current.sourceGeneration, 0);
      assert.equal(current.targetGeneration, 0);
      assert.equal(current.firmwareChanged, false);
      assert.deepEqual(current.target.firmware, audit.firmware);
      assert.equal(
        current.target.firmware.properties["ro.build.version.security_patch"],
        adb("getprop", "ro.build.version.security_patch"),
      );
      assert.deepEqual(current.changes, []);
      assert(current.compatibility.matched > 0, JSON.stringify(current.target));
      const saved = await tool("ota_report", {
        id,
        other: id,
        serial,
        user: 0,
      });
      assert.deepEqual(saved.source, saved.target);
      for (const [generation, identity] of [[99999, "replaced"], [null, "unknown"]]) {
        const copy = JSON.parse(fs.readFileSync(snapshot, "utf8"));
        if (generation === null) delete copy.meta.profileGenerations;
        else copy.meta.profileGenerations[0] = generation;
        const fixture = path.join(path.dirname(snapshot), Date.now() + "-otaTest.json");
        fs.writeFileSync(fixture, JSON.stringify(copy), { flag: "wx" });
        try {
          for (const name of ["ota_report", "changes"]) {
            const result = await tool(name, { id: path.basename(fixture), other: id, serial, user: 0 });
            assert.equal(result.mode, name);
            assert.equal(result.profile, 0);
            assert.equal(result.other, id);
            assert.equal(result.profileIdentity, identity);
            assert.equal(result.changes, null);
            assert.equal(result.versions, null);
            assert.equal(result.firmwareChanged, false);
            if (name === "ota_report") assert.equal(result.reactivated, null);
          }
          console.log("PASS snapshot fixture", identity);
        } finally {
          fs.unlinkSync(fixture);
        }
      }
      await assert.rejects(
        tool("ota_report", { id: "../bad.json", serial, user: 0 }),
        /Unknown snapshot/,
      );
      console.log(
        "OTA",
        current.target.firmware.basis,
        current.compatibility.matched,
        current.notices,
      );
      console.log(
        names.length,
        catalog.count,
        audit.family,
        audit.basis,
        audit.signals.length,
      );
      return;
    }
  }
  if (
    process.argv.includes("--engines-only") ||
    !process.argv.some((x) => x.endsWith("-only"))
  ) {
    const base = { serial, user: 0, package: pkg };
    const setup = await tool("dex_engines_setup");
    assert(setup.installed && setup.libraries.length === 9);
    const list = await tool("dex_methods", {
      ...base,
      query: "Landroidx/core/app/RemoteActionCompatParcelizer;->read(",
    });
    assert.equal(list.matches, 1);
    const { dex, descriptor } = list.rows[0];
    const args = { ...base, run: list.run, dex, descriptor, engines: true };
    const first = await tool("dex_compare", args);
    assert.equal(first.review.verified,false);
    assert.equal(first.review.preferred,"jadx");
    assert(first.controlFlow.calls > 0);
    assert.equal(first.alternatives.sameHandlerSequence,true);
    assert.match(first.smali, /\.method public static read\(/);
    assert.match(first.java, / read\(/);
    const check = (v, id, pattern) => {
      const alt = v.alternatives;
      console.log(
        id,
        alt.failure || alt.conversionFailure || alt.classBytes,
        alt.cfr?.status,
        alt.vineflower?.status,
      );
      assert.equal(alt.descriptor, id);
      for (const row of [alt.cfr, alt.vineflower]) {
        assert.equal(row.status, "parsed");
        assert.equal(row.syntaxErrors, 0);
        assert.equal(row.declarations, 1);
        assert.match(row.source, pattern);
      }
    };
    check(first, descriptor, / read\(/);
    const cached = await tool("dex_compare", args);
    assert.deepEqual(cached, { ...first, cacheHit: true });
    const plain = await tool("dex_compare", { ...args, engines: false });
    assert.equal(plain.alternatives, undefined);
    assert.equal(first.smali, plain.smali);
    if (process.argv.includes("--engines-only")) {
      const overloaded = await tool("dex_methods", {
        ...base,
        run: list.run,
        query: "AbstractResolvableFuture;->get(",
      });
      assert.equal(overloaded.matches, 2);
      for (const row of overloaded.rows) {
        const v = await tool("dex_compare", {
          ...args,
          dex: row.dex,
          descriptor: row.descriptor,
        });
        check(
          v,
          row.descriptor,
          row.descriptor.includes("get()") ? / get\(\)/ : / get\(long /,
        );
      }
      const abs =
        "Landroidx/versionedparcelable/VersionedParcel;->readField(I)Z";
      check(
        await tool("dex_compare", { ...args, descriptor: abs }),
        abs,
        /abstract boolean readField\(int /,
      );
      const constructors = await tool("dex_methods", {
        ...base,
        run: list.run,
        query: "AndroidParagraphIntrinsics;-><init>(",
      });
      assert.equal(constructors.matches, 1);
      const { dex, descriptor } = constructors.rows[0];
      const retryArgs = { ...args, dex, descriptor };
      const recovered = await tool("dex_compare", retryArgs);
      const retry = recovered.alternatives.vineflowerRetry;
      assert.equal(recovered.alternatives.vineflower.status, "stub");
      assert.equal(retry.status, "pseudocode");
      assert.equal(retry.syntaxErrors, 0);
      assert.equal(retry.explicitCatchAll, 5);
      assert.match(retry.source, /allocateWithoutConstructor\(PlaceholderSpan\.class\)/);
      assert.match(recovered.smali, /new-instance .*PlaceholderSpan;/);
      assert.equal(recovered.allocationScanLimited, false);
      assert.deepEqual(recovered.allocationThrows, [{
        allocationPc: 0x69a, allocationRegister: 0, throwPc: 0x69c,
        throwRegister: 43, throwValue: "null",
        type: "Landroidx/compose/ui/text/android/style/PlaceholderSpan;",
      }]);
      assert.deepEqual(await tool("dex_compare", retryArgs), {
        ...recovered, cacheHit: true,
      });
      console.log("PASS explicit exception handlers and allocation pseudocode");
      return;
    }
  }
  if (process.argv.includes("--library-only")) {
    const last = await tool("dex_sources", { serial, user: 0, package: pkg });
    await checkLibrary(last.run);
    const folder = require("node:path").join(
      process.env.LOCALAPPDATA,
      "store.chekak.droidtrim.lab",
      "exports",
    );
    const files = () => require("node:fs").readdirSync(folder).sort();
    const before = files();
    const cancelled = assert.rejects(
      tool("dex_export", { package: pkg, run: last.run, variant: "all" }),
      /cancelled/i,
    );
    await new Promise((resolve) => setTimeout(resolve, 150));
    const status = await tool("status");
    assert(status.busy);
    await tool("cancel");
    await cancelled;
    assert.deepEqual(files(), before);
    console.log("PASS export cancellation");
    return;
  }
  if (
    process.argv.includes("--apk-view-only") ||
    !process.argv.some((x) => x.endsWith("-only"))
  ) {
    const base = { serial, user: 0, package: pkg };
    const c = await tool("apk_certificates", base);
    assert(c.complete && c.allVerified && c.sameSigners);
    assert.equal(c.parts.length, 1);
    assert.match(c.parts[0].signers[0].sha256, /^[a-f0-9]{64}$/);
    const first = await tool("apk_resources", { ...base, kind: "string" });
    assert(first.complete);
    assert.equal(first.matches, first.kinds.string);
    assert.equal(first.next, 80);
    const page = await tool("apk_resources", {
      ...base,
      kind: "string",
      run: first.run,
      offset: first.next,
    });
    assert.equal(page.offset, 80);
    assert.equal(
      new Set([...page.rows, ...first.rows].map((r) => r.id + " " + r.config))
        .size,
      160,
    );
    const query = first.rows[0].id;
    const search = await tool("apk_resources", {
      ...base,
      query,
      run: first.run,
    });
    assert(search.matches > 0 && search.rows.some((r) => r.id === query));
    console.log(
      "resources",
      first.parts[0].entries,
      "strings",
      first.matches,
      "scheme",
      c.parts[0].schemes,
    );
    const split = { ...base, package: "com.android.vending" };
    const signed = await tool("apk_certificates", split);
    console.log(
      "signatures",
      signed.parts.length,
      signed.allVerified,
      signed.sameSigners,
      signed.parts.map((p) => p.failure || p.errors),
    );
    assert(
      signed.parts.length > 1 &&
        signed.complete &&
        signed.allVerified &&
        signed.sameSigners,
    );
    const tables = await tool("apk_resources", split);
    console.log(
      "split tables",
      tables.parts.map((p) => p.failure || p.entries || 0),
      tables.matches,
    );
    assert(tables.complete && tables.parts.length === signed.parts.length);
    assert.equal(
      tables.matches,
      tables.parts.reduce((n, x) => n + (x.entries || 0), 0),
    );
    await assert.rejects(
      tool("apk_resources", { ...split, offset: 80, run: first.run }),
      /stale APK/,
    );
    await tool("sync", { serial });
    if (process.argv.includes("--apk-view-only")) return;
  }
  if (
    process.argv.includes("--dex-index-only") ||
    !process.argv.some((x) => x.endsWith("-only"))
  ) {
    const base = { serial, user: 0, package: pkg };
    const c = await tool("dex_classes", {
      ...base,
      query: "Landroidx/core/app/RemoteActionCompatParcelizer;",
    });
    assert.equal(c.matches, 1);
    const { owner, dex } = c.rows[0];
    const filter = { ...base, run: c.run, dex, owner };
    const m = await tool("dex_methods", filter);
    assert.equal(m.matches, c.rows[0].methods);
    const descriptor = m.rows.find((r) =>
      r.descriptor.startsWith(owner + "->read("),
    ).descriptor;
    const sel = { ...base, run: c.run, dex, descriptor };
    const v = await tool("dex_compare", sel);
    assert.match(v.java, /RemoteActionCompat read\(/);
    assert.match(v.java, /}\s*$/);
    assert.match(v.smali, /\.method public static read\(/);
    const refs = await tool("dex_references", sel);
    assert(
      refs.rows.some(
        (r) => r.caller === descriptor && r.target.includes("->readField(I)Z"),
      ),
    );
    assert(
      refs.rows.every(
        (r) => r.caller === descriptor || r.target === descriptor,
      ),
    );
    await assert.rejects(
      tool("dex_compare", { ...sel, run: "stale" }),
      /stale APK/,
    );
    await tool("sync", { serial });
    assert.equal(v.variant, "auto");
    assert.equal(v.cacheHit, false);
    assert(
      v.instructions > 0 && v.codeUnits >= v.instructions && v.registers > 0,
    );
    const cached = await tool("dex_compare", sel);
    assert.deepEqual(cached, { ...v, cacheHit: true });
    console.log(c.classes, c.methods, c.bodies, refs.matches, v.quality);
    for (const variant of ["simple", "restructure", "fallback"]) {
      const alt = await tool("dex_compare", { ...sel, variant });
      assert.equal(alt.variant, variant);
      assert.equal(alt.cacheHit, false);
      assert.equal(alt.smali, v.smali);
      console.log(variant, alt.quality, alt.java?.length, alt.jadxErrors);
      assert.match(alt.java, / read\(/);
    }
    const target = refs.rows.find((r) =>
      r.target.endsWith("->readField(I)Z"),
    ).target;
    const def = await tool("dex_methods", {
      ...base,
      run: c.run,
      descriptor: target,
    });
    assert.equal(def.matches, 1);
    assert.equal(def.rows[0].body, false);
    const abs = await tool("dex_compare", {
      ...sel,
      descriptor: target,
      dex: def.rows[0].dex,
    });
    console.log("abstract", abs.quality, abs.java);
    assert.match(abs.smali, /abstract readField/);
    assert.equal(abs.instructions, 0);
    assert.match(
      abs.java,
      /^\s*public abstract boolean readField\(int \w+\);\s*$/,
    );
    assert(!abs.java.includes("readParcelable"));
    const inner = await tool("dex_compare", {
      ...sel,
      descriptor:
        "Landroidx/compose/foundation/AbstractClickableNode$applySemantics$1;->invoke()Ljava/lang/Object;",
    });
    console.log("nested", inner.quality, inner.java?.length);
    assert.match(inner.java, / invoke\(\)/);
    assert.match(inner.smali, / invoke\(\)/);
    const overloads = await tool("dex_methods", {
      ...base,
      run: c.run,
      query: "AbstractResolvableFuture;->get(",
    });
    assert.equal(overloads.matches, 2);
    for (const row of overloads.rows) {
      const view = await tool("dex_compare", {
        ...sel,
        descriptor: row.descriptor,
      });
      assert(view.smali.includes(row.descriptor.split("->")[1]));
      console.log(
        "overloaded",
        row.descriptor,
        view.quality,
        view.java?.length,
      );
      assert.match(
        view.java,
        row.descriptor.includes("get()") ? / get\(\)/ : / get\(long /,
      );
    }
    if (process.argv.includes("--dex-index-only")) {
      const cancel = assert.rejects(
        tool("dex_classes", { ...base, package: "com.android.vending" }),
        /cancelled/i,
      );
      await new Promise((resolve) => setTimeout(resolve, 3000));
      await tool("cancel");
      await cancel;
      console.log("PASS variants, references, overloads and cancellation");
    }
    if (process.argv.includes("--dex-index-only")) return;
  }
  if (
    process.argv.includes("--profile-links-only") ||
    !process.argv.some((x) => x.endsWith("-only"))
  ) {
    const packages = [
      pkg,
      "android.auto_generated_characteristics_rro",
      "com.android.vending",
      "com.android.settings",
      "com.android.systemui",
    ];
    const v = await tool("profile_dependencies", { serial, user: 0, packages });
    assert.equal(v.mode, "profile_dependencies");
    assert.equal(v.full, false);
    assert.deepEqual(
      v.nodes.map((x) => x.package),
      packages,
    );
    assert.equal(v.inspected, packages.length);
    assert(v.nodes.every((x) => x.versionChecked));
    assert(v.nodes[2].parts.length > 1);
    assert(
      v.manifestLinks.some((x) => x.kind === "overlay" && x.to === "android"),
    );
    console.log(
      "profile",
      v.inspected,
      "APK parts",
      v.nodes.reduce((n, x) => n + x.parts.length, 0),
      "DEX links",
      v.dexLinks.length,
      "issues",
      v.issues,
    );
    await assert.rejects(
      tool("profile_dependencies", { serial, user: 0, packages: [pkg, pkg] }),
      /distinct/,
    );
    if (process.argv.includes("--profile-links-only")) {
      const cancel = assert.rejects(
        tool("profile_dependencies", { serial, user: 0 }),
        /cancelled/,
      );
      await new Promise((resolve) => setTimeout(resolve, 3000));
      await tool("cancel");
      await cancel;
      console.log("PASS selected APK links and cancellation");
      return;
    }
  }
  if (safeOnly) {
    const args = { serial, user: 0, packages: [pkg] };
    const enabled = () =>
      adb("pm", "list", "packages", "-e", "--user", "0", pkg) ===
      "package:" + pkg;
    assert(enabled());
    await tool("policy", { mode: "read", serial });
    await assert.rejects(
      tool("safe_apply", { ...args, to: "Disabled" }),
      /Read only/,
    );
    await tool("policy", { mode: "advanced", serial });
    if (process.argv.includes("--outage")) {
      const control = (...args) =>
        execFileSync("adb", ["-s", serial, ...args], {
          encoding: "utf8",
          timeout: 10000,
        });
      const delay = () => new Promise((resolve) => setTimeout(resolve, 300));
      const pending = tool("safe_apply", { ...args, to: "Disabled" });
      let done = false;
      pending.then(
        () => {
          done = true;
        },
        () => {
          done = true;
        },
      );
      for (let i = 0; i < 240 && !done; i++) {
        await delay();
        if (
          adb("pm", "list", "packages", "-d", "--user", "0", pkg) ===
          "package:" + pkg
        )
          break;
      }
      assert(!done && !enabled());
      let result;
      try {
        console.log("pausing Api36 after disable");
        control("emu", "avd", "stop");
        control("reconnect");
        await tool("cancel");
        result = await pending;
        console.log(
          "offline recovery",
          result.applied,
          result.recovery?.verified,
          result.recovery?.items,
        );
        assert.equal(result.applied, false);
        assert.equal(result.recovery.verified, false);
        assert(result.snapshot);
      } finally {
        console.log("resuming Api36");
        control("emu", "avd", "start");
      }
      for (let i = 0; i < 90; i++) {
        await delay();
        if (
          execFileSync("adb", ["devices"], { encoding: "utf8" }).includes(
            serial + "\tdevice",
          )
        )
          break;
      }
      guard();
      assert(!enabled());
      await tool("sync", { serial });
      const restored = await tool("emergency_restore", {
        ...args,
        snapshot: result.snapshot,
      });
      assert(restored.recovery.verified && enabled());
      console.log(
        "PASS emergency restore after lost ADB",
        restored.recovery.health.Ok?.verdict,
      );
      await tool("policy", { mode: "read", serial });
      return;
    }
    let declined = false;
    const second = "com.android.dreams.basic";
    const secondEnabled = () =>
      adb("pm", "list", "packages", "-e", "--user", "0", second) ===
      "package:" + second;
    assert(secondEnabled());
    let finished = false;
    const batch = tool("safe_apply", {
      ...args,
      to: "Disabled",
      packages: [pkg, second],
    }).finally(() => {
      finished = true;
    });
    batch.catch(() => {});
    for (let i = 0; i < 240 && !finished; i++) {
      await new Promise((resolve) => setTimeout(resolve, 300));
      if (
        adb("pm", "list", "packages", "-d", "--user", "0", pkg) ===
        "package:" + pkg
      ) {
        await tool("cancel");
        break;
      }
    }
    const interrupted = await batch;
    console.log(
      "batch cancellation",
      interrupted.error,
      interrupted.recovery?.items,
    );
    assert.equal(interrupted.applied, false);
    assert.equal(interrupted.recovery.verified, true);
    assert.deepEqual(
      interrupted.recovery.items.map((x) => x.package),
      [pkg],
    );
    assert(enabled() && secondEnabled());
    await tool("sync", { serial });
    for (const to of ["Disabled", "Uninstalled", "Uninstalled"]) {
      const v = await tool("safe_apply", { ...args, to });
      console.log(
        "result",
        to,
        v.applied,
        v.error,
        v.recovery?.verified,
        v.steps.map((x) => x.to),
      );
      assert(v.archives[0].digest && v.snapshot);
      assert(v.steps.every((x) => x.health.verdict === "ok"));
      if (!v.applied) {
        assert.match(v.error, /cancelled/);
        assert.equal(v.recovery.verified, true);
        assert(enabled());
        assert(!declined);
        declined = true;
        continue;
      }
      assert.equal(v.steps.at(-1).to, to);
      assert(!enabled());
      if (to === "Uninstalled")
        assert(
          !adb("pm", "list", "packages", "--user", "0", pkg).includes(pkg),
        );
      const r = await tool("emergency_restore", {
        ...args,
        snapshot: v.snapshot,
      });
      assert.equal(r.recovery.verified, true);
      assert.equal(r.recovery.health.Ok.verdict, "ok");
      assert.equal(r.recovery.complete, true);
      assert.equal(r.recovery.finalScanError, null);
      assert(
        r.recovery.items.every(
          (item) => item.stepVerified && item.finalState === "Enabled",
        ),
      );
      assert(enabled());
      console.log("PASS restored", to);
    }
    assert(declined);
    await tool("policy", { mode: "read", serial });
    console.log("PASS safe batch, cancel and emergency restore");
    return;
  }
  if (healthOnly || !process.argv.some((x) => x.endsWith("-only"))) {
    const args = { serial, user: 0 };
    const health = await tool("system_health", args);
    assert.equal(health.mode, "system_health");
    assert.equal(health.profile, 0);
    const checks = Object.fromEntries(
      health.checks.map((x) => [x.key, x.state]),
    );
    console.log(
      "API",
      adb("getprop", "ro.build.version.sdk"),
      health.verdict,
      checks,
    );
    assert.equal(Object.keys(checks).length, 13);
    for (const key of [
      "adb",
      "boot",
      "systemUi",
      "profiles",
      "packageManager",
      "activityManager",
      "inputManager",
      "settings",
      "launcher",
      "keyboard",
    ])
      assert.equal(checks[key], "ok", key);
    assert.equal(
      checks.telephony,
      adb("pm", "list", "features").includes(
        "feature:android.hardware.telephony",
      )
        ? "ok"
        : "notApplicable",
    );
    await assert.rejects(
      tool("system_health", { serial, user: 900 }),
      /Profile mismatch/,
    );
    if (healthOnly) {
      const cli = JSON.parse(
        execFileSync(
          exe,
          ["--call", "system_health", JSON.stringify(args)],
          { encoding: "utf8", timeout: 120000 },
        ),
      );
      assert.deepEqual(cli, health);
      console.log("PASS system_health MCP and CLI");
      if (process.argv.includes("--disconnect-health")) {
        guard();
        assert.equal(serial, "emulator-5590");
        execFileSync("adb", ["-s", serial, "emu", "kill"]);
        for (let i = 0; i < 60; i++) {
          if (
            !execFileSync("adb", ["devices"], { encoding: "utf8" }).includes(
              serial,
            )
          )
            break;
          await new Promise((resolve) => setTimeout(resolve, 500));
        }
        assert(
          !execFileSync("adb", ["devices"], { encoding: "utf8" }).includes(
            serial,
          ),
        );
        const offline = await tool("system_health", args);
        assert.equal(offline.verdict, "failed");
        assert.deepEqual(offline.checks, [
          { key: "adb", state: "failed", detail: "offline" },
        ]);
        console.log("PASS no cached results on disconnect");
      }
      return;
    }
  }
  if (
    !process.argv.includes("--links-only") &&
    !process.argv.includes("--manifest-only")
  ) {
    const inventory = () =>
      ["-d", "-e", "-u"].map((x) =>
        adb("pm", "list", "packages", "-s", x, "--user", "0")
          .split("\n")
          .sort(),
      );
    const before = inventory();
    const base = { serial, user: 0 };
    for (const [name, args] of [
      ["predict_impact", { package: "com.android.systemui" }],
      ["simulate_removal", { packages: [pkg, "com.android.settings"] }],
      [
        "validate_plan",
        { packages: [pkg, "com.android.settings"], to: "Disabled" },
      ],
    ]) {
      const v = await tool(name, { ...base, ...args });
      assert.equal(v.mode, name);
      assert.equal(v.readOnly, true);
      assert.equal(v.verdict, "blocked");
      assert(v.targets.some((t) => t.blocks.includes("protected")));
      assert(
        v.targets.every(
          (t) => t.parts.length && t.to === (args.to || "Uninstalled"),
        ),
      );
      assert.equal(v.targets.length, args.packages?.length || 1);
      if (name === "predict_impact")
        assert.equal(v.targets[0].features.notifications, "possible");
      console.log(
        name,
        v.targets.length,
        v.verdict,
        v.manifestLinks.length,
        "links",
        v.issues.length,
        "issues",
      );
    }
    await assert.rejects(
      tool("simulate_removal", { ...base, packages: [pkg, pkg] }),
      /distinct/,
    );
    await assert.rejects(
      tool("validate_plan", { ...base, packages: [pkg], to: "Enabled" }),
      /Invalid arguments/,
    );
    assert.deepEqual(inventory(), before);
    if (process.argv.includes("--impact-only")) {
      console.log("PASS unchanged inventory");
      return;
    }
  }
  const splitTest = process.argv.includes("--manifest-only");
  if (!process.argv.includes("--links-only")) {
    const name = splitTest ? "com.android.vending" : pkg;
    const paths = adb("pm", "path", "--user", "0", name)
      .split("\n")
      .filter((x) => x.startsWith("package:"));
    if (splitTest) assert(paths.length > 1);
    const target = { serial, user: 0, package: name };
    const m = await tool("apk_manifest", target);
    const c = await tool("apk_components", target);
    assert.equal(m.parts.length, paths.length);
    assert.equal(m.parts[0].split, "");
    assert.equal(new Set(m.parts.map((x) => x.split)).size, paths.length);
    assert.deepEqual(
      m.parts.map((x) => x.file.sha256),
      c.parts.map((x) => x.file.sha256),
    );
    for (const part of m.parts) assert.equal(part.manifest.attrs.package, name);
    const components = c.parts.flatMap((x) => x.components);
    assert(components.some((x) => x.kind === "activity"));
    const providers = components.filter((x) => x.authorities.length);
    const filters = components.flatMap((x) => x.filters);
    if (splitTest) {
      assert(providers.length && filters.length);
      assert(
        c.parts.some((x) =>
          x.declarations.some((e) => e.tag === "uses-permission"),
        ),
      );
      console.log(
        "PASS APKs",
        paths.length,
        "components",
        components.length,
        "providers",
        providers.length,
        "filters",
        filters.length,
      );
      return;
    }
  }
  if (process.argv.includes("--links-only")) {
    const links = await tool("package_links", { serial, user: 0 });
    const groups = Object.values(links.sharedUsers);
    assert(groups.length);
    const pair = links.items.find((x) => x.kind === "overlay");
    assert(pair);
    assert(
      links.externalLibraries.some((x) =>
        x.evidence.includes("trichromelibrary version:"),
      ),
    );
    console.log(
      "scanned",
      links.scanned,
      "UID groups",
      groups.length,
      "overlay",
      pair,
    );
    const targets = [
      ["dependency_tree", pair?.from, pair?.to],
      ["dependency_paths", pair?.to, pair?.from],
    ];
    for (const [mode, root, expected] of targets) {
      const result = await tool(mode, {
        serial,
        user: 0,
        package: root || groups[0][0],
      });
      assert.equal(result.mode, mode);
      if (expected)
        assert(result.nodes.some((x) => x.id === expected && x.distance === 1));
      else assert(result.related.some((x) => x.kind === "sharedUid"));
      assert.equal(result.explorer.node, root);
      const args = {
        serial,
        user: 0,
        package: root,
        node: expected,
        declaredOnly: true,
        query: root,
        page: 0,
      };
      const next = await tool(mode, args);
      assert(next.declaredOnly);
      assert(next.dependencies.every((e) => e.confidence === "declared"));
      assert.deepEqual(next.explorer.path, [pair.from, pair.to]);
      assert(
        next.explorer.items.some(
          (n) =>
            n.id === root &&
            n.edges.some(
              (e) =>
                e.kind === "overlay" &&
                e.from === pair.from &&
                e.to === pair.to,
            ),
        ),
      );
      guard();
      const cli = JSON.parse(
        execFileSync(exe, ["--call", mode, JSON.stringify(args)], {
          encoding: "utf8", timeout: 90000, maxBuffer: 16 * 1024 * 1024,
        }),
      );
      assert.deepEqual(cli.explorer, next.explorer);
      assert.deepEqual(cli.nodes, next.nodes);
      assert.deepEqual(cli.dependencies, next.dependencies);
      console.log(
        mode,
        result.root,
        "nodes",
        result.nodes.length,
        "cycles",
        result.cycles.length,
      );
    }
    await assert.rejects(
      tool("dependency_paths", { serial, user: 999, package: pkg }),
      /Profile mismatch/,
    );
    await assert.rejects(
      tool("dependency_tree", { serial, user: 0 }),
      /Invalid arguments/,
    );
    await assert.rejects(
      tool("dependency_tree", {
        serial,
        user: 0,
        package: pair.from,
        node: "no.such.package.zzzz",
      }),
      /outside traversal/,
    );
    await assert.rejects(
      tool("dependency_paths", {
        serial,
        user: 0,
        package: pair.to,
        page: 999999,
      }),
      /out of range/,
    );
    const g = await tool("graph", { serial, user: 0, package: pair.from });
    assert.equal(g.mode, "graph");
    assert.equal(g.root, pair.from);
    const firstPage = await tool("dependency_paths", {
      serial,
      user: 0,
      package: pair.to,
      declaredOnly: true,
    });
    assert(firstPage.explorer.pages > 1);
    const nextPage = await tool("dependency_paths", {
      serial,
      user: 0,
      package: pair.to,
      declaredOnly: true,
      page: 1,
    });
    assert.equal(nextPage.explorer.page, 1);
    assert(nextPage.explorer.items.length > 0);
    assert(
      !nextPage.explorer.items.some((n) =>
        firstPage.explorer.items.some((x) => x.id === n.id),
      ),
    );
    console.log(
      "PASS pages",
      firstPage.explorer.total,
      firstPage.explorer.pages,
    );
    console.log("PASS interactive graph MCP and CLI");
    console.log("PASS directed links");
    return;
  }
  assert.deepEqual(
    s.profiles.map((p) => p.id),
    [0, 10],
  );
  assert.equal(
    (await tool("profile", { serial, user: 0, retry: true })).profile,
    0,
  );
  const target = {
    serial,
    user: 0,
    packages: [pkg],
    to: "Disabled",
    all: true,
  };
  const comparison = await tool("compare_packages", {
    serial,
    user: 0,
    packages: [pkg, "com.android.vending"],
  });
  assert.equal(comparison.partial, false);
  assert.equal(comparison.packages.length, 2);
  let q = await tool("packages", { query: pkg, state: "Enabled" });
  assert.equal(q.items[0].p, pkg);
  assert.equal((await tool("details", { package: pkg })).details.s, "Enabled");
  assert.deepEqual(
    (await tool("select", { mode: "replace", packages: [pkg] })).selected,
    [pkg],
  );
  const txt = (await tool("files", { action: "export", inline: true })).text;
  assert.equal(txt, pkg);
  const imported = await tool("files", {
    action: "txt",
    inline: true,
    text: "\ufeff" + txt + "\r\n\n" + txt + "\ninvalid id\nmissing.app",
  });
  assert.deepEqual(imported, {
    selected: [pkg],
    skipped: ["invalid id", "missing.app"],
  });
  const report = await tool("files", { action: "report", inline: true });
  assert(!JSON.stringify(report).includes(serial));
  assert.equal(report.profiles.length, 2);
  const pref = (await tool("status")).settings;
  assert.equal(
    (await tool("settings", { key: "light", value: !pref.light })).settings
      .light,
    !pref.light,
  );
  await tool("settings", { key: "light", value: pref.light });
  assert.equal((await tool("navigate", { page: "settings" })).tab, 3);
  for (let target of ["UAD", "NG"]) {
    let result = await tool("update", { target });
    const catalog = result.catalogs.find((c) => c.format === target);
    assert(catalog.size > 1000);
    console.log("catalog", target, catalog.size, catalog.rejected.length);
  }
  await tool("navigate", { page: "apps" });
  const path = await tool("snapshot", { action: "save", serial });
  const id = require("node:path").basename(path);
  assert((await tool("snapshot", { action: "list", serial })).includes(id));
  if (fresh) {
    assert.equal((await tool("status")).policy, "advanced");
  } else {
    await tool("policy", { mode: "read", serial });
    assert.equal((await tool("preview", target)).applicable.length, 0);
    assert.equal((await tool("policy", { mode: "safe", serial })).mode, "safe");
  }
  assert.equal(
    (await tool("preview", { ...target, packages: ["com.android.systemui"] }))
      .applicable.length,
    0,
  );
  await tool("navigate", { page: "center" });
  const knowledge = await tool("knowledge_update", { action: "status" });
  assert.equal(knowledge.builtin, require("../knowledge/catalog.json").version);
  assert.match(knowledge.currentDigest, /^[a-f0-9]{64}$/);
  for (const name of [
    "knowledge",
    "activity",
    "analyze_device",
    "recommend",
    "trash",
    "storage",
    "health_check",
  ])
    await tool(name);
  for (const name of [
    "assess_risk",
    "dependencies",
    "explain_package",
    "permissions",
    "metadata",
    "backup_apk",
  ]) {
    let result = await tool(
      name,
      ["assess_risk", "backup_apk"].includes(name)
        ? { packages: [pkg] }
        : { package: pkg },
    );
    if (name === "backup_apk") {
      await verifyBackup(result);
    }
    if (name === "metadata") {
      assert(result.metadata.label);
      assert(result.metadata.icon?.startsWith("data:image/png"));
    }
  }
  assert((await tool("firmware")).length);
  assert((await tool("scenario")).packages.includes(pkg));
  assert(
    (await tool("graph", { package: pkg })).nodes.some((x) => x.id === pkg),
  );
  assert((await tool("package_links")).scanned > 0);
  for (const name of ["dependency_tree", "dependency_paths"]) {
    const result = await tool(name, { serial, user: 0, package: pkg });
    assert.equal(result.nodes[0].id, pkg);
    assert.equal(result.mode, name);
    assert(result.scanned > 0);
  }
  const audit = await tool("oem_audit");
  assert.equal(audit.profiles.length, 2);
  assert(Array.isArray(audit.unreadable));
  assert(
    audit.profiles.every(
      (p) => Array.isArray(p.unavailableRoles) && !p.roleProbeSkipped,
    ),
  );
  assert(audit.profiles.every((p) => p.complete && p.protected.length));
  console.log(
    "OEM",
    audit.family,
    audit.signals.length,
    "signals",
    audit.profiles.map((p) => p.protected.length),
  );
  const oem = await tool("oem_profile");
  assert.equal(oem.profiles.length, 2);
  const jadxSetup = await tool("jadx_setup");
  assert(jadxSetup.installed);
  const notices = require("node:fs").readFileSync(
    require("node:path").join(__dirname, "../packaging/JADX-NOTICES.txt"),
  );
  assert.equal(jadxSetup.noticeSha256, require("node:crypto").createHash("sha256").update(notices).digest("hex"));
  assert.deepEqual(require("node:fs").readFileSync(jadxSetup.noticeFile), notices);
  const dec = await tool("decompile_dex", { package: pkg, mode: "quality" });
  console.log("JADX", dec.javaFiles, "files, partial:", dec.partial);
  assert(dec.javaFiles > 0);
  console.log(JSON.stringify(dec.quality));
  await checkLibrary(dec.run);
  const pendingFiles = await tool("dex_sources", {
    package: pkg,
    run: dec.run,
    remaining: true,
  });
  assert.equal(
    pendingFiles.sources.length,
    Math.min(50, dec.quality.remainingFiles),
  );
  if (pendingFiles.sources.length) {
    const raw = await tool("dex_sources", {
      package: pkg,
      run: dec.run,
      index: pendingFiles.sources[0].index,
      variant: "fallback",
    });
    assert(raw.source.length && raw.variant === "fallback");
  }
  const list = await tool("dex_sources", {
    package: pkg,
    run: dec.run,
    query: ".java",
  });
  assert(list.sources.length);
  const source = await tool("dex_sources", {
    package: pkg,
    run: dec.run,
    index: list.sources[0].index,
  });
  assert(source.source.length);
  const measurements = await tool("performance", {
    action: "record",
    samples: 2,
    intervalMs: 1000,
    serial,
  });
  assert.equal(measurements.samples.length, 2);
  const pp = await tool("privacy_profile", {
    serial,
    user: 0,
    package: pkg,
    preset: "background",
    action: "preview",
  });
  assert.equal(pp.verified, false);
  const privacy = await tool("privacy_report", {
    serial,
    user: 0,
    package: pkg,
  });
  assert.equal(privacy.mode, "privacy_report");
  assert.equal(privacy.package, pkg);
  const dex = await tool("dex_scan", { package: pkg });
  assert(dex.analysis[0].dex[0].classes > 0);
  const verified = await tool("verify_apk", { package: pkg });
  assert(
    verified.signers.length &&
      verified.abiSupported &&
      verified.packageMatches &&
      verified.sdkSupported &&
      verified.sameBuild,
  );
  if (!fresh) await tool("wireless", { action: "discover" });
  assert(Array.isArray(await tool("wireless", { action: "list" })));
  assert.equal(
    (await tool("reactivation_history", { serial })).mode,
    "reactivation_history",
  );
  assert.equal((await tool("ota_report", { id })).firmwareChanged, false);
  const before = await tool("changes", { id });
  assert.deepEqual(
    before.versions.filter((x) => x.package === pkg),
    [],
  );
  assert.deepEqual(before.ratings, []);
  await tool("compare_devices", { other: "emulator-5588" });
  await tool("view", { compact: true, sort: "name" });
  await tool("presets", { action: "save", name: "lab", packages: [pkg] });
  assert.deepEqual(
    (await tool("presets", { action: "load", name: "lab" })).selected,
    [pkg],
  );
  await tool("presets", { action: "delete", name: "lab" });
  let plan = await tool("preview", target);
  assert.equal(plan.applicable.length, 2);
  const cancelled = assert.rejects(tool("apply", target), /cancelled/);
  await new Promise((r) => setTimeout(r, 500));
  await tool("cancel");
  await cancelled;
  await tool("sync", { serial });
  let applied = await tool("apply", target);
  assert.deepEqual(
    applied.result.map((x) => x.result.Ok),
    ["Disabled", "Disabled"],
  );
  assert.equal((await tool("changes", { id })).changes.length, 1);
  assert.equal(
    (await tool("rollback", { action: "preview" })).applicable.length,
    2,
  );
  assert.equal(
    (await tool("rollback", { action: "apply", serial })).counts.verified,
    2,
  );
  assert.equal((await tool("apply", target)).counts.verified, 2);
  const subset = await tool("restore_selected", {
    action: "preview",
    serial,
    user: 0,
    packages: [pkg],
    snapshot: id,
  });
  assert.deepEqual(
    subset.applicable.map((g) => g.user),
    [0],
  );
  let diff = await tool("snapshot", { action: "compare", serial, id });
  assert.deepEqual(
    diff.applicable.map((g) => g.user),
    [0, 10],
  );
  let restored = await tool("snapshot", { action: "restore", serial, id });
  assert.deepEqual(
    restored.result.map((x) => x.result.Ok),
    ["Enabled", "Enabled"],
  );
  assert.equal(
    (await tool("snapshot", { action: "compare", serial, id })).applicable
      .length,
    0,
  );
  assert(
    (await tool("history", { limit: 500 })).some(
      (x) => x.entry.goal?.package === pkg,
    ),
  );
  await verifyRecovery(target);
  assert.deepEqual(names.filter((n) => !passed.has(n)), []);
  console.log("PASS", passed.size, "MCP tools");
}
main()
  .catch((e) => {
    console.error(e.message, e.stack.split("\n").at(-1));
    process.exitCode = 1;
  })
  .finally(() => app.stdin.end());
