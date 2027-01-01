"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { spawn, execFileSync } = require("node:child_process");
const { once } = require("node:events");
const { createInterface } = require("node:readline");

const expected = {
  tag: "v2.12.0",
  channel: "rollback",
  commit: "0d1fd467bb2eb24d84f1c9ff18fb4cb31d665b72",
  name: "CheKakDroidTrim_2.12.0_x64-setup.exe",
  sha256: "f6743fc3c390285667959b0df9b8ac87c72bf5e5f4aa0144a6ede93be784dd2f",
  size: 4523642,
};
function validate(plan) {
  for (const [k, v] of Object.entries(expected)) assert.equal(plan[k], v, k);
  assert.equal(
    plan.url,
    "https://github.com/KosenkovPro/CheKakDroidTrim/releases/download/v2.12.0/" +
      expected.name,
  );
  assert.match(plan.digest, /^[0-9a-f]{64}$/);
}
async function run() {
  assert.equal(process.platform, "win32");
  assert.equal(process.env.RUNNER_ENVIRONMENT, "github-hosted");
  assert.equal(process.env.GITHUB_WORKFLOW, "Windows update handoff");
  assert.equal(process.env.GITHUB_REPOSITORY, "KosenkovPro/CheKakDroidTrim");
  assert.equal(process.env.RUNNER_ARCH, "X64");
  const { chromium } = require("playwright-core");
  const app = path.resolve("target/release/CheKakDroidTrim.exe");
  const env = { ...process.env, TRIM_BRIDGE_TRACE: "1", ANDROID_HOME: "" };
  for (const key of Object.keys(env)) {
    if (key.toUpperCase() === "PATH") delete env[key];
  }
  env.PATH = process.env.PATH.split(path.delimiter)
    .filter((d) => !fs.existsSync(path.join(d, "adb.exe")))
    .join(path.delimiter);
  const channel = "rollback";
  const check = { target: "check", channel };
  const plan = JSON.parse(
    execFileSync(
      app,
      ["--call", "update", JSON.stringify(check), "--allow-tools", "update"],
      { env, encoding: "utf8", timeout: 120000 },
    ),
  ).release;
  validate(plan);
  console.log("PASS CLI release plan", plan.tag, plan.commit);
  const port = 19401;
  env.WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS =
    "--remote-debugging-address=127.0.0.1 --remote-debugging-port=" + port;
  const host = spawn(app, ["--mcp", "--allow-tools", "status,update"], {
    env,
    stdio: ["pipe", "pipe", "inherit"],
  });
  fs.writeFileSync(
    path.join(env.RUNNER_TEMP, "trim-app.pid"),
    String(host.pid),
    { flag: "wx" },
  );
  const exit = once(host, "close");
  host.stdout.once("end", () => console.log("MCP stdout reached EOF"));
  const lines = createInterface({ input: host.stdout })[Symbol.asyncIterator]();
  host.once("exit", (code) => console.log("MCP process exited", code));
  const watchdog = setTimeout(() => {
    if (host.exitCode === null) host.kill();
    console.error("Timeout awaiting MCP reply or pipe closure", host.exitCode);
    process.exit(1);
  }, 300000);
  let seq = 0;
  const send = (msg) =>
    host.stdin.write(JSON.stringify({ jsonrpc: "2.0", ...msg }) + "\n");
  async function rpc(method, params) {
    const id = ++seq;
    send({ id, method, params });
    const line = await lines.next();
    assert(!line.done, "No response from host");
    const msg = JSON.parse(line.value);
    assert.equal(msg.id, id);
    assert(!msg.error, JSON.stringify(msg.error));
    return msg.result;
  }
  async function tool(name, args = {}) {
    const r = await rpc("tools/call", { name, arguments: args });
    assert.equal(r.isError, false, r.content[0].text.slice(0, 200));
    return JSON.parse(r.content[0].text);
  }
  try {
    await rpc("initialize", {
      protocolVersion: "2025-11-25",
      capabilities: {},
      clientInfo: { name: "update-lab", version: "1" },
    });
    send({ method: "notifications/initialized" });
    const state = await tool("status");
    assert.deepEqual(state.devices, []);
    const fromMcp = (await tool("update", check)).release;
    validate(fromMcp);
    assert.deepEqual(fromMcp, plan);
    console.log("PASS MCP matches CLI");
    const browser = await chromium.connectOverCDP("http://127.0.0.1:" + port, {
      timeout: 15000,
    });
    const pages = browser
      .contexts()
      .flatMap((c) => c.pages())
      .filter((p) => /^https?:\/\/tauri\.localhost\//.test(p.url()));
    assert.equal(pages.length, 1, "Expected a single application WebView");
    const page = pages[0];
    const request = { target: "install", channel, expectedDigest: plan.digest };
    for (const accept of [false, true]) {
      const pending = rpc("tools/call", { name: "update", arguments: request });
      pending.catch(() => {});
      const dialog = page
        .locator("dialog[open]")
        .filter({ has: page.locator("#confirmText") });
      await dialog.waitFor({ timeout: 60000 });
      const text = await dialog.locator("#confirmText").innerText();
      for (const field of [
        "MCP",
        plan.tag,
        plan.name,
        plan.sha256,
        plan.commit,
      ])
        assert(text.includes(field), field);
      assert.match(text, /Откат|Downgrading/);
      await dialog
        .locator(accept ? '[data-do="yes"]' : '[data-do="no"]')
        .click({ timeout: 10000 });
      const reply = await pending;
      const result = JSON.parse(reply.content[0].text);
      if (!accept) {
        assert(reply.isError && result === "cancelled");
        assert.equal((await tool("status")).busy, false);
        assert(
          !fs
            .readdirSync(path.join(env.LOCALAPPDATA, "store.chekak.droidtrim"))
            .some((n) => n.startsWith("release-")),
        );
        console.log("PASS cancellation before staging");
      } else {
        assert.equal(reply.isError, false, String(result));
        assert.deepEqual(result, { installerLaunched: true, release: plan });
        console.log("PASS installer launch acknowledged over MCP");
      }
    }
    await Promise.race([
      exit,
      new Promise((_, reject) =>
        setTimeout(() => reject(new Error("MCP pipes stayed open")), 15000).unref(),
      ),
    ]).then((status) => assert.deepEqual(status, [0, null]));
    console.log(
      "PASS confirmed update returned the pinned plan before host exit",
    );
  } finally {
    clearTimeout(watchdog);
    if (host.exitCode === null) host.kill();
    host.stdout.destroy();
    host.stdin.destroy();
  }
}
run().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
