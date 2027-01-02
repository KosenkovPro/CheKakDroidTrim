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

test("every registered center tool dispatches once through the MCP window", async () => {
  const vm = require("node:vm");
  const { readFileSync } = require("node:fs");
  const calls = [];
  const env = vm.createContext({
    busy: false,
    serial: "emulator-5584",
    user: { id: 0 },
    $: () => ({ open: false }),
    task: (fn) => fn(),
  });
  for (const name of ["center", "mcp"])
    vm.runInContext(readFileSync(require.resolve("../ui/" + name + ".js"), "utf8"), env);
  const registry = require("../mcp-tools.json").map((tool) => tool.name);
  const center = vm.runInContext("[...toolsExtra]", env);
  const direct = [
    "status", "demo", "sync", "profile", "packages", "details", "select", "preview",
    "apply", "reboot", "cancel", "settings", "navigate", "files", "snapshot",
    "history", "update",
  ];
  assert.deepEqual([...center, ...direct].sort(), registry.sort());
  env.extra = (name, args) => calls.push({ name, args });
  const offline = ["recovery_kit", "archive_transfer", "inspect_archive"];
  for (const name of center) {
    calls.length = 0;
    const args = { serial: env.serial, user: 0 };
    if (!offline.includes(name)) {
      await assert.rejects(env.mcpTool(name, { ...args, user: 11 }), /Profile mismatch/);
      await assert.rejects(env.mcpTool(name, { ...args, serial: "other" }), /Device mismatch/);
    }
    env.busy = true;
    await assert.rejects(env.mcpTool(name, args), /busy/);
    env.busy = false;
    assert.equal(calls.length, 0);
    await env.mcpTool(name, args);
    assert.deepEqual(calls, [{ name, args }]);
  }
});

