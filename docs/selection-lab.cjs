// Isolated Windows build, Api36, read policy. No package mutations.
const { main, guard, serial } = require("./tasks-lab.cjs");
const { execFileSync } = require("node:child_process");
const assert = require("node:assert/strict");
const exe = process.env.TRIM_COVERAGE_EXE;
const identifier = JSON.parse(process.env.TAURI_CONFIG).identifier;
assert.match(identifier, /^store\.chekak\.droidtrim\.selection\d+$/);
assert(require("node:fs").readFileSync(exe).includes(Buffer.from(identifier)));
const modes = require("../mcp-tools.json").find((t) => t.name === "select")
  .inputSchema.properties.mode.enum;

function cli(name, args) {
  guard();
  return JSON.parse(execFileSync(exe, [
    "--call", name, JSON.stringify(args), "--allow-tools", name,
  ], { encoding: "utf8", timeout: 90000 }));
}

function selection(state, expected) {
  assert.equal(state.serial, serial);
  assert.equal(state.profile, 0);
  assert.equal(state.policy, "read");
  assert(!state.busy && !state.stale && !state.awaitingConfirmation);
  assert.deepEqual([...state.selected].sort(), [...expected].sort());
}

async function run() {
  guard();
  let all, eligible, pair;
  await main({
    names: ["packages", "select"],
    async session({ rpc, status }) {
      selection(await status(), []);
      async function call(name, args, failure = false) {
        const reply = await rpc("tools/call", { name, arguments: args });
        assert.equal(reply.isError, failure, reply.content[0].text.slice(0, 100));
        if (!failure) return JSON.parse(reply.content[0].text);
      }
      async function list(query = "") {
        const result = await call("packages", { query, limit: 500 });
        assert.equal(result.items.length, result.total);
        return result.items;
      }
      all = await list();
      assert(all.length > 50 && all.every((r) => r.selected === false));
      eligible = all.filter((r) => r.bulkEligible).map((r) => r.p);
      assert(eligible.includes("com.android.egg"));
      assert.equal(all.find((r) => r.p === "com.android.systemui").bulkEligible, false);
      assert(all.every((r) => !r.unsafe || !r.bulkEligible));
      pair = [eligible[0], eligible.at(-1)];
      assert.notEqual(...pair);
      async function change(mode, packages, expected) {
        selection(await call("select", { mode, packages }), expected);
        selection(await status(), expected);
      }
      await change("replace", [...pair, ...pair], pair);
      await call("select", { mode: "replace", packages: [pair[0], "org.invalid.missing"] }, true);
      selection(await status(), pair);
      await change("remove", [pair[0]], [pair[1]]);
      await change("add", [pair[0]], pair);
      await change("clear", undefined, []);
      await change("allFiltered", undefined, eligible);
      const selected = await list();
      assert.deepEqual(selected.filter((r) => r.selected).map((r) => r.p), eligible);
      const subset = await list("com.android.egg");
      assert(subset.some((r) => r.p === "com.android.egg" && r.selected));
      const remaining = eligible.filter((p) => !subset.some((r) => r.p === p));
      assert(remaining.length > 0);
      await change("clearFiltered", undefined, remaining);
      await change("allFiltered", undefined, eligible);
      await change("clear", undefined, []);
      console.log("PASS MCP mixed selection, invalid replacement, scope and recovery", eligible.length, "/", all.length);
    },
  });
  assert.deepEqual(cli("packages", { limit: 500 }).items, all);
  for (const mode of modes) {
    const explicit = ["add", "remove", "replace"].includes(mode);
    const expected = mode === "allFiltered" ? eligible : ["add", "replace"].includes(mode) ? pair : [];
    selection(cli("select", explicit ? { mode, packages: pair } : { mode }), expected);
    console.log("PASS fresh CLI", mode, expected.length);
  }
  const columns = require("../mcp-tools.json").find((t) => t.name === "view")
    .inputSchema.properties.sort.enum;
  const configurations = columns.map((sort, i) => ({
    sort, secondary: columns[(i + 1) % columns.length], compact: !!(i % 2),
    nameWidth: 200 + i, groupWidth: 100 + i, riskWidth: 110 + i,
    checkWidth: 30 + i, width: 120 + i, hideRisk: i === 1, hideCategory: i === 2,
  }));
  const pages = [];
  await main({
    names: ["packages", "view"],
    async session({ rpc, status }) {
      selection(await status(), []);
      async function call(name, args) {
        const reply = await rpc("tools/call", { name, arguments: args });
        assert.equal(reply.isError, false);
        return JSON.parse(reply.content[0].text);
      }
      const before = (await status()).settings.view;
      const invalid = await rpc("tools/call", {
        name: "view", arguments: { sort: "name", favorites: true, favorite: "org.invalid.missing" },
      });
      assert.equal(invalid.isError, true);
      assert.deepEqual((await status()).settings.view, before);
      for (const config of configurations) {
        const view = await call("view", config);
        for (const [k,v] of Object.entries(config)) assert.equal(view[k], v);
        const page = (await call("packages", { limit: 500 })).items;
        assert.equal(page.length, all.length);
        for (let i = 1; i < page.length; i++) {
          for (const k of [config.sort, config.secondary, "p"]) {
            const a = page[i-1][k], b = page[i][k];
            if (a === b) continue;
            // Compare ASCII identifiers independently of the WebView locale.
            if (k !== "name" && /^[a-z.]+$/.test(a) && /^[a-z.]+$/.test(b))
              assert(a.localeCompare(b) < 0);
            break;
          }
        }
        pages.push(page);
      }
      const toggle = { favorite: "com.android.egg", favorites: true };
      await call("view", toggle);
      assert.deepEqual((await call("packages", {})).items.map((r) => r.p), [toggle.favorite]);
      await call("view", toggle);
      assert.equal((await call("packages", {})).total, 0);
      await call("view", { favorites: false });
      console.log("PASS MCP view sorting, dimensions, favorites and rejected update");
    },
  });
  for (const [i, config] of configurations.entries()) {
    const view = cli("view", config);
    for (const [k,v] of Object.entries(config)) assert.equal(view[k], v);
    assert.deepEqual(cli("packages", { limit: 500 }).items, pages[i]);
    console.log("PASS CLI persisted view", config.sort, config.secondary);
  }
  cli("view", { sort: "p", secondary: "p", compact: false,
    nameWidth: 0, groupWidth: 99, riskWidth: 106, checkWidth: 26, width: 128 });
}
run().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
