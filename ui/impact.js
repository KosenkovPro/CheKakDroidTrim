"use strict";

// Static signals are evidence of possible impact, never proof of runtime failure.
const impactSignals = {
  boot: [
    "android.intent.action.BOOT_COMPLETED",
    "android.intent.action.LOCKED_BOOT_COMPLETED",
    "android.intent.category.HOME",
    "android.permission.RECEIVE_BOOT_COMPLETED",
  ],
  notifications: [
    "android.permission.POST_NOTIFICATIONS",
    "android.permission.BIND_NOTIFICATION_LISTENER_SERVICE",
    "android.service.notification.NotificationListenerService",
    "com.google.firebase.MESSAGING_EVENT",
    "com.google.android.c2dm.intent.RECEIVE",
  ],
  authentication: [
    "android.accounts.AccountAuthenticator",
    "android.permission.AUTHENTICATE_ACCOUNTS",
    "android.permission.MANAGE_ACCOUNTS",
    "android.service.credentials.CredentialProviderService",
    "android.permission.BIND_CREDENTIAL_PROVIDER_SERVICE",
  ],
  updates: [
    "android.intent.action.PACKAGE_REPLACED",
    "android.intent.action.MY_PACKAGE_REPLACED",
    "android.permission.INSTALL_PACKAGES",
    "android.permission.REQUEST_INSTALL_PACKAGES",
    "android.intent.action.INSTALL_PACKAGE",
  ],
  camera: [
    "android.permission.CAMERA",
    "android.media.action.IMAGE_CAPTURE",
    "android.media.action.VIDEO_CAPTURE",
    "android.media.action.STILL_IMAGE_CAMERA",
    "android.hardware.camera",
    "android.hardware.camera.any",
  ],
  recovery: [
    "android.permission.BACKUP",
    "android.permission.RECOVERY",
    "android.backup.TRANSPORT_HOST",
    "android.permission.MANAGE_ROLLBACKS",
    "android.permission.INSTALL_EXISTING_PACKAGES",
  ],
};
const systemSignals = new Map([
  ["android", Object.keys(impactSignals)],
  ["com.android.systemui", ["boot", "notifications"]],
  ["com.google.android.gms", ["notifications", "authentication"]],
  ["com.android.vending", ["updates"]],
  ["com.android.packageinstaller", ["updates", "recovery"]],
  ["com.google.android.packageinstaller", ["updates", "recovery"]],
  ["com.android.settings", ["recovery"]],
  ["com.android.shell", ["recovery"]],
]);

