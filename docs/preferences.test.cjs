const { test } = require("node:test");
const assert = require("node:assert/strict");
const vm = require("node:vm");
const fs = require("node:fs");
const ctx = vm.createContext({});
vm.runInContext(
  fs.readFileSync(require.resolve("../ui/preferences.js"), "utf8"),
  ctx,
);
function fixture(raw) {
  const values = new Map();
  if (raw !== undefined) values.set("settings", raw);
  const storage = {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
  };
  return { values, storage, load: () => ctx.openPreferences(() => storage) };
}
const copy = (v) => JSON.parse(JSON.stringify(v));
test("compatible settings survive upgrade, subsequent save and downgrade", () => {
  const keys = require("../mcp-tools.json").find((t) => t.name === "settings")
    .inputSchema.properties.key.enum;
  const view = {
    sort: "s",
    secondary: "cat",
    compact: true,
    star: ["org.test"],
    favorites: true,
    hideCategory: false,
    hideRisk: true,
    width: 117,
    nameWidth: 0,
    groupWidth: 50,
    riskWidth: 99,
    checkWidth: 26,
  };
  for (const flag of [false, true]) {
    const prefs = { future: { format: 3 }, endpoints: ["127.0.0.1:1234"] };
    const options = { view, profile: 10, build: "old", unknown: [1, 2] };
    for (const key of keys)
      (["en", "manual", "light"].includes(key) ? prefs : options)[key] = flag;
    prefs["device:one"] = options;
    prefs["device:two"] = { disable: !flag, profile: null };
    const f = fixture(JSON.stringify(prefs)),
      session = f.load();
    assert.equal(session.state, null);
    assert.deepEqual(copy(session.pref), prefs);
    session.save();
    assert.deepEqual(copy(f.load().pref), prefs);
    assert(!f.values.has("settings.recovery"));
  }
});
test("truncated or non-object settings never block startup", () => {
  for (const raw of [
    "",
    "false",
    "null",
    "[]",
    "123",
    '"name"',
    '{"device:one":',
  ]) {
    const f = fixture(raw),
      session = f.load();
    assert.equal(session.state, "recovered");
    assert.equal(f.values.get("settings.recovery"), raw);
    assert.deepEqual(copy(session.pref), { manual: true });
    assert.equal(f.load().state, null);
  }
  assert.equal(fixture().load().state, null);
});
test("repair malformed fields without broadening access or losing valid fields", () => {
  const raw = JSON.stringify({
    en: true,
    light: false,
    manual: "false",
    endpoints: [false],
    "device:a": [],
    "device:b": {
      all: "false",
      force: 1,
      auto: {},
      expert: [],
      wipe: "0",
      archive: "no",
      legacyClear: 1,
      profile: -1,
      build: 3,
      view: { star: {}, width: "0", compact: true, sort: "__proto__" },
    },
    "device:c": { disable: false, profile: 0 },
  });
  const f = fixture(raw),
    session = f.load();
  assert.equal(f.values.get("settings.recovery"), raw);
  assert.deepEqual(copy(session.pref), {
    en: true,
    light: false,
    manual: true,
    "device:a": { disable: true },
    "device:b": { disable: true, archive: true, view: { compact: true } },
    "device:c": { disable: false, profile: 0 },
  });
});
test("no destructive fallback if storage is unavailable, full, or already holds another recovery", () => {
  const disabled = ctx.openPreferences(() => {
    throw Error("denied");
  });
  disabled.save();
  assert.equal(disabled.state, "memory");
  for (const failure of [
    "settings",
    "settings.recovery",
    "conflict",
    "changed",
  ]) {
    const f = fixture("{");
    const write = f.storage.setItem;
    if (failure === "conflict") write("settings.recovery", "earlier");
    if (failure === "changed") {
      let calls = 0;
      f.storage.getItem = () => (++calls === 1 ? "{" : "newer");
    }
    f.storage.setItem = (key, value) => {
      if (key === failure) throw Error("quota");
      write(key, value);
    };
    const session = f.load();
    assert.equal(session.state, "memory");
    session.save();
    assert.equal(f.values.get("settings"), "{");
    if (failure === "conflict")
      assert.equal(f.values.get("settings.recovery"), "earlier");
  }
});
