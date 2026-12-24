const { main, guard } = require("./tasks-lab.cjs");
const { spawnSync } = require("node:child_process");
const assert = require("node:assert/strict");
const catalog = require("../knowledge/catalog.json");
const args = { detailed: true, evidence: "guard", query: "Интерфейс системы" };
const live = process.argv.includes("--published");
const wrong = { action: "install", digest: "0".repeat(64) };
const changed = /Редакция базы изменилась|Catalog changed/;
function cli(name, input, inspect = true, failure = false) {
  guard();
  const result = spawnSync(
    process.env.TRIM_COVERAGE_EXE || "target/lab.exe",
    [
      "--call",
      name,
      JSON.stringify(input),
      ...(inspect ? ["--access", "inspect"] : []),
      "--allow-tools",
      name,
    ],
    { encoding: "utf8", timeout: 90000 },
  );
  if (result.error) throw result.error;
  assert.equal(result.signal, null);
  if (failure) {
    assert.notEqual(result.status, 0);
    assert.match(result.stdout + result.stderr, changed);
    return;
  }
  assert.equal(result.status, 0, result.stdout + result.stderr);
  return JSON.parse(result.stdout);
}
async function run() {
  let response, status, plan, reset;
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
      if (live) {
        const update = async (input) => {
          guard();
          const result = await rpc("tools/call", {
            name: "knowledge_update",
            arguments: input,
          });
          assert.equal(result.isError, false, result.content[0].text);
          return JSON.parse(result.content[0].text);
        };
        plan = await update({ action: "check" });
        assert.deepEqual(plan, {
          ...status,
          available: false,
          changes: [],
          target: catalog.version,
          digest: status.currentDigest,
        });
        assert.notEqual(plan.digest, wrong.digest);
        const stale = await rpc("tools/call", {
          name: "knowledge_update",
          arguments: wrong,
        });
        assert.equal(stale.isError, true);
        assert.match(stale.content[0].text, changed);
        assert.deepEqual(
          await update({ action: "install", digest: plan.digest }),
          plan,
        );
        reset = await update({ action: "reset" });
        assert.deepEqual(reset, plan);
        assert.deepEqual(await update({ action: "status" }), status);
        console.log(
          "PASS MCP published catalog, stale rejection and no-op install/reset",
          plan.digest,
        );
      }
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
      assert.equal(response.entries[0].packageReference.kind, "aospManifest");
      assert.match(response.entries[0].packageReference.url, /SystemUI\/AndroidManifest\.xml$/);
      const old = await search({ query: "Easter Egg" });
      assert.equal(old[0][0], "com.android.egg");
      assert.equal(old[0][1].length, 4);
      await assert.rejects(search({ evidence: "verified" }), /-32602/);
      console.log(
        "PASS MCP version, source, legacy format and invalid evidence",
      );
    },
  });
  assert.deepEqual(cli("knowledge", args), response);
  if (live) {
    const update = (input, failure) =>
      cli("knowledge_update", input, false, failure);
    assert.deepEqual(update({ action: "check" }), plan);
    update(wrong, true);
    assert.deepEqual(update({ action: "install", digest: plan.digest }), plan);
    assert.deepEqual(update({ action: "reset" }), reset);
    console.log(
      "PASS CLI matches MCP for published check, stale rejection and no-op install/reset",
    );
  }
  assert.deepEqual(cli("knowledge_update", { action: "status" }), status);
  console.log("PASS CLI inspect matches MCP for search and update status");
}
run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
