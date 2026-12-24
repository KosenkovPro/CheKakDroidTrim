// Compare the real CLI and MCP without requesting any changes on Api36.
const { main, guard, serial } = require("./tasks-lab.cjs");
const { execFileSync } = require("node:child_process");
const assert = require("node:assert/strict");
const exe = process.env.TRIM_COVERAGE_EXE;
const id = JSON.parse(process.env.TAURI_CONFIG).identifier;
assert.match(id, /^store\.chekak\.droidtrim\.privplan\d+$/);
assert(require("node:fs").readFileSync(exe).includes(Buffer.from(id)));
const plans = [
  ["background", "com.android.egg", "RUN_ANY_IN_BACKGROUND"],
  ["camera", "com.android.camera2", "android.permission.CAMERA"],
  ["microphone", "com.android.camera2", "android.permission.RECORD_AUDIO"],
  ["contacts", "com.google.android.gm", "android.permission.READ_CONTACTS"],
  [
    "notifications",
    "com.google.android.adservices.api",
    "android.permission.POST_NOTIFICATIONS",
  ],
].map(([preset, pkg, setting]) => {
  guard();
  const args = { serial, user: 0, package: pkg, preset, action: "preview" };
  const cli = JSON.parse(
    execFileSync(
      exe,
      [
        "--call",
        "privacy_profile",
        JSON.stringify(args),
        "--access",
        "inspect",
      ],
      { encoding: "utf8", timeout: 90000 },
    ),
  );
  assert.equal(cli.policy, "read");
  assert.equal(cli.verified, false);
  assert.equal(cli.setting, setting);
  assert.equal(
    cli.command,
    preset === "background"
      ? "cmd appops set --user 0 " + pkg + " " + setting + " ignore"
      : "pm revoke --user 0 " + pkg + " " + setting,
  );
  assert.match(cli.digest, /^[0-9a-f]{64}$/);
  assert.equal(cli.identity.profileGeneration, 0);
  return { args, cli };
});
main({
  names: ["privacy_profile"],
  async session({ rpc, status }) {
    assert.equal((await status()).policy, "read");
    for (const { args, cli } of plans) {
      guard();
      const preview = (digest) =>
        rpc("tools/call", {
          name: "privacy_profile",
          arguments: { ...args, digest },
        });
      const reply = await preview(cli.digest);
      assert(!reply.isError, reply.content[0].text);
      assert.deepEqual(JSON.parse(reply.content[0].text), cli);
      const stale = await preview(
        cli.digest === "0".repeat(64) ? "1".repeat(64) : "0".repeat(64),
      );
      assert(stale.isError);
      assert.match(stale.content[0].text, /Privacy plan changed/);
      assert.equal((await status()).awaitingConfirmation, false);
      console.log(
        "PASS CLI/MCP privacy preview and digest refusal",
        args.preset,
      );
    }
  },
}).catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