test("direct MCP handlers route every declared choice and respect local refusals", async () => {
  const vm = require("node:vm");
  const registry = new Map(
    require("../mcp-tools.json").map((tool) => [tool.name, tool]),
  );
  const choices = (name, key) =>
    registry.get(name).inputSchema.properties[key].enum;
  const calls = [];
  const record =
    (name) =>
    (...args) => {
      calls.push([name, ...args]);
    };
  const serial = "emulator-5584",
    pkg = "org.demo.one";
  const user = {
    id: 0,
    issues: [],
    rows: { [pkg]: "Enabled", "org.demo.unsafe": "Enabled" },
  };
  const rows = [{ p: pkg }, { p: "org.demo.unsafe", unsafe: true }];
  const options = {};
  const env = vm.createContext({
    devices: [],
    serial,
    user,
    d: { sdk: 36, users: [user] },
    adb: "",
    stale: false,
    busy: false,
    phase: "",
    tab: 0,
    pref: {},
    selected: new Set(),
    focus: "",
    query: "",
    state: "",
    category: "",
    risk: "",
    latest: null,
    releasePlan: null,
    cats: [],
    offset: 0,
    cursor: 0,
    rows,
    filtered: rows,
    localStorage: {},
    installing: false,
    releaseRequest: 0,
    toolsExtra: new Set(),
    access: () => "read",
    opts: () => options,
    languages: Object.fromEntries(["ru", "en", "zh-Hans", "zh-Hant", "es", "de", "fr", "pt", "it", "ja", "ko", "tr", "pl"].map(code=>[code,code])),
    layouts: ["simple","advanced","expert"],
    layout: () => env.pref.interfaceMode || "simple",
    quickPages: ["all_apps","recommendations","disabled","removed"],
    quickCounts: () => [2,0,0,0],
    quickFilter: record("filter"),
    appearance(id,value) {
      if (id === "interfaceMode") env.pref.interfaceMode = value;
      else {
        env.pref.autoLanguage = value === "auto";
        env.pref.locale = value;
        env.pref.en = value === "en";
      }
    },
    $: () => ({ open: false }),
    assess: () => ({}),
    bulkEligible: (row) => !row.unsafe,
    task: (fn) => fn(),
    confirmPlan: async () => false,
    T: (_, en) => en,
    render() {},
    save() {},
    moveCursor() {},
    action: record("action"),
    sync: record("sync"),
    extra: record("extra"),
    run: record("run"),
    restore: record("restore"),
    perform: record("perform"),
    update: record("update"),
    installRelease: record("install"),
    goal: (u, p, to) => ({ user: u.id, p, to }),
    file: (...args) => {
      calls.push(["file", ...args]);
      return [];
    },
  });
  vm.runInContext(
    require("node:fs").readFileSync(require.resolve("../ui/mcp.js"), "utf8"),
    env,
  );
  const seen = new Set();
  const call = (name, args = {}) => {
    seen.add(name);
    calls.length = 0;
    return env.mcpTool(name, args);
  };
  assert.equal((await call("status")).serial, serial);
  await call("sync", { serial, wait: true });
  assert.deepEqual(calls, [["sync", true]]);
  await call("profile", { user: 0, retry: true });
  assert.deepEqual(calls, [["action", "retry"]]);
  assert.equal((await call("packages", { limit: 1 })).items.length, 1);
  assert.equal((await call("details", { package: pkg })).details.p, pkg);
  for (const mode of choices("select", "mode")) {
    env.selected = new Set(
      ["remove", "clearFiltered", "clear"].includes(mode) ? [pkg] : [],
    );
    const result = await call("select", { mode, packages: [pkg] });
    assert.deepEqual(
      [...result.selected],
      ["add", "replace", "allFiltered"].includes(mode) ? [pkg] : [],
    );
  }
  for (const name of ["preview", "apply"]) {
    for (const to of choices(name, "to")) {
      user.rows[pkg] = to === "Enabled" ? "Disabled" : "Enabled";
      await call(name, { to, packages: [pkg] });
      assert.equal(calls.length, 1);
      const [method, goals, , preview] = calls[0];
      assert.equal(method, "perform");
      assert.equal(goals[0].to, to);
      assert.equal(preview, name === "preview");
    }
    env.stale = true;
    await assert.rejects(
      call(name, { to: "Disabled", packages: [pkg] }),
      /stale/,
    );
    assert.equal(calls.length, 0);
    env.stale = false;
  }
  await call("reboot");
  assert.deepEqual(calls, [["action", "reboot"]]);
  assert.equal((await call("cancel")).stopRequested, false);
  for (const key of choices("settings", "key")) {
    const result = call("settings", { key, value: true, serial, user: 0 });
    if (key === "expert") {
      await result;
      assert.equal(calls[0][1], "policy");
      assert.equal(calls[0][2].mode, "expert");
    } else if (key.startsWith("language.")) {
      assert.equal((await result).settings.language,key.slice(9));
    } else if (["en", "light", "autoLanguage"].includes(key)) {
      assert.equal((await result).settings[key], true);
    } else {
      await assert.rejects(result, /cancelled/);
      assert.equal(options[key], undefined);
      assert.equal(env.pref[key], undefined);
    }
  }
  for (const mode of ["read", "safe", "advanced"]) {
    env.access = () => mode;
    assert.equal((await call("settings", { key: "expert", value: false })).mode, mode);
    assert.deepEqual(calls, []);
  }
  env.access = () => "expert";
  await call("settings", { key: "expert", value: false, serial });
  assert.equal(calls[0][2].mode, "safe");
  env.access = () => "read";
  await assert.rejects(call("settings", { key: "expert", value: true }), /serial required/);
  env.stale = true;
  await assert.rejects(call("settings", { key: "wipe", value: true, serial }), /Sync first/);
  env.stale = false;
  const tabs = ["apps", "snapshots", "history", "settings", "about", "center"];
  for (const page of choices("navigate", "page")) {
    const result = await call("navigate", { page });
    if (page.startsWith("apps_")) {
      assert.equal(result.settings.interfaceMode, page.slice(5));
      continue;
    }
    if (env.quickPages.includes(page)) {
      assert.deepEqual(calls, [["filter",page]]);
      continue;
    }
    assert.deepEqual(calls, [
      ["action", tabs.includes(page) ? "tab" + tabs.indexOf(page) : page],
    ]);
  }
  await assert.rejects(call("files", { action: "path" }), /cancelled/);
  assert.equal(calls.length, 0);
  env.confirmPlan = async () => true;
  for (const action of choices("files", "action")) {
    await call("files", { action });
    assert.deepEqual(calls, [["action", action]]);
  }
  for (const action of choices("snapshot", "action")) {
    await call("snapshot", { action, id: "123" });
    assert.deepEqual(calls, [
      action === "list"
        ? ["file", "snapshots", serial]
        : action === "save"
          ? ["run", "Backup"]
          : ["restore", action === "compare", "123", undefined],
    ]);
  }
  for (const action of ["compare", "restore"]) {
    await call("snapshot", { action, id: "123", expectedDigest: "approved" });
    assert.deepEqual(calls, [["restore", action === "compare", "123", "approved"]]);
  }
  await call("history");
  assert.deepEqual(calls, [["file", "history"]]);
  for (const target of choices("update", "target")) {
    for (const channel of choices("update", "channel")) {
      if (["UAD", "NG"].includes(target)) {
        await assert.rejects(
          call("update", { target, channel }),
          /Invalid catalog/,
        );
        assert.equal(calls.length, 0);
        await call("update", { target });
        assert.deepEqual(calls, [["action", target]]);
      } else {
        await call("update", { target, channel });
        assert.deepEqual(calls, [
          target === "check"
            ? ["update", true, channel]
            : ["install", channel, undefined],
        ]);
      }
    }
  }
  assert.equal(seen.size, 16);
});

