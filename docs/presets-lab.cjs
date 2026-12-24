const { main, guard } = require("./tasks-lab.cjs");
const { execFileSync } = require("node:child_process");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const exe = process.env.TRIM_COVERAGE_EXE;
const identifier = JSON.parse(process.env.TAURI_CONFIG).identifier;
assert.match(identifier, /^store\.chekak\.droidtrim\.presettest\d+$/);
assert(fs.readFileSync(exe).includes(Buffer.from(identifier)));
const target = { serial: "emulator-5584", user: 0 };
const name = "Проверка:<" + require("node:crypto").randomUUID() + ">";
const packages = ["com.android.egg"];
const list = { ...target, action: "list" };
const save = { ...target, action: "save", name, packages };
const load = { ...target, action: "load", name };
function cli(args) {
  guard();
  return JSON.parse(execFileSync(exe,
    ["--call", "presets", JSON.stringify(args), "--allow-tools", "presets"],
    { timeout: 90000, encoding: "utf8" }));
}
async function run() {
  const saved = cli(save);
  assert.deepEqual(saved.at(-1), { name, packages, generation: 0 });
  let loaded;
  await main({
    names: ["presets", "wireless"],
    async session({ rpc, status, pause, notifyCancel, lastId }) {
      const call = (args, tool = "presets") =>
        rpc("tools/call", { name: tool, arguments: args });
      async function get(args, tool) {
        const result = await call(args, tool);
        assert.equal(result.isError, false, result.content[0].text);
        return JSON.parse(result.content[0].text);
      }
      assert.deepEqual(await get(list), saved);
      loaded = await get(load);
      assert.deepEqual([...loaded.selected, ...loaded.skipped], packages);
      assert.deepEqual(await get({ action: "list" }, "wireless"), []);
      for (const args of [save, { ...load, action: "delete" }]) {
        guard();
        const request = call(args);
        const id = lastId();
        for (let i = 0; i < 100; i++) {
          await pause(100);
          if ((await status()).awaitingConfirmation) break;
        }
        assert((await status()).awaitingConfirmation);
        notifyCancel(id);
        const result = await request;
        assert(result.isError);
        assert.equal(JSON.parse(result.content[0].text), "cancelled");
        assert(!(await status()).busy);
        assert.deepEqual(await get(list), saved);
      }
    },
  });
  assert.deepEqual(cli(list), saved);
  assert.deepEqual(cli(load), loaded);
  console.log("PASS API 36 CLI/MCP presets, replace/delete cancellation, wireless list", loaded);
}
run().catch((e) => { console.error(e); process.exitCode = 1; });
