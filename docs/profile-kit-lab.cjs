// Preview only. Run before and after the lab recreates TrimIdentityTest.
const { main, guard, serial } = require("./tasks-lab.cjs");
const { execFileSync, spawnSync } = require("node:child_process");
const { basename, join } = require("node:path");
const { readFileSync } = require("node:fs");
const assert = require("node:assert/strict");
const pkg = "com.android.egg";
const user = 10;

function identity() {
  guard();
  const raw = execFileSync("adb", ["-s", serial, "shell", "dumpsys", "user"], {
    encoding: "utf8",
    timeout: 10000,
  });
  const found = [
    ...raw.matchAll(
      /^\s*UserInfo\{10:TrimIdentityTest:400\} serialNo=(\d+)\b/gm,
    ),
  ];
  assert.equal(found.length, 1, "Expected test profile 10");
  return Number(found[0][1]);
}

function preview(kit, changed) {
  assert.equal(kit.manifest.serial, serial);
  assert.equal(kit.manifest.profile, user);
  assert.deepEqual(kit.manifest.packages, [pkg]);
  const saved = kit.manifest.profileGeneration;
  assert(Number.isSafeInteger(saved) && saved > 0);
  assert.equal(saved !== identity(), changed);
  const build = execFileSync(
    "adb",
    ["-s", serial, "shell", "getprop", "ro.build.fingerprint"],
    { encoding: "utf8", timeout: 10000 },
  ).trim();
  assert.equal(build, kit.manifest.fingerprint);
  assert.match(build, /^[a-zA-Z0-9._:/+-]+$/);
  for (const [file, command, options] of [
    ["restore.sh", process.env.TRIM_BASH || "bash", []],
    ["restore.ps1", "pwsh", ["-NoProfile", "-File"]],
  ]) {
    const script = join(kit.folder, file);
    const expected = readFileSync(
      join(__dirname, "../src/recovery", file),
      "utf8",
    )
      .replaceAll("\r\n", "\n")
      .replaceAll("@USER@", String(user))
      .replaceAll("@GENERATION@", String(saved))
      .replaceAll("@SERIAL@", serial)
      .replaceAll("@BUILD@", build)
      .replaceAll("@PACKAGES@", pkg);
    assert.equal(readFileSync(script, "utf8"), expected);
    guard();
    const result = spawnSync(command, [...options, script], {
      encoding: "utf8",
      timeout: 30000,
      windowsHide: true,
    });
    if (result.error) throw result.error;
    if (changed) {
      assert.notEqual(result.status, 0);
      assert.match(result.stderr, /Profile identity unavailable or changed/);
    } else {
      assert.equal(result.status, 0, result.stderr);
      assert.match(result.stdout, /com\.android\.egg Enabled -> Enabled/);
      assert.match(result.stdout, /Preview only/);
    }
    console.log(
      "PASS",
      file,
      saved,
      changed ? "replacement rejected" : "preview",
    );
  }
}

const previous = process.argv[2];
if (previous) {
  preview(
    {
      folder: previous,
      manifest: JSON.parse(readFileSync(join(previous, "manifest.json"))),
    },
    true,
  );
} else {
  identity();
  main({
    names: ["snapshot", "recovery_kit"],
    async session({ rpc, status }) {
      const state = await status();
      assert.equal(state.serial, serial);
      assert.equal(state.policy, "read");
      const tool = async (name, args) => {
        const reply = await rpc("tools/call", { name, arguments: args });
        assert(!reply.isError, reply.content[0].text);
        return JSON.parse(reply.content[0].text);
      };
      const snapshot = basename(
        await tool("snapshot", { serial, action: "save" }),
      );
      const kit = await tool("recovery_kit", {
        serial,
        user,
        snapshot,
        packages: [pkg],
      });
      preview(kit, false);
      console.log("KIT", kit.folder);
    },
  }).catch((e) => {
    console.error(e);
    process.exitCode = 1;
  });
}