function manifestEvidence(live) {
  const links = [],
    declarations = new Map(),
    requested = [];
  const register = (kind, key, id) => {
    if (!key) return;
    const k = kind + "|" + key;
    if (!declarations.has(k)) declarations.set(k, new Set());
    declarations.get(k).add(id);
  };
  for (const [authority, id] of Object.entries(live.providers || {}))
    register("authority", authority, id);
  const signals = new Map();
  for (const t of live.targets) {
    const id = t.package;
    const evidence = [];
    signals.set(id, evidence);
    for (const feature of systemSignals.get(id) || [])
      evidence.push({ feature, source: "package", value: id });
    const role = Object.hasOwn(live.roles, id) ? live.roles[id] : "";
    for (const name of role.split(", ")) {
      const feature = new Map([
        ["home", "boot"],
        ["keyboard", "authentication"],
        ["notification listener", "notifications"],
        ["autofill", "authentication"],
      ]).get(name);
      if (feature) evidence.push({ feature, source: "role", value: name });
    }
    for (const part of t.parts || []) {
      const split = part.split || "base";
      function observe(value, kind, component) {
        if (!value) return;
        for (const [feature, keys] of Object.entries(impactSignals))
          if (keys.includes(value))
            evidence.push({
              feature,
              source: "manifest",
              split,
              kind,
              value,
              component,
            });
      }
      function direct(to, kind, value) {
        if (to !== id && Object.hasOwn(live.states, to))
          links.push({ from: id, to, kind, evidence: value, split });
      }
      function request(kind, key) {
        if (key) requested.push({ from: id, split, kind, key });
      }
      for (const c of part.components) {
        for (const authority of c.authorities)
          register("authority", authority, id);
        for (const attr of [
          "android:permission",
          "android:readPermission",
          "android:writePermission",
        ]) {
          observe(c.attrs[attr], attr, c.name);
          request("permission", c.attrs[attr]);
        }
        for (const filter of c.filters)
          for (const e of filter.children || []) {
            if (["action", "category"].includes(e.tag))
              observe(e.attrs["android:name"], e.tag, c.name);
            if (
              e.tag === "action" &&
              c.attrs["android:exported"] !== "false" &&
              c.attrs["android:enabled"] !== "false"
            )
              register("action", e.attrs["android:name"], id);
          }
      }
      for (const e of part.declarations) {
        const name = e.attrs["android:name"];
        if (
          [
            "uses-permission",
            "uses-permission-sdk-23",
            "uses-permission-sdk-m",
          ].includes(e.tag)
        ) {
          request("permission", name);
          observe(name, e.tag);
        }
        if (e.tag === "uses-feature") observe(name, e.tag);
        if (e.tag === "permission") register("permission", name, id);
        if (e.tag === "overlay")
          direct(
            e.attrs["android:targetPackage"],
            "overlay",
            "android:targetPackage",
          );
        if (e.tag === "queries")
          for (const q of e.children || []) {
            if (q.tag === "intent")
              for (const x of q.children || [])
                if (x.tag === "action")
                  request("action", x.attrs["android:name"]);
            if (q.tag === "package")
              direct(q.attrs["android:name"], "visibility", "queries/package");
            if (q.tag === "provider")
              for (const key of (q.attrs["android:authorities"] || "").split(
                ";",
              ))
                request("authority", key);
          }
      }
    }
  }
  for (const x of requested) {
    const owners = declarations.get(x.kind + "|" + x.key);
    for (const to of owners || [])
      if (to !== x.from)
        links.push({
          from: x.from,
          to,
          kind:
            x.kind === "authority"
              ? "providerQuery"
              : x.kind === "action"
                ? "intentQuery"
                : "requestedPermission",
          evidence: x.key,
          split: x.split,
          ambiguous: owners.size > 1,
        });
  }
  return { links, signals };
}

// Group changes before traversal. An already disabled intermediary cannot
// carry a new failure, and a package leaving the profile is not a consumer.
function impactCascade(states, goals, targets) {
  const sources = [...new Set(goals
    .filter(t => t.from === "Enabled" && ["Disabled", "Uninstalled"].includes(t.to))
    .map(t => t.package))].sort();
  const after = new Map(goals.map(t => [t.package, t.to]));
  const declared = new Map(), possible = new Map();
  function connect(index, from, to) {
    if (!index.has(to)) index.set(to, new Set());
    index.get(to).add(from);
  }
  for (const target of targets) {
    for (const {from, to, kind} of target.dependencies) {
      if (!Object.hasOwn(states, from) || !Object.hasOwn(states, to)) continue;
      if ((after.get(from) ?? states[from]) !== "Enabled") continue;
      if (kind === "library" || kind === "overlay") connect(declared, from, to);
      else if (kind !== "catalog") continue;
      connect(possible, from, to);
    }
  }
  function walk(index) {
    const queue = sources.map(id => ({id, distance: 0, root: id}));
    const seen = new Set(sources);
    const paths = new Map();
    for (const step of queue) {
      for (const id of [...(index.get(step.id) || [])].sort()) {
        if (seen.has(id)) continue;
        seen.add(id);
        const row = {id, root: step.root, parent: step.id, distance: step.distance + 1};
        paths.set(id, row);
        queue.push(row);
      }
    }
    return paths;
  }
  const reliable = walk(declared);
  const candidates = walk(possible);
  const counts = {direct: 0, indirect: 0, catalogOnly: 0};
  const consumers = [];
  for (const [id, hint] of candidates) {
    const path = reliable.get(id);
    const kind = !path ? "catalogOnly" : path.distance === 1 ? "direct" : "indirect";
    counts[kind]++;
    consumers.push({...(path || hint), kind,
      ...(path && (hint.parent !== path.parent || hint.root !== path.root || hint.distance !== path.distance)
        ? {catalogPath: hint} : {})});
  }
  return {sources, counts, consumers};
}

