// Launch only against the disposable Api36 instance prepared as described in TESTING.md.
const { spawn, execFileSync } = require("node:child_process");
const assert = require("node:assert/strict");
const serial = "emulator-5588",
  pkg = "com.android.settings";
const adb = (...args) =>
  execFileSync("adb", ["-s", serial, "shell", ...args], {
    encoding: "utf8",
  }).trim();
function guard() {
  assert.equal(adb("getprop", "ro.boot.qemu.avd_name"), "Api36");
  assert.equal(adb("getprop", "ro.kernel.qemu"), "1");
  assert.equal((adb("pm", "list", "users").match(/UserInfo/g) || []).length, 1);
}
guard();
const app = spawn("target/release/CheKakDroidTrim.exe", ["--mcp"], {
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
  const target = { serial, user: 0, package: pkg };
  assert((await tool("jadx_setup")).installed);
  const input = await tool("dex_scan", target);
  const n = input.analysis.flatMap((v) => v.dex).length;
  assert(n >= 2);
  const mode = process.argv[2] || "auto";
  const result = await tool("decompile_dex", { ...target, mode });
  assert.equal(result.mode, mode);
  console.log("mode", mode);
  assert.equal(result.dexInputs.length, n);
  assert(result.javaFiles > 50);
  console.log(
    "inputs",
    n,
    "files",
    result.javaFiles,
    "partial",
    result.partial,
    "files with error markers",
    result.issueFiles,
  );
  const request = { ...target, run: result.run };
  console.log(JSON.stringify(result.quality));
  if (mode === "quality") {
    assert(result.quality.improvedFiles > 0);
    assert(result.quality.markersBest < result.quality.markersBefore);
    const index = result.issueExamples.find((x) => x.best !== "auto").index;
    const original = await tool("dex_sources", { ...request, index });
    const best = await tool("dex_sources", {
      ...request,
      index,
      variant: "best",
    });
    assert.equal(best.variant, original.comparison.best);
    assert.equal(best.path, original.path);
    assert(best.source.length);
    assert(original.diagnosticLines.length);
    const jump = await tool("dex_sources", {
      ...request,
      index,
      offset: original.diagnosticLines[0].offset,
    });
    assert(/^(JADX ERROR:|Method not decompiled:)/.test(jump.source));
    const remaining = await tool("dex_sources", {
      ...request,
      remaining: true,
    });
    assert.equal(
      remaining.sources.length,
      Math.min(result.quality.remainingFiles, 50),
    );
    if (remaining.sources.length) {
      const idx = remaining.sources[0].index;
      const raw = await tool("dex_sources", {
        ...request,
        index: idx,
        variant: "fallback",
      });
      assert(raw.source.length && raw.variant === "fallback");
      assert.notEqual(raw.comparison.best, "fallback");
      console.log("PASS raw instructions and diagnostic offsets");
    }
  }
  const issues = await tool("dex_sources", { ...request, issues: true });
  assert.equal(issues.sources.length, Math.min(50, result.issueFiles));
  const page = await tool("dex_sources", request);
  assert.equal(page.next, 50);
  const next = await tool("dex_sources", { ...request, offset: page.next });
  assert.equal(next.sources[0].index, 50);
  const file = await tool("dex_sources", { ...request, index: 50 });
  assert(file.source.length > 0);
  await assert.rejects(tool("dex_sources", { ...request, run: "../" }));
  await assert.rejects(tool("dex_sources", { ...request, user: 10 }));
  console.log("PASS multidex and source isolation");
}
main()
  .catch((e) => {
    console.error(e.message, e.stack.split("\n").at(-1));
    process.exitCode = 1;
  })
  .finally(() => app.stdin.end());
