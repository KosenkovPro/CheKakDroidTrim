const assert = require("node:assert/strict");
const test = require("node:test");
const report = require("../ui/dependencies.js");
const states = {
  a: "Enabled",
  b: "Disabled",
  c: "Enabled",
  d: "Uninstalled",
  e: "Enabled",
};
const catalogs = [
  {
    format: "fixture",
    data: {
      a: { dependencies: ["b", "hidden", "c"], neededBy: ["d"] },
      b: { dependencies: ["c"] },
      c: { dependencies: ["b"] },
      d: { dependencies: ["d"] },
    },
  },
];
const live = {
  scanned: 4,
  libraryIssue: "partial",
  sharedUsers: { "uid/1": ["a", "e", "hidden"] },
  items: [
    { from: "a", to: "b", kind: "library", evidence: "shared" },
    ...["visibility", "requestedPermission", "optionalLibrary"].map((kind) => ({
      from: "a",
      to: "e",
      kind,
    })),
  ],
};
test("outgoing shortest path, provenance, scope and weak evidence", () => {
  const v = report("a", "dependency_tree", states, catalogs, live);
  assert.deepEqual(
    v.nodes.map((x) => [x.id, x.distance, x.parent]),
    [
      ["a", 0, null],
      ["b", 1, "a"],
      ["c", 1, "a"],
    ],
  );
  assert.equal(v.nodes[1].state, "Disabled");
  assert.deepEqual(v.cycles, [["b", "c"]]);
  assert.equal(
    v.dependencies.filter((x) => x.from === "a" && x.to === "b").length,
    2,
  );
  assert.equal(v.related.length, 4);
  assert(v.related.every((x) => x.to === "e"));
  assert.equal(v.libraryIssue, "partial");
  assert.throws(() =>
    report("constructor", "dependency_tree", states, catalogs, live),
  );
});
test("incoming paths, self cycle, no crossing to providers", () => {
  const v = report("a", "dependency_paths", states, catalogs, live);
  assert.deepEqual(
    v.nodes.map((x) => x.id),
    ["a", "d"],
  );
  assert.deepEqual(v.cycles, [["d"]]);
  const b = report("b", "dependency_paths", states, catalogs, live);
  assert.equal(b.nodes.find((x) => x.id === "d").distance, 2);
});
test("long chain and deep cycle are stack safe", () => {
  const rows = {},
    items = [];
  for (let i = 0; i < 20000; i++) {
    rows[i] = "Enabled";
    items.push({
      from: String(i),
      to: String((i + 1) % 20000),
      kind: "library",
    });
  }
  const v = report("0", "dependency_tree", rows, [], { items });
  assert.equal(v.nodes.at(-1).distance, 19999);
  assert.equal(v.cycles[0].length, 20000);
});