test("delivery preserves queued cancellation and rejects stale task events before dispatch",
  { timeout: 3000 }, async () => {
    const vm = require("node:vm");
    const replies = [], calls = [], receipts = [];
    let deliver, admit, sync;
    const first = new Promise(resolve => { sync = resolve; });
    const admission = new Promise(resolve => { admit = resolve; });
    const env = vm.createContext({
      activity: [],
      window: { __TAURI__: { event: { listen(name, listener) {
        assert.equal(name, "mcp-request");
        deliver = payload => listener({payload});
      } } } },
      async invoke(name, args) {
        if (name === "mcp_accept_delivery") {
          receipts.push(args.token);
          if (args.token === "1") return admission;
          return args.token !== "expired";
        }
        if (name === "mcp_result_ready") return String(args.id);
        if (name === "mcp_reply") replies.push([args.id, args.failed, args.output]);
        return false;
      },
      receiveTask: p => calls.push(p.taskMethod || p.name),
    });
    vm.runInContext(
      require("node:fs").readFileSync(require.resolve("../ui/mcp.js"), "utf8"), env);
    env.mcpTool = name => calls.push(name);
    await env.connectMcp(first);
    const queued = deliver({id: 42, name: "settings", deliveryToken: "1"});
    const cancel = deliver({cancel: 42});
    const expired = deliver({id: 43, taskMethod: "tasks/cancel", deliveryToken: "expired"});
    const query = deliver({id: 44, taskMethod: "tasks/list", deliveryToken: "2"});
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(receipts, ["1"]);
    assert.deepEqual(calls, []);
    admit(true);
    await Promise.all([cancel, expired, query]);
    assert.deepEqual(receipts, ["1", "expired", "2"]);
    assert.deepEqual(calls, ["tasks/list"]);
    assert.deepEqual(replies, []);
    sync();
    await queued;
    assert.deepEqual(replies, [[42, true, "cancelled"]]);
    assert.deepEqual(calls, ["tasks/list"]);
  });

test("tasks/result keeps a single receipt alive until the task resolves", async () => {
  const vm = require("node:vm");
  const calls = [];
  let tick;
  const env = vm.createContext({
    crypto:require("node:crypto"),
    setInterval(fn,ms){assert.equal(ms,10000);tick=fn;return 7;},
    clearInterval(id){assert.equal(id,7);tick=null;},
    async invoke(name,args){calls.push([name,args]);},
  });
  vm.runInContext(require("node:fs").readFileSync(require.resolve("../ui/tasks.js"),"utf8"),env);
  const t = vm.runInContext('sessionTasks.create("privacy_watch",1800000,true)',env);
  const pending = env.receiveTask({id:42,taskMethod:"tasks/result",taskId:t.state.taskId,deliveryToken:"17"});
  tick();
  assert.equal(calls[0][0],"mcp_waiting");
  assert.equal(calls[0][1].token,"17");
  assert.equal(calls[0][1].id,42);
  env.t=t;
  vm.runInContext('sessionTasks.finish(t,"completed",{})',env);
  await pending;
  assert.equal(t.waiters,0);
  assert.equal(tick,null);
  assert.equal(calls.length,2);
  assert.equal(calls[1][0],"mcp_task_reply");
  assert.equal(calls[1][1].waitToken,"17");
});
