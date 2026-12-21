"use strict";
// Edges point from a consumer to its provider. Only traverse evidence of
// dependencies. Package visibility alone can connect most of a device.
function dependencyReport(
  root,
  mode,
  states,
  catalogs,
  live,
  declaredOnly = false,
) {
  if (!Object.hasOwn(states, root)) throw Error("Unknown package");
  const out = new Map(),
    incoming = new Map(),
    evidence = [],
    related = [];
  function connect(map, a, b) {
    if (!map.has(a)) map.set(a, new Set());
    map.get(a).add(b);
  }
  function add(from, to, kind, source, detail, confidence) {
    if (!Object.hasOwn(states, from) || !Object.hasOwn(states, to)) return;
    const edge = { from, to, kind, source, detail, confidence };
    if (!["library", "overlay", "catalog"].includes(kind)) {
      if (from === root || to === root) related.push(edge);
      return;
    }
    connect(out, from, to);
    connect(incoming, to, from);
    evidence.push(edge);
  }
  for (const [uid, members] of Object.entries(live.sharedUsers || {}))
    if (members.includes(root))
      for (const id of members)
        if (id !== root)
          add(root, id, "sharedUid", "PackageManager", uid, "association");
  for (const x of live.items)
    add(
      x.from,
      x.to,
      x.kind,
      x.split ? "AndroidManifest.xml · " + x.split : "PackageManager",
      x.evidence,
      ["library", "overlay"].includes(x.kind) ? "declared" : "association",
    );
  for (const { data, format } of declaredOnly ? [] : catalogs)
    for (const [id, entry] of Object.entries(data)) {
      for (const target of entry.dependencies || [])
        add(id, target, "catalog", format, "dependencies", "unverified");
      for (const client of entry.neededBy || [])
        add(client, id, "catalog", format, "neededBy", "unverified");
    }

  // BFS parents encode one shortest path per vertex in linear space.
  const reverse = mode === "dependency_paths";
  const forward = reverse ? incoming : out,
    backward = reverse ? out : incoming;
  const nodes = [{ id: root, state: states[root], distance: 0, parent: null }];
  const seen = new Set([root]);
  for (const { id, distance } of nodes)
    for (const next of [...(forward.get(id) || [])].sort()) {
      if (seen.has(next)) continue;
      seen.add(next);
      nodes.push({
        id: next,
        state: states[next],
        distance: distance + 1,
        parent: id,
      });
    }

  // Iterative Kosaraju avoids exhausting the WebView stack on deep chains.
  const done = new Set(),
    order = [],
    cycles = [];
  const stack = [[root, false]];
  while (stack.length) {
    const [id, exit] = stack.pop();
    if (exit) order.push(id);
    else if (!done.has(id)) {
      done.add(id);
      stack.push([id, true]);
      for (const next of forward.get(id) || []) stack.push([next, false]);
    }
  }
  for (const start of order.reverse()) {
    if (!done.delete(start)) continue;
    const component = [start];
    for (const id of component)
      for (const next of backward.get(id) || [])
        if (done.delete(next)) component.push(next);
    if (component.length > 1 || out.get(start)?.has(start))
      cycles.push(component.sort());
  }
  return {
    mode,
    declaredOnly,
    root,
    nodes,
    cycles,
    related,
    dependencies: evidence.filter((x) => seen.has(x.from) && seen.has(x.to)),
    externalLibraries: (live.externalLibraries || []).filter((x) =>
      seen.has(x.from),
    ),
    scanned: live.scanned,
    profilePackages: Object.keys(states).length,
    libraryIssue: live.libraryIssue ?? null,
    scope: declaredOnly
      ? "Profile inventory, PackageManager libraries and overlay targets only. Missing links do not establish safety."
      : "Profile inventory, PackageManager libraries, overlay targets and unverified catalog claims. Missing links do not establish safety.",
  };
}

// Use one page of distinct adjacent packages. Parallel evidence and each
// direction survive grouping, including self-loops and reciprocal links.
function dependencyView(data, { node = data.root, query = "", page = 0 } = {}) {
  const index = new Map(data.nodes.map((n) => [n.id, n]));
  if (!index.has(node)) throw Error("Node outside traversal");
  if (typeof query !== "string" || !Number.isSafeInteger(page) || page < 0)
    throw Error("Invalid graph page or search");
  const path = [];
  for (let n = index.get(node); n; n = index.get(n.parent)) path.push(n.id);
  if (data.mode === "dependency_tree") path.reverse();
  const neighbors = new Map();
  for (const edge of data.dependencies) {
    if (edge.from !== node && edge.to !== node) continue;
    const id = edge.from === node ? edge.to : edge.from;
    if (!neighbors.has(id)) neighbors.set(id, []);
    neighbors.get(id).push(edge);
  }
  query = query.trim().toLowerCase();
  const ids = query
    ? data.nodes
        .filter((n) => n.id.toLowerCase().includes(query))
        .map((n) => n.id)
    : [...neighbors.keys()].sort();
  const size = 8;
  const pages = Math.max(1, Math.ceil(ids.length / size));
  if (page >= pages) throw Error("Graph page out of range");
  return {
    node,
    query,
    page,
    pages,
    total: ids.length,
    path,
    cycle: data.cycles.find((c) => c.includes(node)) || [],
    items: ids.slice(page * size, (page + 1) * size).map((id) => ({
      ...index.get(id),
      edges: neighbors.get(id) || [],
    })),
  };
}
if (typeof module !== "undefined") {
  module.exports = dependencyReport;
  module.exports.view = dependencyView;
}
