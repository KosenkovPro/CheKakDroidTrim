// Windows, no devices. Enter a dummy test string locally, leave native file pickers untouched.
const { execFileSync, spawn } = require("node:child_process");
const { once } = require("node:events");
const { createInterface } = require("node:readline");
const { readFileSync } = require("node:fs");
const assert = require("node:assert/strict");
const app = process.env.TRIM_COVERAGE_EXE;
const trace = (...fields) => {
  if (process.env.TRIM_BRIDGE_TRACE) console.log(Date.now(), ...fields);
};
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
    [
      "--mcp",
      "--allow-tools",
      "archive_transfer,inspect_archive,status,history,cancel",
    ],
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
      trace("send", id, method, params.name);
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
    trace("receive", msg.id, msg.error?.code);
    const p = pending.get(msg.id);
    pending.delete(msg.id);
    if (msg.error) p.reject(Error([msg.error.code, msg.error.data?.lastStage].filter(Boolean).join(" ")));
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
    const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
    async function cancelPicker(active, requestId, notify) {
      const start = Date.now();
      if (notify)
        send({
          method: "notifications/cancelled",
          params: { requestId, reason: "test" },
        });
      else assert((await read("cancel")).stopRequested);
      let watchdog;
      try {
        const result = await Promise.race([
          active,
          new Promise((_, reject) => {
            watchdog = setTimeout(
              () => reject(Error("Picker cancellation timed out")),
              5000,
            );
          }),
        ]);
        assert(result.isError);
        assert.match(result.content[0].text, /cancelled/);
        const status = await read("status");
        assert(!status.busy && !status.transferProgress);
        console.log(
          "PASS picker cancellation and next status",
          notify ? "notification" : "tool",
          Date.now() - start,
          "ms",
        );
      } finally {
        clearTimeout(watchdog);
      }
    }
    const cycles = process.argv.includes("--stress") ? 20 : 2;
    let previous;
    for (let i = 0; i < cycles; i++) {
      const notify = i % 2 === 1;
      const inspect = tool("inspect_archive");
      const requestId = seq;
      inspect.catch(() => {});
      await delay(900);
      if (previous !== undefined) {
        send({
          method: "notifications/cancelled",
          params: { requestId: previous, reason: "late" },
        });
      }
      await delay(300);
      assert((await read("status")).busy);
      await cancelPicker(inspect, requestId, notify);
      previous = requestId;
    }
    if (!process.argv.includes("--inspect-only")) {
      const args = {
        serial: "emulator-5584",
        user: 0,
        package: "com.android.egg",
        action: "import",
      };
      const active = tool("archive_transfer", args);
      const requestId = seq;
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
      await delay(1200);
      await cancelPicker(active, requestId, false);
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
      console.log("PASS redacted history");
    }
    host.stdin.end();
    assert.deepEqual(await end, [0, null]);
    offline();
    console.log("PASS session exit after cancellation");
  } finally {
    clearTimeout(timer);
    if (host.exitCode === null) host.kill();
  }
}
run().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
