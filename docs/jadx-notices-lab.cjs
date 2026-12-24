// Windows isolated build, existing verified JAR, no attached Android devices.
const assert = require("node:assert/strict");
const { execFileSync, spawn } = require("node:child_process");
const { createHash } = require("node:crypto");
const {
  readFileSync,
  writeFileSync,
  statSync,
  copyFileSync,
  mkdirSync,
  constants,
} = require("node:fs");
const { resolve, join } = require("node:path");
const app = process.env.TRIM_COVERAGE_EXE;
const id = JSON.parse(process.env.TAURI_CONFIG).identifier;
assert.match(id, /^store\.chekak\.droidtrim\.noticetest\d+$/);
assert(readFileSync(app).includes(Buffer.from(id)));
const dir = resolve(process.env.LOCALAPPDATA, id);
const archive = "jadx-1.5.7-all.jar";
const expected =
  "31d8d8add65e5c7fcc130c9acc006a45466a1345155d722fb6577e0975136ecf";
const original = join(process.env.TRIM_TEST_ENGINE_HOME, archive);
const jar = join(dir, archive);
const file = join(dir, "JADX-1.5.7-NOTICES.txt");
const reference = readFileSync(
  resolve(__dirname, "../packaging/JADX-NOTICES.txt"),
);
const hash = (data) => createHash("sha256").update(data).digest("hex");
function isolated() {
  assert.equal(
    execFileSync("adb", ["devices"], {
      encoding: "utf8",
      timeout: 10000,
    }).trim(),
    "List of devices attached",
  );
}
isolated();
assert.equal(hash(readFileSync(original)), expected);
mkdirSync(dir);
copyFileSync(original, jar, constants.COPYFILE_EXCL);
const stamp = statSync(jar, { bigint: true }).mtimeNs;
const verify = (result) => {
  assert.equal(result.installed, true);
  assert.equal(result.sha256, expected);
  assert.equal(resolve(result.noticeFile), file);
  assert.equal(result.noticeSha256, hash(reference));
  assert.deepEqual(readFileSync(file), reference);
  assert.equal(statSync(jar, { bigint: true }).mtimeNs, stamp);
  assert.equal(hash(readFileSync(jar)), expected);
};
const flags = ["--allow-tools", "jadx_setup"];
const options = { encoding: "utf8", timeout: 90000 };
const cli = JSON.parse(
  execFileSync(app, ["--call", "jadx_setup", "{}", ...flags], options),
);
verify(cli);
isolated();
writeFileSync(file, "incomplete");
const messages = [
  {
    id: 1,
    method: "initialize",
    params: {
      protocolVersion: "2025-11-25",
      capabilities: {},
      clientInfo: { name: "notice-test", version: "1" },
    },
  },
  { method: "notifications/initialized", params: {} },
  {
    id: 2,
    method: "tools/call",
    params: { name: "jadx_setup", arguments: {} },
  },
];

const { createInterface } = require("node:readline");
async function run() {
  const host = spawn(app, ["--mcp", ...flags], {
    stdio: ["pipe", "pipe", "inherit"],
  });
  const done = require("node:events").once(host, "exit");
  const timer = setTimeout(() => host.kill(), 90000);
  try {
    const lines = createInterface({ input: host.stdout })[
      Symbol.asyncIterator
    ]();
    for (const request of messages) {
      host.stdin.write(JSON.stringify({ jsonrpc: "2.0", ...request }) + "\n");
      if (!request.id) continue;
      const reply = JSON.parse((await lines.next()).value);
      assert.equal(reply.id, request.id);
      assert(!reply.error && !reply.result.isError);
      if (request.id === 2) {
        const result = JSON.parse(reply.result.content[0].text);
        verify(result);
        assert.deepEqual(result, cli);
      }
    }
    host.stdin.end();
    assert.deepEqual(await done, [0, null]);
    isolated();
    console.log(
      "PASS CLI and MCP notice installation, repaired partial file, JAR unchanged",
      hash(reference),
    );
  } finally {
    clearTimeout(timer);
    if (host.exitCode === null) host.kill();
  }
}
run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
