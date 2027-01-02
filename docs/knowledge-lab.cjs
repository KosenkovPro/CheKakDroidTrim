const { main, guard, serial } = require("./tasks-lab.cjs");
const { spawnSync, execFileSync } = require("node:child_process");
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
    { encoding: "utf8", timeout: 90000, maxBuffer: 8*1024*1024 },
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
  const compare = process.argv.includes("--profile");
  const request = { serial, user: 0, knowledgeQuery: "" };
  let report;
  await main({
    names: ["knowledge", "knowledge_update", ...(compare ? ["analyze_device", "profile", "sync"] : [])],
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
      if (compare) {
        const inventory = async (input, failure = false) => {
          guard();
          const result = await rpc("tools/call", {name: "analyze_device", arguments: input});
          assert.equal(result.isError, failure, result.content[0].text.slice(0, 100));
          return JSON.parse(result.content[0].text);
        };
        await inventory({knowledgeQuery: ""}, true);
        await inventory({...request, user: 10}, true);
        report = await inventory(request);
        assert.equal(report.inventory.user, 0);
        assert.equal(report.inventory.serial, serial);
        assert.equal(report.inventory.sdk, 36);
        assert.equal(report.entries.length, catalog.entries.length);
        const filtered = await inventory({...request, evidence: "guard", knowledgeQuery: "SystemUI"});
        assert.deepEqual(filtered.entries.map(row => row.package), ["com.android.systemui"]);
        assert.equal(filtered.inventory.listed, 1);
        assert(!("inventory" in await search(args)));
        const switchTo = async (user, retry = false) => {
          guard();
          const result = await rpc("tools/call", {name: "profile", arguments: {serial, user, retry}});
          assert(!result.isError);
        };
        try {
          await switchTo(10);
          await inventory(request, true);
          const second = await inventory({...request, user: 10});
          assert.equal(second.inventory.user, 10);
          assert.notEqual(second.inventory.generation, report.inventory.generation);
          await switchTo(10, true);
          await inventory({...request, user: 10}, true);
          const sync = await rpc("tools/call", {name:"sync", arguments:{serial}});
          assert(!sync.isError);
          assert.deepEqual(await inventory({...request, user: 10}), second);
          console.log("PASS profile 10, retry blocked until full sync", second.inventory.listed);
        } finally {
          await switchTo(0);
        }
      }
      console.log(
        "PASS MCP version, source, legacy format and invalid evidence",
      );
    },
  });
  assert.deepEqual(cli("knowledge", args), response);
  if (compare) {
    assert.deepEqual(cli("analyze_device", request), report);
    const shell = (...params) => execFileSync("adb", ["-s", serial, "shell", ...params],
      {encoding: "utf8", timeout: 15000}).trim();
    guard();
    assert.equal(report.inventory.fingerprint, shell("getprop", "ro.build.fingerprint"));
    const list = flag => new Set(shell("pm", "list", "packages", "-s", flag, "--user", "0")
      .split(/\r?\n/).map(line => line.replace(/^package:/, "")));
    const all = list("-u"), enabled = list("-e"), disabled = list("-d");
    const versions = new Map([...shell("pm", "list", "packages", "-s", "-u", "--show-versioncode",
      "--user", "0").matchAll(/package:(\S+) versionCode:(\d+)/g)].map(([,id,v]) => [id, v]));
    let listed = 0;
    for (const {package: id, observation: item} of report.entries) {
      assert.equal(item.listed, all.has(id), id);
      assert.equal(item.versionCode, versions.get(id) ?? null, id);
      assert.equal(item.state, enabled.has(id) ? "Enabled" : disabled.has(id) ? "Disabled"
        : all.has(id) ? "Uninstalled" : null, id);
      listed += Number(item.listed);
    }
    assert.equal(report.inventory.listed, listed);
    assert.equal(report.inventory.unlisted, report.entries.length - listed);
    const home = shell("cmd", "package", "resolve-activity", "--brief", "--user", "0",
      "-a", "android.intent.action.MAIN", "-c", "android.intent.category.HOME")
      .split(/\r?\n/).at(-1).split("/")[0];
    assert.match(report.entries.find(row => row.package === home)?.observation.role, /\bhome\b/);
    console.log("PASS profile CLI/MCP and ADB", listed, "/", report.entries.length, home);
  }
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
