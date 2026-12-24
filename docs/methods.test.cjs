const test = require("node:test");
const assert = require("node:assert/strict");
const vm = require("node:vm");
const fs = require("node:fs");
const code = ["../ui/tasks.js", "../ui/center.js"]
  .map((file) => fs.readFileSync(require.resolve(file), "utf8"))
  .join("\n");
const id = "La/b$Inner;->run(I)V";
async function route(action, previous) {
  const ctx = vm.createContext({
    T: (_, en) => en,
    d: {},
    rows: [{ p: "demo" }],
    selected: [],
    user: { id: 10 },
    serial: "emulator-test",
    stale: false,
    focus: "other",
    tab: 5,
    task: (fn) => fn(),
    crypto: require("node:crypto"),
    stop: false,
    $: (q) => (q === "#sessionDialog" ? { open: false } : null),
    run(kind, args) {
      if (kind === "SourceLibrary" || kind === "Sources") {
        const params = args.request || args.browse;
        assert.equal(params.package, "demo");
        assert.equal(params.user, 10);
        return params;
      }
      assert.equal(kind, "Probe");
      assert.equal(args.package, "demo");
      assert.equal(args.user, 10);
      const prefix = action.startsWith("apk_")
        ? "apk_view:"
        : "decompile:methods:";
      assert(args.op.startsWith(prefix));
      return JSON.parse(args.op.slice(prefix.length));
    },
    previous: JSON.stringify({ package: "demo", run: "pin", ...previous }),
  });
  vm.runInContext(code + "\nreport=previous;", ctx);
  await ctx.centerAction("x:" + action);
  return JSON.parse(vm.runInContext("report", ctx));
}
test("method variant keeps exact DEX and package despite changed focus", async () => {
  for (const variant of ["auto", "restructure", "simple", "fallback"]) {
    assert.deepEqual(
      await route("dex_compare:variant:" + variant, { dex: 7, descriptor: id }),
      {
        mode: "dex_compare",
        variant,
        descriptor: id,
        dex: 7,
        query: "",
        run: "pin",
      },
    );
  }
});
test("target spans all DEX files, caller retains its own DEX", async () => {
  const caller = "Lc;->go()V";
  const prev = { dex: 5, rows: [{ caller, dex: 1, target: id }] };
  assert.deepEqual(await route("dex_methods:target:0", prev), {
    mode: "dex_methods",
    run: "pin",
    descriptor: id,
    query: "",
  });
  assert.deepEqual(await route("dex_compare:method:0", prev), {
    mode: "dex_compare",
    run: "pin",
    descriptor: caller,
    dex: 1,
    query: "",
  });
});
test("exact definition filter survives pagination", async () => {
  const result = await route("dex_methods:next", {
    next: 80,
    descriptor: id,
    query: "run",
  });
  assert.deepEqual(result, {
    mode: "dex_methods",
    run: "pin",
    descriptor: id,
    query: "run",
    offset: 80,
  });
});

test("APK resource pagination keeps the package, type, query and fingerprint", async () => {
  assert.deepEqual(
    await route("apk_resources:next", {
      next: 160,
      kind: "string",
      query: "apple",
    }),
    {
      mode: "apk_resources",
      kind: "string",
      query: "apple",
      offset: 160,
      run: "pin",
    },
  );
});

test("a stub hint queries all overloads against the DEX fingerprint, never the source folder", async () => {
  const query = "Inner;->run(";
  const previous = {
    mode: "dex_quality_report", profile: 10, methodRun: "dex-pin",
    unresolved: [{}, { methodHints: [{query:"other"}, {query}] }],
  };
  const action = "dex_methods:stub:1:1";
  assert.deepEqual(await route(action, previous), {
    mode: "dex_methods", query, run: "dex-pin",
  });
  for (const change of [{profile:0}, {methodRun:""}, {unresolved:[]}, {mode:"other"}]) {
    await assert.rejects(route(action, {...previous,...change}), /Refresh the quality report/);
  }
});

test("source search jumps to UTF-8 byte position in the matching variant", async () => {
  const hit = { index: 12, variant: "simple", offset: 91 };
  const args = await route("dex_sources:hit:0", { hits: [hit] });
  assert.equal(args.offset, 91);
  assert.equal(args.variant, "simple");
  assert.equal(args.index, 12);
  assert.equal(args.run, "pin");
});
test("source exports retain index zero and ignore viewing offset", async () => {
  for (const [action, variant] of [
    ["file", "inference"],
    ["fileAll", "all"],
  ]) {
    const args = await route("dex_export:" + action, {
      index: 0,
      variant: "inference",
      offset: 32768,
    });
    assert.equal(args.index, 0);
    assert.equal(args.variant, variant);
    assert.equal(args.offset, undefined);
    assert.equal(args.run, "pin");
  }
});
test("quality report pagination remains pinned and selects best on open", async () => {
  const args = await route("dex_quality_report:next", { next: 50 });
  assert.equal(args.offset, 50);
  assert.equal(args.run, "pin");
  const open = await route("dex_sources:unresolved:0", {
    unresolved: [{ index: 3 }],
  });
  assert.equal(open.index, 3);
  assert.equal(open.variant, "best");
});

test("engine comparison keeps the exact method across JADX passes", async () => {
  const prev = { dex: 3, descriptor: id, variant: "simple" };
  const args = await route("dex_compare:engines", prev);
  assert.deepEqual(args, {
    mode: "dex_compare",
    run: "pin",
    engines: true,
    variant: "simple",
    dex: 3,
    descriptor: id,
    query: "",
  });
  assert.equal((await route("dex_compare:variant:auto", args)).engines, true);
});

test("Vineflower retry discloses pseudo instructions and escapes APK text", () => {
  for (const en of [true, false]) {
    const ctx = vm.createContext({
      T: (ru, english) => en ? english : ru,
      esc: (s) => s.replaceAll("<", "&lt;"),
    });
    vm.runInContext(fs.readFileSync(require.resolve("../ui/analysis.js"), "utf8"), ctx);
    assert.equal(ctx.handlerReport({}), "");
    assert.equal(ctx.originalCatchPanel({}), "");
    const report = ctx.handlerReport({ dexHandlers: 1, jvmHandlers: 2, preserveHandlers: true });
    assert.match(report, /DEX 1 · JVM 2/);
    assert.match(report, en ? /preserve/ : /сохранением/);
    const original = ctx.originalCatchPanel({ catchOrderRestored: true, originalSource: "<script>" });
    assert.match(original, /&lt;script>/);
    assert.match(original, en ? /original CFR/ : /вывод CFR/);
    const panel = ctx.vineflowerRetryPanel;
    assert.equal(panel(undefined), "");
    const html = panel({
      status: "pseudocode",
      source: "<script>",
      explicitCatchAll: 5,
      uninitializedAllocations: [{ type: "<img>", local: 1 }],
    });
    assert.match(html, en ? /Pseudocode/ : /Псевдокод/);
    assert.match(html, /NEW &lt;img> · ASTORE 1/);
    assert.match(html, /&lt;script>/);
    assert.doesNotMatch(html, /<(img|script)>/);
    assert.doesNotMatch(panel({ status: "failed", failure: "error" }), / open/);
  }
});
