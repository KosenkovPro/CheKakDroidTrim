// Only the disposable API 36 AVD may be connected for these checks.
const assert = require("node:assert/strict");
const { spawn, spawnSync, execFileSync } = require("node:child_process");
const { createInterface } = require("node:readline");
const { once } = require("node:events");
const exe = process.env.TRIM_COVERAGE_EXE || "target/lab.exe",
  serial = "emulator-5584",
  inspect = ["--access", "inspect"];
function guard() {
  const adb = (...args) =>
    execFileSync("adb", args, { encoding: "utf8", timeout: 10000 }).trim();
  assert.deepEqual(adb("devices").split(/\r?\n/).slice(1), [
    serial + "\tdevice",
  ]);
  for (const [prop, value] of [
    ["ro.kernel.qemu", "1"],
    ["ro.boot.qemu.avd_name", "Api36"],
    ["ro.build.version.sdk", "36"],
    ["sys.boot_completed", "1"],
  ])
    assert.equal(adb("-s", serial, "shell", "getprop", prop), value);
}
function cli(args, status = 0) {
  guard();
  const r = spawnSync(exe, args, { encoding: "utf8", timeout: 60000 });
  assert.equal(r.status, status, r.stderr);
  return JSON.parse(r.stdout);
}
async function session(flags, check) {
  guard();
  const proc = spawn(exe, ["--mcp", ...flags], {
    stdio: ["pipe", "pipe", "inherit"],
  });
  const finished = once(proc, "exit");
  const timer = setTimeout(() => proc.kill(), 90000);
  const out = createInterface({ input: proc.stdout })[Symbol.asyncIterator]();
  let id = 0;
  const rpc = async (method, params = {}, denied = false) => {
    proc.stdin.write(
      JSON.stringify({ jsonrpc: "2.0", method, params, id: ++id }) + "\n",
    );
    const line = await out.next();
    assert(!line.done);
    const msg = JSON.parse(line.value);
    assert.equal(msg.id, id);
    if (denied) {
      assert.equal(msg.error?.code, -32602, params.name);
      return;
    }
    assert(
      !msg.error && !msg.result.isError,
      JSON.stringify(msg).slice(0, 200),
    );
    return msg.result;
  };
  const call = (name, args = {}, denied = false) =>
    rpc("tools/call", { name, arguments: args }, denied);
  try {
    await rpc("initialize", {
      protocolVersion: "2025-11-25",
      capabilities: {},
      clientInfo: { name: "full", version: "1", access: "full" },
    });
    proc.stdin.write(
      JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }) +
        "\n",
    );
    const list = await rpc("tools/list");
    const expected = cli(["--permissions", ...flags]);
    assert.deepEqual(list._meta["store.chekak/access"], expected);
    assert.deepEqual(
      list.tools.map((t) => t.name),
      expected.tools,
    );
    await check(list.tools, call, rpc);
    assert.deepEqual(await rpc("tools/list"), list);
  } finally {
    proc.stdin.end();
    try {
      assert.deepEqual(await finished, [0, null]);
    } finally {
      clearTimeout(timer);
    }
  }
}
async function main() {
  assert.equal(
    cli(["--permissions"]).tools.length,
    require("../mcp-tools.json").length,
  );
  for (const args of [
    [...inspect, "--allow-tools", "status,policy,apply"],
    ["--access", "unknown"],
    ["--allow-tools", "status,status"],
    ["--access", "reference", "--allow-tools", "sync"],
  ])
    assert.equal(cli(["--permissions", ...args], 2).error.code, -32602);
  const narrow = [...inspect, "--allow-tools", "status,knowledge"];
  assert.equal(
    cli(["--call", "packages", "{}", ...narrow], 2).error.code,
    -32602,
  );
  assert.equal(
    cli(["--call", "policy", '{"mode":"expert"}', ...inspect], 2).error.code,
    -32602,
  );
  assert.equal(cli(["--call", "status", "{}", ...narrow]).serial, serial);
  const registry = require("../mcp-tools.json");
  const invalid = { unexpectedField: true };
  for (const { name } of registry) {
    const response = cli(["--call", name, JSON.stringify(invalid)], 2);
    assert.equal(response.error.code, -32602, name);
  }
  await session(["--access", "full"], async (tools, call) => {
    assert.deepEqual(tools, registry);
    for (const { name } of registry) await call(name, invalid, true);
    for (const packages of [["org.one"], ["org.one", "org.one"]])
      await call("compare_packages", { serial, user: 0, packages }, true);
    await call(
      "verify_apk",
      { serial, user: 0, package: "com.android.egg", archiveId: "../42" },
      true,
    );
    console.log("PASS CLI and MCP invalid argument rejection", tools.length);
  });
  await session(["--access", "reference"], async (tools, call, rpc) => {
    assert.equal(tools.length, 0);
    await call("status", {}, true);
    assert.equal((await rpc("resources/list")).resources.length, 3);
    assert.equal((await rpc("prompts/list")).prompts.length, 5);
  });
  await session(inspect, async (tools, call) => {
    assert.equal(tools.length, 49);
    assert(tools.find(t => t.name === "recovery_kit").inputSchema.required.includes("verifyKit"));
    await call("recovery_kit", { serial, user: 0, packages: ["com.android.egg"], snapshot: "s" }, true);
    const fields = (name) =>
      tools.find((t) => t.name === name).inputSchema.properties;
    assert.equal(fields("details").note, undefined);
    assert.deepEqual(fields("knowledge_update").action.enum, ["status"]);
    for (const action of ["check", "install", "reset"])
      await call("knowledge_update", { action }, true);
    assert.deepEqual(fields("restore_selected").action.enum, ["preview"]);
    assert.deepEqual(fields("privacy_profile").action.enum, [
      "preview",
      "preview_rollback",
    ]);
    assert.equal(
      JSON.parse((await call("status")).content[0].text).serial,
      serial,
    );
    const id = "com.android.egg";
    await call("details", { package: id, note: "forbidden" }, true);
    await call("policy", { mode: "expert", serial }, true);
    await call(
      "privacy_profile",
      { serial, user: 0, package: id, preset: "camera", action: "apply" },
      true,
    );
    await call("snapshot", { serial, action: "save" }, true);
    await call("settings", { key: "en", value: true }, true);
    await call("performance", { serial, action: "record" }, true);
    const details = JSON.parse(
      (await call("details", { package: id })).content[0].text,
    );
    assert.equal(details.details.p, id);
    const audit = JSON.parse(
      (await call("system_health", { serial, user: 0 })).content[0].text,
    );
    assert(audit.checks.length > 0);
  });
  await session(narrow, async (tools, call) => {
    assert.deepEqual(
      tools.map((t) => t.name),
      ["status", "knowledge"],
    );
    await call("packages", {}, true);
    await call("sync", { serial }, true);
    await call("status", { access: "full" }, true);
    await call("status");
  });
  console.log(
    "PASS access modes, restricted arguments, allowed reads and immutable tool list",
  );
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
