// Opt-in Windows lab only. Every application write still needs the desktop dialog.
const { main, guard, serial } = require("./tasks-lab.cjs");
const { execFileSync } = require("node:child_process");
const { createHash } = require("node:crypto");
const path = require("node:path");
const fs = require("node:fs");
const assert = require("node:assert/strict");
const pkg = "com.android.egg";
const users = [0, 10];
function shell(...args) {
  guard();
  return execFileSync("adb", ["-s", serial, "shell", ...args], {
    encoding: "utf8",
    timeout: 15000,
  }).trim();
}
function checkUsers() {
  const list = shell("pm", "list", "users");
  assert.deepEqual(
    [...list.matchAll(/UserInfo\{(\d+):/g)].map((m) => +m[1]),
    users,
  );
  assert(list.includes("10:TrimRollbackTest:"));
}
function inventory() {
  checkUsers();
  return users.map((user) =>
    ["-e", "-d"].map((flag) =>
      shell("pm", "list", "packages", "-s", flag, "--user", String(user))
        .split(/\r?\n/)
        .filter(Boolean)
        .sort(),
    ),
  );
}
function expectState(baseline, disabled) {
  const expected = structuredClone(baseline);
  for (const [i, user] of users.entries()) {
    const [enabled, off] = expected[i];
    const index = enabled.indexOf("package:" + pkg);
    assert(index >= 0);
    if (disabled.includes(user)) {
      off.push(...enabled.splice(index, 1));
      off.sort();
    }
  }
  assert.deepEqual(inventory(), expected);
}
async function run() {
  assert.equal(process.env.TRIM_ROLLBACK_AVD, serial);
  const identifier = JSON.parse(process.env.TAURI_CONFIG).identifier;
  assert.match(identifier, /^store\.chekak\.droidtrim\.rollbacklive\d+$/);
  assert(process.env.TRIM_COVERAGE_EXE);
  const baseline = inventory();
  expectState(baseline, []);
  // Create a fresh lab fixture only. Never reuse an installed profile.
  const root = path.join(process.env.LOCALAPPDATA, identifier);
  fs.mkdirSync(root);
  const mode = path.join(
    root,
    "mode-" + createHash("sha256").update(serial).digest("hex"),
  );
  fs.writeFileSync(mode, "safe", { flag: "wx" });
  try {
    await main({
      names: ["apply", "rollback", "policy", "cancel", "snapshot", "sync"],
      async session({ rpc, status, pause }) {
        const call = async (name, args, failure = false) => {
          guard();
          const reply = await rpc("tools/call", { name, arguments: args });
          assert.equal(
            reply.isError,
            failure,
            reply.content[0].text.slice(0, 300),
          );
          return JSON.parse(reply.content[0].text);
        };
        const initial = await status();
        assert.equal(initial.serial, serial);
        assert.equal(initial.profile, 0);
        assert.equal(initial.policy, "safe");
        assert(!initial.stale && !initial.busy);
        const list = () => call("rollback", { serial, action: "list" });
        const snapshots = () => call("snapshot", { serial, action: "list" });
        assert.deepEqual(await list(), []);
        assert.deepEqual(await snapshots(), []);
        const disable = async () => {
          expectState(baseline, []);
          console.log("CONFIRM disable only", pkg, users);
          const result = await call("apply", {
            serial,
            user: 0,
            all: true,
            packages: [pkg],
            to: "Disabled",
          });
          assert.equal(result.counts.verified, 2);
          expectState(baseline, users);
          const batch = String(result.result[0].batch);
          assert.equal((await list())[0].batch, batch);
          return { serial, batch, action: "apply" };
        };
        try {
          const batch = await disable();
          const before = await snapshots();
          const preview = await call("rollback", {
            ...batch,
            action: "preview",
          });
          assert.deepEqual(
            preview.profiles.slice().sort((a, b) => a - b),
            users,
          );
          assert.equal(preview.applicable.length, 2);
          assert.equal(preview.snapshot, before[0]);
          const [first, last] = preview.profiles;
          console.log("WAIT for drift in last profile", last);
          const pending = call("rollback", batch, true);
          const deadline = Date.now() + 90000;
          try {
            while (!(await status()).awaitingConfirmation) {
              if (Date.now() > deadline)
                throw Error("No local rollback prompt");
              await pause(250);
            }
            expectState(baseline, users);
            shell("pm", "enable", "--user", String(last), pkg);
            expectState(baseline, [first]);
            assert((await status()).awaitingConfirmation);
            console.log("CONFIRM stale rollback after drift");
          } catch (e) {
            await call("cancel", {}).catch(() => {});
            await pending.catch(() => {});
            throw e;
          }
          assert.match(
            await pending,
            /Batch state changed|Restore plan changed/,
          );
          expectState(baseline, [first]);
          assert.deepEqual(await snapshots(), before);
          console.log("PASS drift refused before backup and first write");
          assert((await status()).stale);
          shell("pm", "disable-user", "--user", String(last), pkg);
          await call("sync", { serial });
          expectState(baseline, users);
          console.log("CONFIRM full rollback");
          const restored = await call("rollback", batch);
          assert.equal(restored.counts.verified, 2);
          expectState(baseline, []);
          console.log("PASS entire batch restored");
          const second = await disable();
          console.log("CONFIRM rollback profile 0 only");
          const scoped = await call("rollback", { ...second, user: 0 });
          assert.deepEqual(scoped.profiles, [0]);
          assert.equal(scoped.counts.verified, 1);
          expectState(baseline, [10]);
          console.log(
            "PASS profile 10 untouched. CONFIRM remaining profile 10",
          );
          const rest = await call("rollback", second);
          assert.deepEqual(rest.profiles, [10]);
          assert.equal(rest.counts.verified, 1);
          expectState(baseline, []);
          console.log("PASS enabled and disabled inventories restored");
        } finally {
          await call("policy", { serial, mode: "read" });
          assert.equal((await status()).policy, "read");
          console.log("PASS read mode restored");
        }
      },
    });
  } finally {
    if (fs.readFileSync(mode, "utf8") === "safe")
      fs.writeFileSync(mode, "read");
  }
}
run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
