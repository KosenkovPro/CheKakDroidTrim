// Launch only against the disposable Pixel_7 instance prepared as described in TESTING.md.
const { spawn, execFileSync } = require("node:child_process");
const assert = require("node:assert/strict");
const serial = "emulator-5590";
const adb = (...args) =>
  execFileSync("adb", ["-s", serial, "shell", ...args], {
    encoding: "utf8",
  }).trim();
function guard() {
  assert.equal(adb("getprop", "ro.boot.qemu.avd_name"), "Pixel_7");
  assert.equal(adb("getprop", "ro.kernel.qemu"), "1");
  assert.match(adb("pm", "list", "users"), /UserInfo\{[0-9]+:TrimWork:/);
}
guard();
const app = spawn("target/lab.exe", ["--mcp"], {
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
    let id = ++seq;
    pending.set(id, { resolve, reject });
    app.stdin.write(
      JSON.stringify({ jsonrpc: "2.0", method, id, params }) + "\n",
    );
  });
}
async function tool(name, args = {}) {
  if (["apply", "reboot", "snapshot", "policy"].includes(name)) {
    guard();
    assert.equal(args.serial, serial);
  }
  console.log(">", name, args.action || args.target || "");
  let result = await call("tools/call", { name, arguments: args });
  passed.add(name);
  return result;
}
const watchdog = setTimeout(() => {
  console.error("timeout");
  app.stdin.end();
  process.exitCode = 1;
}, 5000000);
app.on("exit", () => {
  clearTimeout(watchdog);
  if (pending.size) process.exitCode = 1;
});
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
  assert(names.includes("install_apk"));
  let s = await tool("sync", { serial });
  assert.equal(s.serial, serial);
  const audit = await tool("oem_audit", { serial });
  assert.equal(audit.sdk, 37);
  const work = audit.profiles.find((p) => p.work);
  assert(work);
  assert.equal(work.roleProbeSkipped, !work.complete);
  assert(audit.profiles.find((p) => p.user === 0).protected.length > 0);
  assert(Array.isArray(work.unavailableRoles));
  console.log(
    "Managed profile",
    work.user,
    "complete",
    work.complete,
    "protected",
    work.protected.length,
    "skipped",
    work.roleProbeSkipped,
  );
  console.log("PASS managed profile audit");
}
main()
  .catch((e) => {
    console.error(e.message, e.stack.split("\n").at(-1));
    process.exitCode = 1;
  })
  .finally(() => app.stdin.end());
