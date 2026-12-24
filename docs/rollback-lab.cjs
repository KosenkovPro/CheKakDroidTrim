// Dedicated Windows lab build, disposable Api36 with users 0 and 10 only.
// The snapshot and history are synthetic. No policy changes or approvals.
const { main, guard, serial } = require("./tasks-lab.cjs");
const { execFileSync, spawnSync } = require("node:child_process");
const { createHash } = require("node:crypto");
const assert = require("node:assert/strict");
const path = require("node:path");
const fs = require("node:fs");
const pkg = "com.android.egg";
const exe = process.env.TRIM_COVERAGE_EXE;
const point = "42-rollback-test.json";
const args = { serial, action: "preview", batch: "42" };
const users = [0, 10];
function shell(...args) {
  guard();
  return execFileSync("adb", ["-s", serial, "shell", ...args], {
    encoding: "utf8",
    timeout: 10000,
  }).trim();
}
function inventory() {
  const ids = [...shell("pm", "list", "users").matchAll(/UserInfo\{(\d+):/g)];
  assert.deepEqual(
    ids.map((m) => Number(m[1])),
    users,
  );
  return users.map((id) => {
    const packages = shell(
      "pm",
      "list",
      "packages",
      "-s",
      "-e",
      "--user",
      String(id),
    )
      .split(/\r?\n/)
      .sort();
    assert(packages.includes("package:" + pkg));
    return packages;
  });
}
async function run() {
  assert.equal(process.platform, "win32");
  assert(exe);
  const id = JSON.parse(process.env.TAURI_CONFIG).identifier;
  assert.match(id, /^store\.chekak\.droidtrim\.rollbacktest\d*$/);
  const before = inventory();
  const root = path.join(process.env.LOCALAPPDATA, id);
  fs.mkdirSync(root); // Refuse to reuse a directory with prior data.
  const backups = path.join(
    root,
    "backups",
    createHash("sha256").update(serial).digest("hex"),
  );
  fs.mkdirSync(backups, { recursive: true });
  fs.mkdirSync(path.join(root, "logs"));
  const props = {
    "ro.build.fingerprint": shell("getprop", "ro.build.fingerprint"),
  };
  fs.writeFileSync(
    path.join(backups, point),
    JSON.stringify({
      schema: 1,
      device_id: serial,
      props,
      users: users.map((id) => ({
        id,
        issues: [],
        packages: [{ name: pkg, state: "Disabled" }],
      })),
    }),
    { flag: "wx" },
  );
  const rows = [
    { batch: 42, point },
    ...users.map((user) => ({
      batch: 42,
      goal: {
        user,
        package: pkg,
        from: "Disabled",
        to: "Enabled",
        clear: false,
        stop: false,
      },
      result: { Ok: "Enabled" },
    })),
  ];
  fs.writeFileSync(
    path.join(root, "logs", "history.jsonl"),
    rows
      .map((entry) => JSON.stringify({ time: 42, serial, entry }) + "\n")
      .join(""),
    { flag: "wx" },
  );
  let scoped, all;
  await main({
    names: ["rollback", "profile"],
    async session({ rpc, status }) {
      const call = async (input, name = "rollback", fail = false) => {
        guard();
        const reply = await rpc("tools/call", { name, arguments: input });
        assert.equal(reply.isError, fail, reply.content[0].text.slice(0, 200));
        return JSON.parse(reply.content[0].text);
      };
      assert.equal((await status()).policy, "read");
      for (const user of users) {
        await call({ serial, user }, "profile");
        const list = await call({ action: "list", serial, user });
        assert.deepEqual(
          list[0].verified.map((g) => g.user),
          [user],
        );
        const plan = await call({ ...args, user });
        assert.match(plan.digest, /^[0-9a-f]{64}$/);
        assert.deepEqual(plan.profiles, [user]);
        assert.equal(plan.summary.length, 1);
        assert.equal(plan.blocked, true);
        assert.deepEqual(plan.applicable, []);
        if (user === 0) scoped = plan;
        assert.match(
          await call({ ...args, user: 10 - user }, "rollback", true),
          /Profile mismatch/,
        );
        assert.match(
          await call({ ...args, user, action: "apply", expectedDigest: plan.digest }, "rollback", true),
          /заблокирована|targets blocked/,
        );
      }
      await call({ serial, user: 0 }, "profile");
      all = await call(args);
      assert.notEqual(all.digest, scoped.digest);
      assert.match(
        await call({ ...args, action: "apply", expectedDigest: scoped.digest }, "rollback", true),
        /План отката изменился|Rollback plan changed/,
      );
      assert.deepEqual(
        [...all.profiles].sort((a, b) => a - b),
        users,
      );
      assert.equal(all.summary.length, 2);
      assert.equal(all.blocked, true);
      assert.equal((await status()).policy, "read");
    },
  });
  for (const [input, expected] of [
    [{ ...args, user: 0 }, scoped],
    [args, all],
  ]) {
    guard();
    const output = execFileSync(
      exe,
      [
        "--call",
        "rollback",
        JSON.stringify({ ...input, expectedDigest: expected.digest }),
        "--allow-tools",
        "rollback",
      ],
      { encoding: "utf8", timeout: 90000 },
    );
    assert.deepEqual(JSON.parse(output), expected);
  }
  const rejectStale = (expectedDigest) => {
    guard();
    const result = spawnSync(
      exe,
      ["--call", "rollback", JSON.stringify({ ...args, expectedDigest }),
        "--allow-tools", "rollback"],
      { encoding: "utf8", timeout: 90000 },
    );
    assert.equal(result.status, 1, result.stderr);
    assert.match(JSON.parse(result.stdout), /План отката изменился|Rollback plan changed/);
  };
  rejectStale(scoped.digest);
  const snapshot = path.join(backups, point);
  const original = fs.readFileSync(snapshot);
  const changed = JSON.parse(original);
  changed.props["ro.build.fingerprint"] += "-changed";
  try {
    fs.writeFileSync(snapshot, JSON.stringify(changed));
    rejectStale(all.digest);
  } finally {
    fs.writeFileSync(snapshot, original);
  }
  assert.deepEqual(inventory(), before);
  console.log(
    "PASS isolated and full rollback previews, read-only refusals, MCP/CLI parity and unchanged enabled packages",
  );
}
run().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
