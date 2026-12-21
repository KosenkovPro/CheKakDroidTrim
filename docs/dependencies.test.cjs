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
  assert.equal(report.view(v, { node: "19999" }).path.length, 20000);
});

test("explorer preserves both directions, parallel evidence and source filtering", () => {
  const data = report("a", "dependency_tree", states, catalogs, live);
  const b = report.view(data, { node: "b" });
  assert.deepEqual(b.path, ["a", "b"]);
  assert.deepEqual(b.cycle, ["b", "c"]);
  assert.deepEqual(
    b.items.map((n) => [n.id, n.edges.length]),
    [
      ["a", 2],
      ["c", 2],
    ],
  );
  assert.deepEqual(
    report.view(data, { node: "c", query: " B " }).items.map((n) => n.id),
    ["b"],
  );
  assert.throws(() => report.view(data, { node: "e" }));
  const declared = report("a", "dependency_tree", states, catalogs, live, true);
  assert.deepEqual(
    declared.nodes.map((n) => n.id),
    ["a", "b"],
  );
  assert.deepEqual(declared.cycles, []);
  assert.equal(declared.related.length, 4);
  const reverse = report("a", "dependency_paths", states, catalogs, live);
  const d = report.view(reverse, { node: "d" });
  assert.deepEqual(d.path, ["d", "a"]);
  assert.deepEqual(d.cycle, ["d"]);
  assert.equal(d.items.find((n) => n.id === "d").edges.length, 1);
});
test("graph pages and nonadjacent search retain real edges only", () => {
  const ids = Array.from({ length: 18 }, (_, i) => "pkg" + i);
  const states = Object.fromEntries(ids.map((id) => [id, "Enabled"]));
  const items = ids.slice(1).map((to) => ({
    from: to === "pkg17" ? "pkg1" : "pkg0",
    to,
    kind: "overlay",
  }));
  const data = report("pkg0", "dependency_tree", states, [], { items });
  const a = report.view(data),
    b = report.view(data, { page: 1 });
  assert.equal(a.pages, 2);
  assert.equal(new Set([...a.items, ...b.items].map((n) => n.id)).size, 16);
  const result = report.view(data, { query: "PKG17" });
  assert.deepEqual(result.items[0].edges, []);
  assert.deepEqual(report.view(data, { node: "pkg17" }).path, [
    "pkg0",
    "pkg1",
    "pkg17",
  ]);
  assert.equal(report.view(data, { query: "none" }).total, 0);
  for (const page of [-1, 0.5, 2, "0"])
    assert.throws(() => report.view(data, { page }));
});
