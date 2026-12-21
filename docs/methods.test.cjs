const test = require("node:test");
const assert = require("node:assert/strict");
const vm = require("node:vm");
const fs = require("node:fs");
const code = fs.readFileSync(require.resolve("../ui/center.js"), "utf8");
const id = "La/b$Inner;->run(I)V";
async function route(action, previous) {
  const ctx = vm.createContext({
    d: {},
    rows: [{ p: "demo" }],
    selected: [],
    user: { id: 10 },
    serial: "emulator-test",
    stale: false,
    focus: "other",
    tab: 5,
    task: (fn) => fn(),
    $: () => null,
    run(kind, args) {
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
