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

async function main(matrix) {
  if (matrix?.session && matrix.emulatorGuard) matrix.emulatorGuard();
  else guard();
  const proc = spawn(
    exe,
    [
      "--mcp",
      "--allow-tools",
      matrix
        ? ["status", ...matrix.names].join(",")
        : "performance,status,system_health",
    ],
    { stdio: ["pipe", "pipe", "inherit"] },
  );
  const finished = once(proc, "exit");
  const timer = setTimeout(() => proc.kill(), matrix ? 600000 : 90000);
  const pending = new Map();
  proc.once("exit", () => {
    for (const r of pending.values()) r.reject(Error("Server exited"));
    pending.clear();
  });
  let seq = 0;
  createInterface({ input: proc.stdout }).on("line", (line) => {
    const msg = JSON.parse(line);
    if(process.env.TRIM_TRACE_RPC)console.log("response",msg.id, msg.error?.code??"ok");
    const entry = pending.get(msg.id);
    assert(entry, "Unexpected response " + msg.id);
    pending.delete(msg.id);
    if (msg.error)
      entry.reject(Object.assign(Error(String(msg.error.code) + " " + msg.error.message), { data: msg.error.data }));
    else entry.resolve(msg.result);
  });
  const rpc = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const id = ++seq;
      if(process.env.TRIM_TRACE_RPC)console.log("request",id,method);
      pending.set(id, { resolve, reject });
      proc.stdin.write(
        JSON.stringify({ jsonrpc: "2.0", method, id, params }) + "\n",
      );
    });
  const pause = (ms) => new Promise((r) => setTimeout(r, ms));
  const args = { serial, action: "record", samples: 3, intervalMs: 1000 };
  const start = (a = args, ttl = 60000) =>
    rpc("tools/call", { name: "performance", arguments: a, task: { ttl } });
  const status = async () =>
    JSON.parse((await rpc("tools/call", { name: "status" })).content[0].text);
  try {
    const init = await rpc("initialize", {
      protocolVersion: "2025-11-25",
      capabilities: {},
      clientInfo: { name: "task-test", version: "1" },
    });
    if (!matrix?.session) assert(init.capabilities.tasks.requests.tools.call);
    proc.stdin.write(
      JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }) +
        "\n",
    );
    if (matrix?.session) {
      const notifyCancel = (requestId) =>
        proc.stdin.write(
          JSON.stringify({
            jsonrpc: "2.0",
            method: "notifications/cancelled",
            params: { requestId },
          }) + "\n",
        );
      await matrix.session({
        rpc,
        status,
        pause,
        notifyCancel,
        lastId: () => seq,
      });
      return;
    }
    if (matrix) {
      const initial = await status();
      assert.equal(initial.serial, serial);
      assert.equal(initial.profile, 0);
      assert(!initial.stale);
      const list = (await rpc("tools/list")).tools;
      assert.deepEqual(
        list
          .filter((t) => t.execution?.taskSupport === "optional")
          .map((t) => t.name)
          .sort(),
        [...matrix.names].sort(),
      );
      await matrix.run(async (name, args) => {
        guard();
        const started = Date.now();
        console.log("START", name);
        const { task } = await rpc("tools/call", {
          name,
          arguments: args,
          task: { ttl: 600000 },
        });
        assert.equal(task.status, "working");
        const key = { taskId: task.taskId };
        const polls = [];
        const heartbeat = setInterval(() => {
          polls.push(rpc("tasks/get", key).then(
            state => console.log("POLL", name, state.status),
            error => error,
          ));
        }, 15000);
        const result = await rpc("tasks/result", key).finally(() => clearInterval(heartbeat));
        for (const error of await Promise.all(polls)) if (error) throw error;
        assert.equal(
          result._meta["io.modelcontextprotocol/related-task"].taskId,
          key.taskId,
        );
        assert.equal(
          result.isError,
          false,
          name + " " + result.content[0].text.slice(0, 200),
        );
        const final = await rpc("tasks/get", key);
        assert.equal(final.status, "completed");
        assert.equal(final.createdAt, task.createdAt);
        assert(Date.parse(final.lastUpdatedAt) >= Date.parse(task.createdAt));
        assert(
          (await rpc("tasks/list")).tasks.some(
            (t) => t.taskId === key.taskId && t.status === "completed",
          ),
        );
        assert(!(await status()).busy);
        return {
          value: JSON.parse(result.content[0].text),
          ms: Date.now() - started,
        };
      });
      assert.deepEqual((await status()).selected, initial.selected);
      return;
    }
    assert.equal((await status()).serial, serial);
    await assert.rejects(
      rpc("tools/call", { name: "status", task: {} }),
      /-32601/,
    );
    await assert.rejects(rpc("tasks/get", { taskId: "unknown" }), /-32602/);
    const task = (await start()).task;
    assert.equal(task.status, "working");
    assert.equal(task.ttl, 60000);
    assert(Number.isFinite(Date.parse(task.createdAt)));
    const key = { taskId: task.taskId };
    let done = false;
    const waiting = rpc("tasks/result", key).then((v) => {
      done = true;
      return v;
    });
    await pause(550);
    assert.equal((await rpc("tasks/get", key)).status, "working");
    assert.equal((await rpc("tasks/list")).tasks[0].taskId, key.taskId);
    assert(!done);
    await assert.rejects(start(), /-32603/);
    const result = await waiting;
    assert.equal(result.isError, false);
    assert.equal(
      result._meta["io.modelcontextprotocol/related-task"].taskId,
      key.taskId,
    );
    const series = JSON.parse(result.content[0].text);
    assert.equal(series.samples.length, 3);
    assert.equal((await rpc("tasks/get", key)).status, "completed");
    assert.deepEqual(await rpc("tasks/result", key), result);
    await assert.rejects(rpc("tasks/cancel", key), /-32602/);
    const cancelled = {
      taskId: (await start({ ...args, samples: 20 })).task.taskId,
    };
    const waitCancel = rpc("tasks/result", cancelled);
    await pause(600);
    assert.equal((await rpc("tasks/cancel", cancelled)).status, "cancelled");
    assert.equal((await waitCancel).isError, true);
    for (let i = 0; i < 30 && (await status()).busy; i++) await pause(300);
    assert.equal((await status()).busy, false);
    assert.equal((await rpc("tasks/get", cancelled)).status, "cancelled");
    const failed = {
      taskId: (await start({ ...args, samples: 1 }, 1000)).task.taskId,
    };
    assert.equal((await rpc("tasks/result", failed)).isError, true);
    assert.equal((await rpc("tasks/get", failed)).status, "failed");
    await pause(1400);
    await assert.rejects(rpc("tasks/get", failed), /-32602/);
    assert.equal((await rpc("tasks/list")).tasks.length, 2);
    console.log(
      "PASS concurrent polling, blocked result, repeat, failure, cancellation, expiry",
    );
  } finally {
    proc.stdin.end();
    try {
      assert.deepEqual(await finished, [0, null]);
    } finally {
      clearTimeout(timer);
    }
  }
  guard();
  const cli = spawnSync(
    exe,
    [
      "--task",
      "system_health",
      JSON.stringify({ serial, user: 0 }),
      ...inspect,
    ],
    { encoding: "utf8", timeout: 60000 },
  );
  assert.equal(cli.status, 0, cli.stdout.slice(0, 200));
  const rows = cli.stdout
    .trim()
    .split(/\r?\n/)
    .map((x) => JSON.parse(x).result);
  assert.equal(rows.length, 2);
  assert.equal(
    rows[0].task.taskId,
    rows[1]._meta["io.modelcontextprotocol/related-task"].taskId,
  );
  assert(JSON.parse(rows[1].content[0].text).checks.length > 0);
  console.log("PASS CLI task in inspect mode");
}
module.exports = { main, guard, serial };
if (require.main === module)
  main().catch((e) => {
    console.error(e);
    process.exitCode = 1;
  });
