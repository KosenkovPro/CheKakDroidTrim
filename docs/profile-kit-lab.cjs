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
      .replaceAll("@SDK@", "36")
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
if (previous === "--compare-owner") {
  const expected = JSON.parse(readFileSync(0, "utf8"));
  const { snapshot, packages } = expected.manifest;
  assert.deepEqual(packages, [pkg]);
  assert.equal(expected.manifest.sdk, 36);
  main({
    names: ["recovery_kit"],
    async session({ rpc, status }) {
      assert.equal((await status()).serial, serial);
      const reply = await rpc("tools/call", {
        name: "recovery_kit",
        arguments: { serial, user: 0, snapshot, packages },
      });
      assert(!reply.isError, reply.content[0].text);
      const kit = JSON.parse(reply.content[0].text);
      assert.notEqual(kit.folder, expected.folder);
      assert.deepEqual(kit.manifest, expected.manifest);
      assert.deepEqual(kit.sha256, expected.sha256);
      assert.equal(kit.kitId, basename(kit.folder));
      const verified = await rpc("tools/call", {
        name: "recovery_kit",
        arguments: { serial, user: 0, packages, snapshot, verifyKit: expected.kitId },
      });
      assert(!verified.isError, verified.content[0].text);
      const check = JSON.parse(verified.content[0].text);
      assert.deepEqual(check.verification, {matchesCurrent: true, mismatches: []});
      assert.deepEqual(check.expectedSha256, expected.sha256);
      assert.equal(check.kitId, expected.kitId);
      assert(!("folder" in check));
      for (const file of ["manifest.json", "restore.sh", "restore.ps1", "README.md"]) {
        const digest = require("node:crypto").createHash("sha256")
          .update(readFileSync(join(kit.folder, file))).digest("hex");
        assert.equal(digest, expected.sha256[file]);
      }
      console.log("PASS CLI/MCP kit manifests and all four SHA-256 digests");
    },
  }).catch((e) => {
    console.error(e);
    process.exitCode = 1;
  });
} else if (previous) {
  const manifest = JSON.parse(readFileSync(join(previous, "manifest.json")));
  preview({ folder: previous, manifest }, true);
  const args = {
    serial,
    user,
    packages: [pkg],
    snapshot: manifest.snapshot,
    action: "preview",
  };
  let plan;
  main({
    names: ["profile", "restore_selected"],
    async session({ rpc, status }) {
      assert.equal((await status()).policy, "read");
      for (const [name, input] of [
        ["profile", { serial, user }],
        ["restore_selected", args],
      ]) {
        const reply = await rpc("tools/call", { name, arguments: input });
        assert(!reply.isError, reply.content[0].text);
        if (name === "restore_selected")
          plan = JSON.parse(reply.content[0].text);
      }
      assert.equal(plan.profileIdentity, "replaced");
      assert.equal(plan.blocked, true);
      assert.deepEqual(plan.applicable, []);
      assert.equal(plan.profileGeneration, manifest.profileGeneration);
      console.log("PASS MCP preview rejected replacement profile");
    },
  })
    .then(() => {
      guard();
      const cli = execFileSync(
        process.env.TRIM_COVERAGE_EXE || "target/lab.exe",
        ["--call", "restore_selected", JSON.stringify(args)],
        { encoding: "utf8", timeout: 90000 },
      );
      assert.deepEqual(JSON.parse(cli), plan);
      console.log("PASS CLI preview equals MCP");
    })
    .catch((e) => {
      console.error(e);
      process.exitCode = 1;
    });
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
