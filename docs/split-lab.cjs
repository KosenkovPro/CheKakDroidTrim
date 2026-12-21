// Launch only against the disposable Api36 instance prepared as described in TESTING.md.
const { spawn, execFileSync } = require("node:child_process");
const assert = require("node:assert/strict");
const serial = "emulator-5588",
  pkg = "com.android.vending";
const adb = (...args) =>
  execFileSync("adb", ["-s", serial, "shell", ...args], {
    encoding: "utf8",
  }).trim();
function guard() {
  assert.deepEqual(
    execFileSync("adb", ["devices"], { encoding: "utf8" })
      .trim()
      .split(/\r?\n/)
      .slice(1),
    [serial + "\tdevice"],
  );
  assert.equal(adb("getprop", "sys.boot_completed"), "1");
  assert.equal(adb("getprop", "ro.build.version.sdk"), "36");
  assert.equal(adb("getprop", "ro.boot.qemu.avd_name"), "Api36");
  assert.equal(adb("getprop", "ro.kernel.qemu"), "1");
  assert.equal((adb("pm", "list", "users").match(/UserInfo/g) || []).length, 1);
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
  if (
    [
      "apply",
      "reboot",
      "snapshot",
      "policy",
      "install_apk",
      "backup_apk",
    ].includes(name)
  ) {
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
}, 1200000);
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
  const target = { serial, user: 0, package: pkg };
  const get = () =>
    adb("pm", "path", "--user", "0", pkg)
      .split("\n")
      .filter((x) => x.startsWith("package:"));
  assert(get().length > 1);
  const hashes = () => {
    guard();
    return get()
      .map((entry) => {
        const path = entry.slice("package:".length).trim();
        assert.match(path, /^\/[a-zA-Z0-9._+=~@/-]+\.apk$/);
        const digest = adb("sha256sum", path).split(/\s+/)[0];
        assert.match(digest, /^[0-9a-f]{64}$/);
        return digest;
      })
      .sort();
  };
  const backup = async () => {
    const [r] = await tool("backup_apk", { serial, user: 0, packages: [pkg] });
    assert(!r.error, r.error);
    return r.files.map((f) => f.sha256).sort();
  };
  const links = await tool("package_links", target);
  assert(links.items.length > 0);
  const dex = await tool("dex_scan", target);
  assert.equal(dex.analysis.length, get().length);
  const files = dex.analysis.flatMap((x) => x.dex);
  console.log(
    "DEX files",
    files.length,
    "method IDs",
    files.reduce((n, x) => n + x.methodIds, 0),
    "Android links",
    links.items.length,
  );
  assert(files.some((x) => x.externalMemberOwners.length > 0));
  const original = await backup();
  assert.equal(original.length, get().length);
  assert.deepEqual(hashes(), original);
  const verified = await tool("verify_apk", target);
  assert(
    verified.packageMatches &&
      verified.sameBuild &&
      verified.abiSupported &&
      verified.sdkSupported,
  );
  assert.equal(verified.verifiedFiles, original.length);
  console.log(
    "verified files",
    original.length,
    "version",
    verified.versionCode,
  );
  await tool("policy", { mode: "expert", serial });
  try {
    const removal = { serial, user: 0, packages: [pkg], to: "Uninstalled" };
    assert.equal((await tool("preview", removal)).applicable.length, 1);
    assert.equal((await tool("apply", removal)).counts.verified, 1);
    assert(
      !adb("pm", "list", "packages", "--user", "0", pkg).includes(
        "package:" + pkg,
      ),
    );
    guard();
    const result = await tool("install_apk", target);
    assert(result.installed.includes("Success"));
    assert.equal(result.verifiedInstalledFiles, original.length);
    assert.equal(result.pathsRechecked, true);
    assert.deepEqual(hashes(), original);
    assert.equal(get().length, original.length);
    assert(
      adb("pm", "list", "packages", "-e", "--user", "0", pkg).includes(
        "package:" + pkg,
      ),
    );
    assert.deepEqual(await backup(), original);
    console.log("PASS split APK", original.length, "identical SHA-256");
  } finally {
    assert.equal((await tool("policy", { mode: "read", serial })).mode, "read");
  }
}
main()
  .catch((e) => {
    console.error(e.message, e.stack.split("\n").at(-1));
    process.exitCode = 1;
  })
  .finally(() => app.stdin.end());
