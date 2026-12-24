// Disposable Windows app storage and a single Api36 emulator. Network only with --published.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { main, guard } = require("./tasks-lab.cjs");
const base = require("../knowledge/catalog.json");
const exe = process.env.TRIM_COVERAGE_EXE;
const id = JSON.parse(process.env.TAURI_CONFIG).identifier;
assert.equal(process.platform, "win32");
assert.match(id, /^store\.chekak\.droidtrim\.catalogtest\d+$/);
assert(fs.readFileSync(exe).includes(Buffer.from(id)));
guard();
const root = path.join(process.env.LOCALAPPDATA, id);
fs.mkdirSync(root);
const cache = path.join(root, "knowledge-v1.json");
const status = { action: "status" };
const search = { detailed: true, query: "com.android.egg" };
function cli(name, args, inspect = true) {
  guard();
  return JSON.parse(execFileSync(exe,
    ["--call", name, JSON.stringify(args), ...(inspect ? ["--access", "inspect"] : []), "--allow-tools", name],
    { timeout: 90000, encoding: "utf8" }));
}
async function check(state, catalog) {
  const snapshot = cli("knowledge_update", status);
  assert.equal(snapshot.state, state);
  assert.equal(snapshot.current, catalog.version);
  assert.equal(snapshot.builtin, base.version);
  const rows = cli("knowledge", search);
  assert.equal(rows.entries.length, 1);
  assert.deepEqual(rows.entries[0].en, catalog.entries.find(e => e.package === search.query).en);
  await main({
    names: ["knowledge_update", "knowledge"],
    async session({ rpc }) {
      for (const [name, args, expected] of [
        ["knowledge_update", status, snapshot], ["knowledge", search, rows],
      ]) {
        const response = await rpc("tools/call", { name, arguments: args });
        assert(!response.isError);
        assert.deepEqual(JSON.parse(response.content[0].text), expected);
      }
    },
  });
  console.log("PASS CLI and MCP", state, snapshot.current, snapshot.currentDigest);
  return snapshot.currentDigest;
}
async function run() {
  const next = structuredClone(base);
  next.version = base.version.replace(/\d+$/, n => String(Number(n) + 1));
  next.entries.find(e => e.package === search.query).en.impact = "Local catalog fixture";
  const valid = JSON.stringify(next);
  const invalid = valid.replace('"impact":', '"impa\\u0063t":"shadow","impact":');
  assert.notEqual(invalid, valid);
  assert.deepEqual(JSON.parse(invalid), next);
  const original = await check("builtin", base);
  fs.writeFileSync(cache, valid, { flag: "wx" });
  assert.notEqual(await check("updated", next), original);
  if (process.argv.includes("--published")) {
    const args = { action: "check" };
    const plan = cli("knowledge_update", args, false);
    assert.equal(plan.current, next.version);
    assert.equal(plan.available, false);
    assert.equal(plan.target, base.version);
    assert.equal(plan.digest, original);
    assert.deepEqual(plan.changes, [
      { package: search.query, kind: "changed", fields: ["en.impact"] },
    ]);
    await main({
      names: ["knowledge_update"],
      async session({ rpc }) {
        const response = await rpc("tools/call", { name: "knowledge_update", arguments: args });
        assert(!response.isError);
        assert.deepEqual(JSON.parse(response.content[0].text), plan);
      },
    });
    console.log("PASS published comparison, CLI and MCP", plan.changes[0].fields);
  }
  assert.equal(fs.readFileSync(cache, "utf8"), valid);
  fs.writeFileSync(cache, invalid);
  assert.equal(await check("invalid", base), original);
  assert.equal(fs.readFileSync(cache, "utf8"), invalid);
}
run().catch(e => { console.error(e); process.exitCode = 1; });
