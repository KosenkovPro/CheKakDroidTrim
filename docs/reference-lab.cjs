// Desktop protocol checks without Android targets. Run against the isolated lab build.
const assert = require("node:assert/strict");
const { spawn, spawnSync, execFileSync } = require("node:child_process");
const { createInterface } = require("node:readline");
const { readFileSync } = require("node:fs");
const tools = require("../mcp-tools.json");
const exe = process.env.TRIM_COVERAGE_EXE || "target/lab.exe";
function cli(method, params = {}, code = 0) {
  const r = spawnSync(exe, ["--reference", method, JSON.stringify(params)], {
    encoding: "utf8",
    timeout: 10000,
    maxBuffer: 2 ** 21,
    env: { SystemRoot: process.env.SystemRoot, PATH: "" },
  });
  assert.equal(r.status, code, String(r.error || r.stderr));
  return JSON.parse(r.stdout);
}
async function main() {
  assert.equal(
    execFileSync("adb", ["devices"], { encoding: "utf8" }).trim(),
    "List of devices attached",
    "Disconnect all devices before running",
  );
  const app = spawn(exe, ["--mcp"], { stdio: ["pipe", "pipe", "inherit"] });
  const out = createInterface({ input: app.stdout })[Symbol.asyncIterator]();
  let seq = 0;
  const timer = setTimeout(() => app.kill(), 90000);
  async function rpc(method, params = {}, code = 0) {
    const id = ++seq;
    app.stdin.write(
      JSON.stringify({ jsonrpc: "2.0", method, id, params }) + "\n",
    );
    const line = await out.next();
    assert(!line.done, "MCP closed unexpectedly");
    const result = JSON.parse(line.value);
    assert.equal(result.id, id);
    if (code) {
      assert.equal(result.error?.code, code, method);
      assert.deepEqual(cli(method, params, 2).error, result.error);
      return;
    }
    assert(!result.error, JSON.stringify(result.error));
    if (method.startsWith("resources/") || method.startsWith("prompts/"))
      assert.deepEqual(result.result, cli(method, params));
    return result.result;
  }
  try {
    const init = await rpc("initialize", {
      protocolVersion: "2025-11-25",
      capabilities: {},
      clientInfo: { name: "ref-test", version: "1" },
    });
    const sample = "ro.product.brand=Samsung\nro.product.manufacturer=Google";
    const native = spawnSync(exe, ["--call", "oem_catalog", JSON.stringify({sample})], {
      encoding: "utf8", timeout: 10000,
      env: { SystemRoot: process.env.SystemRoot, PATH: "", TRIM_BRIDGE_TRACE: "1" },
    });
    assert.equal(native.status, 0, String(native.error || native.stderr));
    assert.doesNotMatch(native.stderr, /trim-bridge (Setup|Ready|Dispatch)/);
    const catalog = await rpc("tools/call", {name: "oem_catalog", arguments: {sample}});
    assert.deepEqual(JSON.parse(catalog.content[0].text), JSON.parse(native.stdout));
    assert.equal(JSON.parse(native.stdout).simulation.conflict, true);
    assert.equal((await rpc("tools/call", {name: "oem_catalog",
      arguments: {sample: "ro.serialno=not-allowed"}})).isError, true);
    assert.deepEqual(init.capabilities, {
      tools: {},
      resources: {},
      prompts: {},
      tasks: { list: {}, cancel: {}, requests: { tools: { call: {} } } },
    });
    app.stdin.write(
      JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }) +
        "\n",
    );
    assert.deepEqual((await rpc("tools/list")).tools, tools);
    const { resources } = await rpc("resources/list");
    assert.equal(resources.length, 3);
    for (const { uri } of resources) {
      const result = await rpc("resources/read", { uri });
      const text = result.contents[0].text;
      if (uri.endsWith("/tools")) assert.deepEqual(JSON.parse(text), tools);
      else
        assert.equal(
          text,
          readFileSync(
            uri.endsWith("/ru") ? "docs/MCP.md" : "docs/EN.md",
            "utf8",
          ),
        );
    }
    const { resourceTemplates } = await rpc("resources/templates/list");
    assert.equal(resourceTemplates.length, 1);
    for (const tool of tools) {
      const uri = resourceTemplates[0].uriTemplate.replace("{name}", tool.name);
      const { contents } = await rpc("resources/read", { uri });
      assert.deepEqual(JSON.parse(contents[0].text), tool);
    }
    const { prompts } = await rpc("prompts/list");
    assert.equal(prompts.length, 5);
    for (const prompt of prompts) {
      for (const language of ["ru", "en"]) {
        const args = { language };
        for (const a of prompt.arguments.filter((a) => a.required))
          args[a.name] = {
            package: "org.a",
            other: "org.b",
            snapshot: "123-test.json",
          }[a.name];
        const result = await rpc("prompts/get", {
          name: prompt.name,
          arguments: args,
        });
        const [message] = result.messages;
        assert.equal(message.role, "user");
        assert(
          message.content.text.includes(
            language === "ru" ? "Только чтение" : "Read only",
          ),
        );
        assert(!message.content.text.includes("{"));
      }
    }
    await rpc(
      "prompts/get",
      { name: "privacy-review", arguments: { package: "bad\nid" } },
      -32602,
    );
    await rpc(
      "prompts/get",
      {
        name: "restore-preview",
        arguments: { package: "org.a", snapshot: "../bad.json" },
      },
      -32602,
    );
    await rpc("resources/read", { uri: "file:///etc/hosts" }, -32002);
    await rpc("resources/read", { uri: "droidtrim://tools/unknown" }, -32002);
    assert.equal(cli("tools/call", { name: "sync" }, 2).error.code, -32601);
    assert.deepEqual(await rpc("ping"), {});
    console.log(
      "PASS",
      resources.length,
      "resources,",
      tools.length,
      "schemas,",
      prompts.length,
      "bilingual prompts, invalid inputs and CLI isolation",
    );
  } finally {
    app.stdin.end();
    clearTimeout(timer);
  }
}
main().catch((e) => {
  console.error(String(e).slice(0, 320), e.stack.split("\n").slice(-3));
  process.exitCode = 1;
});
