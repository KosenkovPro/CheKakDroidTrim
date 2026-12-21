const { main, guard } = require("./tasks-lab.cjs");
const { execFileSync } = require("node:child_process");
const assert = require("node:assert/strict");
const catalog = require("../knowledge/catalog.json");
const args = { detailed: true, evidence: "guard", query: "Интерфейс системы" };
async function run() {
  let response;
  await main({
    names: ["knowledge"],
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
  console.log("PASS CLI inspect matches MCP");
}
run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