function forecast(mode, live, catalogs, trace = dependencyReport) {
  const { links, signals } = manifestEvidence(live);
  const graph = { ...live, items: [...live.items, ...links] };
  const after = new Map(live.targets.map((t) => [t.package, t.to]));
  const issues = [...(live.missingRoles || []).map((r) => "role: " + r)];
  if (live.libraryIssue) issues.push(live.libraryIssue);
  if (live.providerIssue) issues.push(live.providerIssue);
  if (live.scanned !== Object.keys(live.states).length)
    issues.push("partial inventory");
  const targets = live.targets.map((t) => {
    const id = t.package;
    const role = Object.hasOwn(live.roles, id) ? live.roles[id] : null;
    const paths = trace(id, "dependency_paths", live.states, catalogs, graph);
    const dependents = paths.nodes
      .slice(1)
      .map((n) => ({ ...n, after: after.get(n.id) ?? n.state }));
    const reasons = [];
    const blocks = [];
    if (t.check.Err) blocks.push(t.check.Err);
    if (t.from === t.to) blocks.push("noChange");
    if (t.critical || role) blocks.push("protected");
    if (t.from === "Uninstalled") blocks.push("alreadyRemoved");
    if (t.conflict) reasons.push("catalogConflict");
    if (t.issue) reasons.push("manifestUnavailable");
    if (dependents.some((n) => n.after === "Enabled"))
      reasons.push("activeDependents");
    if (paths.cycles.length) reasons.push("cycle");
    if (paths.related.some((x) => x.kind === "sharedUid"))
      reasons.push("sharedUid");
    const evidence = signals.get(id);
    const features = Object.fromEntries(
      Object.keys(impactSignals).map((k) => [
        k,
        evidence.some((x) => x.feature === k) ? "possible" : "unknown",
      ]),
    );
    if (evidence.length) reasons.push("featureSignals");
    return {
      package: id,
      from: t.from,
      to: t.to,
      role,
      blocks,
      reasons,
      features,
      evidence,
      dependents,
      cycles: paths.cycles,
      dependencies: paths.dependencies,
      related: paths.related,
      manifestIssue: t.issue || null,
      parts: (t.parts || []).map((x) => ({
        split: x.split,
        sha256: x.file.sha256,
      })),
    };
  });
  const verdict = targets.some((t) => t.blocks.length)
    ? "blocked"
    : issues.length || targets.some((t) => t.manifestIssue)
      ? "incomplete"
      : "review";
  return {
    mode,
    profile: live.profile,
    policy: live.policy,
    scanned: live.scanned,
    issues,
    targets,
    verdict,
    cascade: impactCascade(live.states, live.targets, targets),
    readOnly: true,
    manifestLinks: links,
    scope:
      "Hypothetical changes for one profile. Only selected APK manifests inspected. Unknown does not imply safe. No data restoration guarantee.",
  };
}
if (typeof module !== "undefined")
  module.exports = { forecast, manifestEvidence, impactCascade };

