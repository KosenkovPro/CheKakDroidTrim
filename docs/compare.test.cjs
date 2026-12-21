const assert = require("node:assert/strict");
const test = require("node:test");
const { summarizePackage, packageComparison } = require("../ui/compare.js");
const meta = {
  package: "org.a",
  state: "Enabled",
  role: null,
  rating: "Advanced",
  confidence: "catalog",
  category: "OEM",
};
const part = (split = "") => ({
  split,
  attrs: { package: "org.a", "android:versionCode": "555" },
  file: { bytes: 20, sha256: "abc" },
  components: [
    {
      kind: "receiver",
      attrs: { "android:exported": split ? "true" : "false" },
      filters: [
        { children: [{ tag: "action", attrs: { "android:name": "BOOT" } }] },
      ],
    },
  ],
  declarations: [
    {
      tag: "uses-sdk",
      attrs: {
        "android:minSdkVersion": "24",
        "android:targetSdkVersion": "35",
      },
    },
    { tag: "uses-permission", attrs: { "android:name": "CAMERA" } },
    {
      tag: "uses-permission",
      attrs: { "android:name": "CAMERA", "android:maxSdkVersion": "22" },
    },
    { tag: "uses-feature", attrs: { "android:glEsVersion": "0x2" } },
    {
      tag: "uses-library",
      attrs: { "android:name": "foo", "android:required": "false" },
    },
    {
      tag: "queries",
      attrs: {},
      children: [{ tag: "action", attrs: { "android:name": "QUERY" } }],
    },
  ],
});
const raw = {
  mode: "apk_components",
  package: "org.a",
  profile: 10,
  parts: [part(), part("xx")],
};
const read = (data = raw) => summarizePackage(data, "org.a", 10);
test("split totals, explicit exports, permission limits and filter actions", () => {
  const { values, sets, files } = read();
  assert.equal(values.bytes, 40);
  assert.equal(values.receivers, 2);
  assert.equal(values.explicitlyExported, 1);
  assert.equal(values.minSdk, "24");
  assert.equal(values.targetSdk, "35");
  assert.deepEqual(
    files.map((f) => f.split),
    ["", "xx"],
  );
  assert.deepEqual([...sets.actions], ["BOOT"]);
  assert.equal(sets.permissions.size, 2);
  assert.equal(sets.libraries.size, 1);
  assert.equal(sets.features.size, 1);
});
test("missing APK data remains unknown, even when hiding equal rows", () => {
  const one = read();
  const two = read();
  two.sets.permissions.clear();
  const entries = [
    { meta, apk: one },
    { meta: { ...meta, package: "org.b" }, apk: two },
    { meta: { ...meta, package: "org.c" }, error: "unavailable" },
  ];
  const data = packageComparison("emulator", 10, entries, true);
  assert.equal(data.partial, true);
  assert.equal(
    data.rows.some((r) => r.key === "state"),
    false,
  );
  const permission = data.rows.find((r) => r.group === "permissions");
  assert.equal(permission.comparison, "different");
  assert.deepEqual(permission.values, [true, false, null]);
  const bytes = data.rows.find((r) => r.key === "bytes");
  assert.equal(bytes.comparison, "unknown");
  assert.deepEqual(bytes.values, [40, 40, null]);
  assert.equal(data.packages[2].files, null);
});
test("reject substituted target, wrong profile and malformed split metadata", () => {
  for (const bad of [
    { package: "org.b" },
    { profile: 0 },
    { parts: [part("split")] },
    { parts: [] },
    { parts: [part(), { ...part("split"), attrs: { package: "org.b" } }] },
    { parts: [{ ...part(), file: { bytes: -1 } }] },
  ])
    assert.throws(() => read({ ...raw, ...bad }));
});
