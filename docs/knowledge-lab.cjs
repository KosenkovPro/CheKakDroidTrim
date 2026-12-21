const { main, guard } = require("./tasks-lab.cjs");
const { execFileSync } = require("node:child_process");
const assert = require("node:assert/strict");
const catalog = require("../knowledge/catalog.json");
const args = { detailed: true, evidence: "guard", query: "Интерфейс системы" };
async function run() {
  let response, status;
  await main({
    names: ["knowledge", "knowledge_update"],
    async session({ rpc }) {
      const search = async (input) => {
        guard();
        const value = await rpc("tools/call", {
          name: "knowledge",
          arguments: input,
        });
        assert.equal(value.isError, false);
        return JSON.parse(value.content[0].text);
      };
      const state = await rpc("tools/call", {
        name: "knowledge_update",
        arguments: { action: "status" },
      });
      assert.equal(state.isError, false);
      status = JSON.parse(state.content[0].text);
      assert.equal(status.builtin, catalog.version);
      assert.match(status.currentDigest, /^[a-f0-9]{64}$/);
      assert.equal(status.state, "builtin");
      if (process.argv.includes("--missing-source")) {
        const check = await rpc("tools/call", {
          name: "knowledge_update",
          arguments: { action: "check" },
        });
        assert.equal(check.isError, true);
        assert.match(check.content[0].text, /404/);
        const after = await rpc("tools/call", {
          name: "knowledge_update",
          arguments: { action: "status" },
        });
        assert.deepEqual(after, state);
        console.log("PASS missing source 404 preserves catalog");
      }
      response = await search(args);
      assert.equal(response.version, catalog.version);
      assert.equal(response.total, catalog.entries.length);
      assert.deepEqual(
        response.entries.map((e) => e.package),
        ["com.android.systemui"],
      );
      assert.equal(response.entries[0].ruleSource, catalog.sources.guard);
      const old = await search({ query: "Easter Egg" });
      assert.equal(old[0][0], "com.android.egg");
      assert.equal(old[0][1].length, 4);
      await assert.rejects(search({ evidence: "verified" }), /-32602/);
      console.log(
        "PASS MCP version, source, legacy format and invalid evidence",
      );
    },
  });
  guard();
  const result = execFileSync(
    "target/lab.exe",
    [
      "--call",
      "knowledge",
      JSON.stringify(args),
      "--access",
      "inspect",
      "--allow-tools",
      "knowledge",
    ],
    { encoding: "utf8", timeout: 60000 },
  );
  assert.deepEqual(JSON.parse(result), response);
  guard();
  const local = execFileSync(
    "target/lab.exe",
    [
      "--call",
      "knowledge_update",
      '{"action":"status"}',
      "--access",
      "inspect",
      "--allow-tools",
      "knowledge_update",
    ],
    { encoding: "utf8", timeout: 60000 },
  );
  assert.deepEqual(JSON.parse(local), status);
  console.log("PASS CLI inspect matches MCP for search and update status");
}
run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
