// Read-only smoke test. Never sends apply or reboot.
const { spawn } = require("node:child_process"),
  assert = require("node:assert"),
  readline = require("node:readline");
const app = spawn("target/release/CheKakDroidTrim.exe", ["--mcp"], {
  stdio: ["pipe", "pipe", "inherit"],
});
const timer = setTimeout(() => {
  console.error("stdio timeout");
  app.stdin.end();
  process.exitCode = 1;
}, 45000);
const reader = readline
  .createInterface({ input: app.stdout })
  [Symbol.asyncIterator]();
let id = 0;
async function call(method, params, notify = false) {
  const req = { jsonrpc: "2.0", method, params };
  if (!notify) req.id = ++id;
  app.stdin.write(JSON.stringify(req) + "\n");
  if (notify) return;
  let line = await reader.next();
  if (line.done) throw Error("unexpected EOF");
  let v = JSON.parse(line.value);
  assert.equal(v.id, id);
  if (v.error) throw Error(v.error.message);
  if (v.result.isError) throw Error(v.result.content[0].text);
  return v.result.content ? JSON.parse(v.result.content[0].text) : v.result;
}
const tool = (name, args = {}) => call("tools/call", { name, arguments: args });
(async () => {
  let init = await call("initialize", {
    protocolVersion: "2025-11-25",
    capabilities: {},
    clientInfo: { name: "smoke", version: "1" },
  });
  console.log(init.serverInfo);
  await call("notifications/initialized", {}, true);
  assert.deepStrictEqual(
    (await call("tools/list", {})).tools,
    require("../mcp-tools.json"),
  );
  let s = await tool("status");
  console.log(
    "Profiles",
    s.profiles?.map((u) => [u.id, u.counts, u.issues.length]),
  );
  if (s.profile != null) {
    let p = await tool("packages", { state: "Enabled", limit: 1 });
    assert(p.total > 0);
    const x = p.items[0].p;
    let detail = await tool("details", { package: x });
    assert.equal(detail.details.p, x);
    let plan = await tool("preview", {
      serial: s.serial,
      user: s.profile,
      packages: [x],
      to: "Disabled",
    });
    assert.equal(plan.summary.length, 1);
    console.log("Preview received, applicable:", plan.applicable.length);
    if (!plan.applicable.length)
      console.log(plan.summary[0].split("\n").at(-1));
    const sel = await tool("select", { mode: "replace", packages: [x] });
    assert.deepEqual(sel.selected, [x]);
    assert((await tool("history", { limit: 3 })).length > 0);
    if (s.devices.some(([serial]) => serial === "emulator-5584")) {
      const emu = await tool("sync", { serial: "emulator-5584" });
      assert.equal(emu.serial, "emulator-5584");
      assert.equal(emu.selected.length, s.serial === emu.serial ? 1 : 0);
      assert.equal(emu.profile, 0);
      assert.equal(
        (await tool("profile", { serial: emu.serial, user: 0, retry: true }))
          .profiles[0].issues.length,
        0,
      );
      console.log("Emulator switch and retry OK");
      const { flags } = await tool("details", {
        package: "com.android.egg",
        inspect: true,
      });
      assert.equal(flags.installed, "true");
      const report = await tool("files", { action: "report", inline: true });
      assert(!JSON.stringify(report).includes("com.android.egg"));
    }
    if (s.devices.some(([serial]) => serial === "emulator-5590")) {
      const modern = await tool("sync", { serial: "emulator-5590" });
      assert.equal(modern.properties["ro.build.version.sdk"], "37");
      assert(modern.profiles[0].counts[0] > 0);
      assert.equal(modern.profiles[0].issues.length, 0);
      console.log("API 37", modern.profiles[0].counts);
    }
  }
  console.log("MCP OK");
})()
  .catch((e) => {
    process.exitCode = 1;
    console.error(e);
  })
  .finally(() => {
    clearTimeout(timer);
    app.stdin.end();
  });
