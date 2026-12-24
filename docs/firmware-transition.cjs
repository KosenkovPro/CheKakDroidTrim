// Two real SDK system images, one disposable userdata disk. No OTA package.
const { guard, main, serial } = require("./tasks-lab.cjs");
const { execFileSync } = require("node:child_process");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const exe = process.env.TRIM_COVERAGE_EXE;
const avd = path.resolve(process.env.ANDROID_AVD_HOME);
const identifier = JSON.parse(process.env.TAURI_CONFIG).identifier;
assert.match(identifier, /^store\.chekak\.droidtrim\.firmwaretest\d+$/);
assert.equal(process.platform, "win32");
assert.equal(process.env.TRIM_FIRMWARE_AVD, serial);
assert.match(path.basename(avd), /^sdk-transition-[a-z0-9]+$/);
const state = path.join(avd, "baseline.json");
const targets = [
  [0, "com.android.egg"],
  [10, "com.android.dreams.basic"],
];
const phase = process.argv[2];
assert(["before", "after", "verify"].includes(phase));
const initial = phase === "before";
const adb = (...args) =>
  execFileSync("adb", ["-s", serial, ...args], {
    encoding: "utf8",
    timeout: 20000,
  }).trim();
const shell = (...args) => adb("shell", ...args);
function check() {
  guard();
  assert.equal(
    adb("emu", "avd", "path").split(/\r?\n/)[0].trim(),
    path.join(avd, "Api36.avd"),
  );
  assert.equal(
    shell("getprop", "ro.build.version.incremental"),
    initial ? "13193326" : "13818094",
  );
  const users = shell("pm", "list", "users");
  assert.deepEqual(
    [...users.matchAll(/UserInfo\{(\d+):/g)].map((m) => Number(m[1])),
    [0, 10],
  );
  assert.match(users, /10:TrimFirmware:/);
}
function enabled(id, pkg) {
  for (const [flag, value] of [
    ["-e", true],
    ["-d", false],
  ])
    if (
      shell("pm", "list", "packages", "-s", flag, "--user", String(id), pkg) ===
      "package:" + pkg
    )
      return value;
  throw Error("Missing package " + pkg);
}
function set(index, on) {
  check();
  const [id, pkg] = targets[index];
  if (enabled(id, pkg) !== on)
    shell("pm", on ? "enable" : "disable-user", "--user", String(id), pkg);
  assert.equal(enabled(id, pkg), on);
}
function cli(name, args) {
  check();
  return JSON.parse(
    execFileSync(
      exe,
      [
        "--call",
        name,
        JSON.stringify({ serial, ...args }),
        "--allow-tools",
        name,
      ],
      { encoding: "utf8", timeout: 120000, maxBuffer: 8 << 20 },
    ),
  );
}
async function verify() {
  check();
  const baseline = JSON.parse(fs.readFileSync(state, "utf8"));
  assert.equal(identifier, baseline.identifier);
  assert(targets.every((t) => enabled(...t)));
  const reports = {};
  await main({
    names: ["profile", "snapshot", "ota_report", "changes"],
    async session({ rpc, status }) {
      assert.equal((await status()).policy, "read");
      const call = async (name, args) => {
        check();
        const reply = await rpc("tools/call", {
          name,
          arguments: { serial, ...args },
        });
        assert(!reply.isError, reply.content[0].text.slice(0, 200));
        return JSON.parse(reply.content[0].text);
      };
      const ids = await call("snapshot", { action: "list" });
      assert.equal(ids.length, 2);
      assert.equal(ids[1], baseline.id);
      const folder = path.join(
        process.env.LOCALAPPDATA,
        identifier,
        "backups",
        require("node:crypto")
          .createHash("sha256")
          .update(serial)
          .digest("hex"),
      );
      const [current, previous] = ids.map((id) =>
        JSON.parse(fs.readFileSync(path.join(folder, id), "utf8")),
      );
      for (const [user] of targets) {
        await call("profile", { user });
        const args = { id: ids[1], other: ids[0], user };
        const result = await call("ota_report", args);
        const diff = await call("changes", args);
        assert.deepEqual(result.versionChanges, diff.versionChanges);
        const a = previous.meta.versions[user],
          b = current.meta.versions[user];
        const groups = result.versionChanges;
        const names = (rows) => rows.map((r) => r.package).sort();
        const common = Object.keys(a).filter((k) => Object.hasOwn(b, k));
        assert.deepEqual(
          names(groups.higher),
          common.filter((k) => BigInt(b[k]) > BigInt(a[k])).sort(),
        );
        assert.deepEqual(
          names(groups.lower),
          common.filter((k) => BigInt(b[k]) < BigInt(a[k])).sort(),
        );
        assert.deepEqual(
          names(groups.added),
          Object.keys(b)
            .filter((k) => !Object.hasOwn(a, k))
            .sort(),
        );
        assert.deepEqual(
          names(groups.missing),
          Object.keys(a)
            .filter((k) => !Object.hasOwn(b, k))
            .sort(),
        );
        assert.deepEqual(groups.unknown, []);
        const affected = new Set([
          ...names(result.changes),
          ...names(groups.higher),
          ...names(groups.lower),
        ]);
        assert.equal(result.compatibility.affected, affected.size);
        assert.deepEqual(
          result.compatibility.untestedChanges.slice().sort(),
          [...affected]
            .filter(
              (k) =>
                !result.compatibility.evidence.some((e) => e.package === k),
            )
            .sort(),
        );
        const reverse = await call("ota_report", {
          ...args,
          id: ids[0],
          other: ids[1],
        });
        assert.deepEqual(
          names(reverse.versionChanges.lower),
          names(groups.higher),
        );
        assert.deepEqual(
          names(reverse.versionChanges.missing),
          names(groups.added),
        );
        console.log(
          "PASS profile",
          user,
          Object.fromEntries(
            Object.entries(groups).map(([k, v]) => [k, v.length]),
          ),
          "affected",
          affected.size,
          "untested",
          result.compatibility.untestedChanges.length,
        );
        if (user === 0) Object.assign(reports, { args, result, diff });
      }
      await call("profile", { user: 0 });
    },
  });
  assert.deepEqual(cli("ota_report", reports.args), reports.result);
  assert.deepEqual(cli("changes", reports.args), reports.diff);
  assert(targets.every((t) => enabled(...t)));
  console.log("PASS CLI/MCP version groups");
}

async function run() {
  if (phase === "verify") return verify();
  check();
  const build = shell("getprop", "ro.build.fingerprint");
  const patch = shell("getprop", "ro.build.version.security_patch");
  console.log(phase, build, patch);
  if (initial) {
    assert(!fs.existsSync(state));
    assert(!fs.existsSync(path.join(process.env.LOCALAPPDATA, identifier)));
    assert(targets.every((t) => enabled(...t)));
  }
  const old = initial ? null : JSON.parse(fs.readFileSync(state, "utf8"));
  if (old) {
    assert.equal(old.identifier, identifier);
    assert.notEqual(old.build, build);
    assert.notEqual(old.patch, patch);
    const observed = targets.map((t) => enabled(...t));
    console.log("Enabled after upgrade before test changes", observed);
    assert.deepEqual(observed, [false, false]);
    const upgrade = shell(
      "logcat -b all -d -s PackageManager:I | grep 'Upgrading from'",
    );
    assert(
      upgrade
        .split(/\r?\n/)
        .some(
          (line) =>
            line.includes("(" + old.build + ") to ") &&
            line.includes("(" + build + ")"),
        ),
    );
    console.log("PASS PackageManager upgrade record");
  }
  let success = false;
  try {
    if (initial) {
      set(0, false);
      set(1, false);
    } else set(1, true); // Controlled return after boot, before app synchronization.
    let report;
    await main({
      names: [
        "profile",
        "snapshot",
        "ota_report",
        "changes",
        "oem_audit",
        "reactivation_history",
      ],
      async session({ rpc, status }) {
        const call = async (name, args = {}) => {
          check();
          const v = await rpc("tools/call", {
            name,
            arguments: { serial, ...args },
          });
          assert.equal(v.isError, false, v.content[0].text.slice(0, 200));
          return JSON.parse(v.content[0].text);
        };
        assert.equal((await status()).policy, "read");
        const audit = await call("oem_audit");
        assert.deepEqual(
          audit.profiles.filter((p) => p.complete).map((p) => p.user),
          [0, 10],
        );
        assert.equal(
          audit.firmware.properties["ro.build.version.security_patch"],
          patch,
        );
        console.log("OEM", audit.family, audit.basis, audit.firmware.basis);
        const history = await call("reactivation_history");
        const file = await call("snapshot", { action: "save" });
        const id = path.basename(file);
        const data = JSON.parse(fs.readFileSync(file, "utf8"));
        assert.equal(data.props["ro.build.fingerprint"], build);
        const generations = data.meta.profileGenerations;
        assert.deepEqual(generations, { 0: 0, 10: 10 });
        for (const [user, pkg] of targets) {
          const entry = data.users
            .find((u) => u.id === user)
            .packages.find((p) => p.name === pkg);
          assert.equal(
            entry.state,
            !initial && user === 10 ? "Enabled" : "Disabled",
          );
        }
        if (initial) {
          assert.equal(history.unread, 0);
          fs.writeFileSync(
            state,
            JSON.stringify({ identifier, id, build, patch, generations }),
            { flag: "wx" },
          );
          return;
        }
        assert.deepEqual(generations, old.generations);
        for (const [user, pkg] of targets) {
          const event = history.events.find(
            (e) => e.profile === user && e.from === old.build && e.to === build,
          );
          assert(event);
          assert.equal(event.generation, generations[user]);
          assert.equal(
            event.changes.some(
              (c) => c.package === pkg && c.before === "Disabled",
            ),
            user === 10,
          );
          await call("profile", { user });
          const args = { id: old.id, other: id, user };
          const result = await call("ota_report", args);
          assert.equal(result.firmwareChanged, true);
          assert.equal(result.source.fingerprint, old.build);
          assert.equal(result.target.fingerprint, build);
          assert.equal(result.profileIdentity, "matched");
          assert(
            result.properties.some(
              (p) =>
                p.key === "ro.build.version.security_patch" &&
                p.before === old.patch &&
                p.after === patch,
            ),
          );
          assert.equal(
            result.reactivated.some((c) => c.package === pkg),
            user === 10,
          );
          const diff = await call("changes", args);
          assert.deepEqual(diff.changes, result.changes);
          assert.deepEqual(diff.versions, result.versions);
          console.log(
            "Profile",
            user,
            "states",
            result.changes.length,
            "versions",
            result.versions?.length,
            "added",
            result.added.length,
            "missing",
            result.missing.length,
            "reactivated",
            result.reactivated.length,
          );
          if (user === 0) report = { args, result };
          const reverse = await call("ota_report", {
            ...args,
            id,
            other: old.id,
          });
          assert(reverse.notices.includes("order"));
          assert.equal(reverse.reactivated, null);
        }
        await call("profile", { user: 0 });
      },
    });
    if (!initial) {
      assert.deepEqual(cli("ota_report", report.args), report.result);
      set(0, true);
      const history = cli("reactivation_history", {});
      assert(
        history.events.some(
          (e) =>
            e.profile === 0 &&
            e.from === build &&
            e.to === build &&
            e.changes.some(
              (c) => c.package === targets[0][1] && c.before === "Disabled",
            ),
        ),
      );
      console.log("PASS CLI/MCP report parity and same-build return");
    }
    success = true;
  } finally {
    if (!initial || !success) {
      set(0, true);
      set(1, true);
    }
  }
  console.log("PASS", phase);
}
run().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
