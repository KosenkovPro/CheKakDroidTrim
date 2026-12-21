const { SessionTasks, taskTools } = require("../ui/tasks.js");
const assert = require("node:assert/strict");
const test = require("node:test");
test("task support matches the advertised registry", () => {
  assert.deepEqual(
    [...taskTools].sort(),
    require("../mcp-tools.json")
      .filter((t) => t.execution?.taskSupport === "optional")
      .map((t) => t.name)
      .sort(),
  );
  for (const key of [
    "apply",
    "install_apk",
    "policy",
    "privacy_profile",
    "restore_selected",
    "safe_apply",
    "reboot",
    "files",
  ])
    assert(!taskTools.has(key));
});
test("terminal status is immutable and results remain readable", async () => {
  const tasks = new SessionTasks();
  const a = tasks.create("performance", null, true);
  assert.equal(a.state.status, "working");
  const pending = a.done;
  assert.equal(tasks.finish(a, "cancelled", "cancelled"), true);
  assert.equal(tasks.finish(a, "completed", { secret: "late" }), false);
  const result = await pending;
  assert.equal(result.isError, true);
  assert.equal(
    result._meta["io.modelcontextprotocol/related-task"].taskId,
    a.state.taskId,
  );
  assert.equal(JSON.parse(result.content[0].text), "cancelled");
  assert.deepEqual(await a.done, result);
  assert.equal(tasks.get(a.state.taskId).state.status, "cancelled");
});
test("local results cannot be listed or read remotely, TTL and capacity are bounded", () => {
  const tasks = new SessionTasks();
  const local = tasks.create("profile_dependencies", 0, false);
  assert.equal(local.state.ttl, 1000);
  assert.equal(tasks.get(local.state.taskId), null);
  assert.deepEqual(tasks.list(), []);
  assert.equal(tasks.list(false).length, 1);
  for (let i = 0; i < 12; i++) {
    const t = tasks.create("system_health", 9999999, true);
    assert.equal(t.state.ttl, 1800000);
    tasks.finish(t, "completed", i);
  }
  assert.throws(() => tasks.create("test", 1000, true), /full/);
  const id = tasks.list()[0].taskId;
  tasks.get(id).expires = 0;
  assert.equal(tasks.get(id), null);
  assert.equal(tasks.list().length, 11);
  assert.equal(tasks.create("test", undefined, true).state.ttl, 300000);
});