function profileEvidence(live) {
  const { links, signals } = manifestEvidence(live);
  const selected = new Set(live.targets.map((t) => t.package));
  const issues = [];
  for (const reason of [
    live.libraryIssue,
    live.providerIssue,
    ...live.missingRoles.map((k) => "role: " + k),
  ])
    if (reason) issues.push({ reason });
  if (live.scanned !== Object.keys(live.states).length)
    issues.push({ reason: "partial PackageManager inventory" });
  const nodes = live.targets.map((t) => {
    let components = 0,
      filters = 0;
    for (const part of t.parts || [])
      for (const c of part.components) {
        components++;
        filters += c.filters.length;
        for (const key of c.authorities) {
          const owner = live.providers?.[key];
          if (typeof owner === "string" && owner !== t.package)
            issues.push({
              package: t.package,
              reason: "provider conflict",
              authority: key,
              owner,
            });
        }
      }
    for (const reason of [t.issue, t.dexIssue])
      if (reason) issues.push({ package: t.package, reason });
    const versionChecked = t.version != null && t.pmVersion != null;
    if (t.parts && !versionChecked)
      issues.push({ package: t.package, reason: "version unavailable" });
    return {
      package: t.package,
      state: t.state,
      roles: live.roles[t.package] || null,
      components,
      filters,
      pmVersion: t.pmVersion,
      version: t.version,
      versionChecked,
      dexFiles: t.dexFiles,
      classes: t.classes,
      parts: (t.parts || []).map((part) => ({
        split: part.split,
        sha256: part.file.sha256,
      })),
      features: [...new Set(signals.get(t.package).map((x) => x.feature))],
    };
  });
  const pmLinks = live.items.filter(
    (x) => selected.has(x.from) || selected.has(x.to),
  );
  const sharedUsers = Object.fromEntries(
    Object.entries(live.sharedUsers || {}).filter(([, ids]) =>
      ids.some((x) => selected.has(x)),
    ),
  );
  return {
    mode: "profile_dependencies",
    profile: live.profile,
    full: live.full,
    inventory: Object.keys(live.states).length,
    inspected: nodes.filter((x) => x.parts.length).length,
    issues,
    nodes,
    pmLinks,
    sharedUsers,
    externalLibraries: live.externalLibraries.filter((x) =>
      selected.has(x.from),
    ),
    manifestLinks: links,
    dexLinks: live.dexLinks,
    scope:
      "System packages. DEX type matches and intent actions are candidates only. No runtime use or class loader access is implied.",
  };
}
if (typeof module !== "undefined")
  module.exports.profileEvidence = profileEvidence;

// An intent resolved for the shell can still be denied to the client.
async function serviceForecast(profile, queries, exclude, lookup) {
  const valid = value => typeof value==="string" && /^[A-Za-z0-9][A-Za-z0-9_.-]{0,254}$/.test(value);
  if (!Array.isArray(queries) || !queries.length || queries.length>32 ||
      !Array.isArray(exclude) || exclude.length>64 || !exclude.every(valid))
    throw Error("Expected 1–32 service queries and up to 64 package IDs");
  const parsed = queries.map(line=>{
    const [consumer,action,flag,...rest] = line.trim().split(/\s+/);
    if (!valid(consumer) || !valid(action) || (flag && flag!=="optional") || rest.length)
      throw Error("consumer.package action [optional]");
    return {consumer,action,optional:!!flag};
  });
  const resolved = await lookup([...new Set(parsed.map(q=>q.action))]);
  const removed = new Set(exclude);
  const rows = parsed.map(q=>{
    const components = resolved[q.action];
    if (!Array.isArray(components)) throw Error("Incomplete service results");
    const before = [...new Set(components.map(c=>c.split("/")[0]))].sort();
    const after = before.filter(p=>!removed.has(p));
    const status = removed.has(q.consumer) ? "inactive" : !before.length ? "unavailable" :
      !after.length ? q.optional ? "optionalLoss" : "lost" :
      after.length < before.length ? "alternative" : "unchanged";
    return {...q,components,before,after,status};
  });
  function cyclic(row,field) {
    const seen = new Set(), queue = [...row[field]];
    for (const id of queue) {
      if (id===row.consumer) return true;
      if (seen.has(id)) continue;
      seen.add(id);
      for (const other of rows) if(other.consumer===id) queue.push(...other[field]);
    }
    return false;
  }
  for(const row of rows) {
    row.cycleBefore = cyclic(row,"before");
    row.cycleAfter = row.status!=="inactive" && cyclic(row,"after");
  }
  return {mode:"service_impact",profile,readOnly:true,scope:"shellResolution",exclude:[...removed],rows};
}
if(typeof module!=="undefined") module.exports.serviceForecast = serviceForecast;
