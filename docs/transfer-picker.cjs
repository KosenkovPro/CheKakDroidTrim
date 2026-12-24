// Windows, no devices. Enter a dummy test string locally, then dismiss the file picker when prompted.
const { execFileSync, spawn } = require("node:child_process");
const { once } = require("node:events");
const { createInterface } = require("node:readline");
const { readFileSync } = require("node:fs");
const assert = require("node:assert/strict");
const app = process.env.TRIM_COVERAGE_EXE;
const identifier = JSON.parse(process.env.TAURI_CONFIG).identifier;
assert.match(identifier, /^store\.chekak\.droidtrim\.transfertest\d+$/);
assert(readFileSync(app).includes(Buffer.from(identifier)));
function offline() {
  assert.equal(
    execFileSync("adb", ["devices"], {
      encoding: "utf8",
      timeout: 10000,
    }).trim(),
    "List of devices attached",
  );
}
async function run() {
  offline();
  const host = spawn(
    app,
    ["--mcp", "--allow-tools", "archive_transfer,status,history,cancel"],
    { stdio: ["pipe", "pipe", "inherit"] },
  );
  const end = once(host, "exit");
  const timer = setTimeout(() => host.kill(), 210000);
  const pending = new Map();
  let seq = 0;
  const send = (msg) =>
    host.stdin.write(JSON.stringify({ jsonrpc: "2.0", ...msg }) + "\n");
  const rpc = (method, params) =>
    new Promise((resolve, reject) => {
      const id = ++seq;
      pending.set(id, { resolve, reject });
      send({ method, params, id });
    });
  const tool = (name, args = {}) =>
    rpc("tools/call", { name, arguments: args });
  const read = async (name) => {
    const reply = await tool(name);
    assert(!reply.isError, name);
    return JSON.parse(reply.content[0].text);
  };
  const output = createInterface({ input: host.stdout });
  output.on("line", (line) => {
    const msg = JSON.parse(line);
    const p = pending.get(msg.id);
    pending.delete(msg.id);
    if (msg.error) p.reject(Error(msg.error.code));
    else p.resolve(msg.result);
  });
  output.on("close", () => {
    for (const p of pending.values()) p.reject(Error("closed"));
  });
  try {
    await rpc("initialize", {
      protocolVersion: "2025-11-25",
      capabilities: {},
      clientInfo: { name: "offline-picker", version: "1" },
    });
    send({ method: "notifications/initialized", params: {} });
    const args = {
      serial: "emulator-5584",
      user: 0,
      package: "com.android.egg",
      action: "import",
    };
    const active = tool("archive_transfer", args);
    active.catch(() => {});
    let shown = false;
    for (;;) {
      await new Promise((resolve) => setTimeout(resolve, 500));
      const status = await read("status");
      if (status.awaitingConfirmation && !shown) {
        shown = true;
        console.log("Enter a dummy string and choose Import");
      }
      if (status.transferProgress?.stage === "choose") break;
      assert(status.busy);
    }
    assert(shown);
    const cancelled = await read("cancel");
    assert(cancelled.stopRequested);
    console.log(
      "PASS live status during picker and cancellation request. Dismiss picker now.",
    );
    const result = await active;
    assert(result.isError);
    assert.match(result.content[0].text, /cancelled/);
    const status = await read("status");
    assert(!status.busy && !status.transferProgress);
    const history = await read("history");
    const rows = history
      .filter((row) => row.entry.transfer)
      .slice(0, 3)
      .reverse();
    assert.deepEqual(
      rows.map((row) => [row.entry.stage, row.entry.status]),
      [
        ["prepare", "running"],
        ["choose", "running"],
        ["choose", "cancelled"],
      ],
    );
    for (const row of rows) {
      assert.equal(row.serial, "");
      assert.deepEqual(Object.keys(row.entry).sort(), [
        "ms",
        "stage",
        "status",
        "transfer",
      ]);
      assert.equal(row.entry.transfer, "import");
    }
    host.stdin.end();
    assert.deepEqual(await end, [0, null]);
    offline();
    console.log(
      "PASS redacted history and responsive session after cancellation",
    );
  } finally {
    clearTimeout(timer);
    if (host.exitCode === null) host.kill();
  }
}
run().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
