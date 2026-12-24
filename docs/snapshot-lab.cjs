// Isolated Windows build, one disposable Api36. Never grant write access.
const { main, guard, serial } = require("./tasks-lab.cjs");
const { execFileSync, spawnSync } = require("node:child_process");
const { createHash } = require("node:crypto");
const assert = require("node:assert/strict");
const path = require("node:path");
const fs = require("node:fs");
const exe = process.env.TRIM_COVERAGE_EXE;
const users = [0, 10];
const pkg = "com.android.egg";
const changed = /Restore plan changed|План восстановления изменился/;

function inventory() {
  guard();
  return users.map((user) => {
    const packages = execFileSync(
      "adb",
      [
        "-s",
        serial,
        "shell",
        "pm",
        "list",
        "packages",
        "-e",
        "-s",
        "--user",
        String(user),
      ],
      { encoding: "utf8", timeout: 10000 },
    )
      .trim()
      .split(/\r?\n/)
      .sort();
    assert(packages.includes("package:" + pkg));
    return packages;
  });
}

async function run() {
  assert.equal(process.platform, "win32");
  assert(exe);
  const identifier = JSON.parse(process.env.TAURI_CONFIG).identifier;
  assert.match(identifier, /^store\.chekak\.droidtrim\.rollbacktest\d+$/);
  const root = path.join(process.env.LOCALAPPDATA, identifier);
  const before = inventory();
  fs.mkdirSync(root);
  const folder = path.join(
    root,
    "backups",
    createHash("sha256").update(serial).digest("hex"),
  );
  const id = "42-full-test.json";
  const request = { serial, action: "compare", id };
  let plan, old;
  try {
    await main({
      names: ["snapshot"],
      async session({ rpc, status }) {
        const call = async (args, failure = false) => {
          guard();
          assert.equal((await status()).policy, "read");
          const result = await rpc("tools/call", {
            name: "snapshot",
            arguments: args,
          });
          assert.equal(
            result.isError,
            failure,
            result.content[0].text.slice(0, 200),
          );
          return JSON.parse(result.content[0].text);
        };
        const file = await call({ serial, action: "save" });
        assert.equal(path.dirname(file), folder);
        const fresh = await call({ ...request, id: path.basename(file) });
        assert.deepEqual(fresh.profileIdentities, {
          0: "matched",
          10: "matched",
        });
        assert.deepEqual(fresh.summary, []);
        const source = JSON.parse(fs.readFileSync(file, "utf8"));
        assert.deepEqual(
          source.users.map((u) => u.id),
          users,
        );
        for (const user of source.users) {
          const entry = user.packages.find((p) => p.name === pkg);
          assert.equal(entry.state, "Enabled");
          entry.state = "Disabled";
        }
        const original = source.meta.profileGenerations[10];
        assert(Number.isInteger(original) && original > 0);
        console.log(
          "PASS actual snapshot, generations",
          source.meta.profileGenerations,
        );
        for (const [generation, expected] of [
          [original, "matched"],
          [original + 1, "replaced"],
          [undefined, "unknown"],
        ]) {
          const copy = structuredClone(source);
          if (generation === undefined) delete copy.meta.profileGenerations;
          else copy.meta.profileGenerations[10] = generation;
          fs.writeFileSync(path.join(folder, id), JSON.stringify(copy));
          const preview = await call(request);
          assert.deepEqual(preview.profileIdentities, {
            0: "matched",
            10: expected,
          });
          assert.equal(preview.summary.length, 2);
          assert.equal(preview.blocked, true);
          assert.deepEqual(preview.applicable, []);
          assert.match(preview.digest, /^[0-9a-f]{64}$/);
          if (plan) {
            assert.notEqual(preview.digest, plan.digest);
            assert.match(
              await call(
                { ...request, action: "restore", expectedDigest: plan.digest },
                true,
              ),
              changed,
            );
          }
          assert.match(
            await call(
              { ...request, action: "restore", expectedDigest: preview.digest },
              true,
            ),
            /заблокирована|targets blocked/,
          );
          assert.equal((await status()).awaitingConfirmation, false);
          old = plan;
          plan = preview;
          console.log("PASS MCP", expected);
        }
      },
    });
    for (const [expected, code] of [
      [plan, 0],
      [old, 1],
    ]) {
      guard();
      const result = spawnSync(
        exe,
        [
          "--call",
          "snapshot",
          JSON.stringify({ ...request, expectedDigest: expected.digest }),
          "--allow-tools",
          "snapshot",
        ],
        { encoding: "utf8", timeout: 90000 },
      );
      assert.equal(result.status, code, result.stderr);
      if (code) assert.match(JSON.parse(result.stdout), changed);
      else assert.deepEqual(JSON.parse(result.stdout), plan);
    }
    assert.equal(fs.readdirSync(folder).length, 2);
    console.log(
      "PASS CLI comparison, stale digest refused, no additional backup",
    );
  } finally {
    assert.deepEqual(inventory(), before);
    console.log("PASS enabled system packages unchanged");
  }
}
run().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
