const test = require("node:test");
const assert = require("node:assert/strict");
const trace = require("../ui/dependencies.js");
const { forecast } = require("../ui/impact.js");
const elem = (tag, name) => ({ tag, attrs: { "android:name": name } });
function fixture() {
  return {
    states: { a: "Enabled", b: "Enabled", c: "Enabled" },
    scanned: 3,
    items: [{ from: "c", to: "b", kind: "library", evidence: "lib" }],
    providers: { demo: "c" },
    roles: {},
    targets: ["a", "b"].map((id) => ({
      package: id,
      from: "Enabled",
      to: "Uninstalled",
      check: { Ok: ["preview"] },
      parts: [
        {
          file: { sha256: "fixture" },
          split: "extra",
          declarations: [],
          components: [],
        },
      ],
    })),
  };
}
const run = (v) => forecast("simulate_removal", v, [], trace);
test("split manifest signals, permissions and provider visibility are separate from obligations", () => {
  const v = fixture();
  v.targets[0].parts[0].declarations = [
    elem("uses-permission", "demo.READ"),
    elem("uses-permission", "android.permission.CAMERA"),
    {
      tag: "queries",
      attrs: {},
      children: [
        { tag: "provider", attrs: { "android:authorities": "demo;unknown" } },
      ],
    },
  ];
  v.targets[1].parts[0].declarations = [elem("permission", "demo.READ")];
  const report = run(v);
  assert.equal(report.targets[0].features.camera, "possible");
  assert.equal(report.targets[0].features.recovery, "unknown");
  assert.equal(report.targets[0].evidence[0].split, "extra");
  assert.deepEqual(
    report.manifestLinks.map((x) => [x.kind, x.to]),
    [
      ["requestedPermission", "b"],
      ["providerQuery", "c"],
    ],
  );
  assert.deepEqual(
    report.targets[1].dependents.map((x) => x.id),
    ["c"],
  );
  assert(report.targets[1].reasons.includes("activeDependents"));
});
test("joint plan preserves graph and changes only hypothetical states", () => {
  const v = fixture();
  v.items = [{ from: "a", to: "b", kind: "library", evidence: "demo" }];
  const copy = structuredClone(v);
  const report = run(v);
  assert.equal(report.targets[1].dependents[0].after, "Uninstalled");
  assert(!report.targets[1].reasons.includes("activeDependents"));
  assert.deepEqual(v, copy);
  assert.equal(report.verdict, "review");
});
test("incomplete evidence and policy blocks remain visible together", () => {
  const v = fixture();
  v.missingRoles = ["home"];
  v.targets[0].issue = "invalid manifest";
  delete v.targets[0].parts;
  assert.equal(run(v).verdict, "incomplete");
  v.roles.a = "autofill";
  v.targets[1].check = { Err: "Read only" };
  const r = run(v);
  assert.equal(r.verdict, "blocked");
  assert.equal(r.targets[0].features.authentication, "possible");
  assert.deepEqual(r.targets[1].blocks, ["Read only"]);
  assert(r.targets[0].blocks.includes("protected"));
  assert.equal(r.issues.length, 1);
});
test("boot, message, account, update, camera and recovery signals", () => {
  const v = fixture();
  v.targets[0].parts[0].components = [
    {
      name: "Example",
      attrs: {},
      authorities: [],
      filters: [
        {
          children: [
            "android.intent.action.BOOT_COMPLETED",
            "com.google.firebase.MESSAGING_EVENT",
            "android.accounts.AccountAuthenticator",
            "android.intent.action.PACKAGE_REPLACED",
            "android.media.action.IMAGE_CAPTURE",
            "android.backup.TRANSPORT_HOST",
          ].map((x) => elem("action", x)),
        },
      ],
    },
  ];
  const r = run(v);
  assert.equal(Object.keys(r.targets[0].features).length, 6);
  assert(Object.values(r.targets[0].features).every((s) => s === "possible"));
});
test("profile maps queried actions only to exposed filters and surfaces partial evidence", () => {
  const v = fixture();
  v.targets.push({ package: "c", issue: "APK unavailable" });
  Object.assign(v, {
    externalLibraries: [],
    dexLinks: [],
    missingRoles: ["sms"],
    full: true,
    profile: 0,
  });
  for (const t of v.targets.slice(0, 2)) {
    t.version = 3;
    t.pmVersion = 3;
  }
  const action = elem("action", "demo.SHOW");
  v.targets[0].parts[0].declarations = [
    {
      tag: "queries",
      attrs: {},
      children: [{ tag: "intent", children: [action] }],
    },
  ];
  const component = {
    name: "Handler",
    attrs: { "android:exported": "false" },
    authorities: ["demo"],
    filters: [{ children: [action] }],
  };
  v.targets[1].parts[0].components = [component];
  const { profileEvidence } = require("../ui/impact.js");
  assert.equal(profileEvidence(v).manifestLinks.length, 0);
  component.attrs["android:exported"] = "true";
  const out = profileEvidence(v);
  assert.equal(out.inspected, 2);
  assert.equal(out.nodes[1].filters, 1);
  assert.deepEqual(
    out.manifestLinks.map((x) => [x.kind, x.from, x.to]),
    [["intentQuery", "a", "b"]],
  );
  assert.deepEqual(
    out.issues.map((x) => x.reason),
    ["role: sms", "provider conflict", "APK unavailable"],
  );
});

test("batch cascade prioritizes active declared paths and counts each consumer once", () => {
  const v = fixture();
  Object.assign(v.states, { d: "Enabled", e: "Disabled", f: "Enabled", g: "Enabled", h: "Enabled" });
  v.scanned = Object.keys(v.states).length;
  v.items.push(
    {from: "d", to: "c", kind: "overlay"},
    {from: "c", to: "d", kind: "library"},
    {from: "e", to: "a", kind: "library"},
    {from: "f", to: "e", kind: "library"},
    {from: "g", to: "b", kind: "optionalLibrary"},
    {from: "a", to: "b", kind: "library"},
    {from: "h", to: "d", kind: "visibility"},
  );
  const catalogs = [{format: "NG", data: {
    d: {dependencies: ["a"]}, h: {dependencies: ["d"]},
  }}];
  const {cascade} = forecast("validate_plan", v, catalogs, trace);
  assert.deepEqual(cascade.sources, ["a", "b"]);
  assert.deepEqual(cascade.counts, {direct: 1, indirect: 1, catalogOnly: 1});
  const rows = new Map(cascade.consumers.map(x => [x.id, x]));
  assert.equal(rows.size, 3);
  assert.equal(rows.get("c").kind, "direct");
  assert.equal(rows.get("d").root, "b");
  assert.equal(rows.get("d").distance, 2);
  assert.equal(rows.get("d").catalogPath.root, "a");
  assert.equal(rows.get("h").kind, "catalogOnly");
  assert.equal(rows.get("h").distance, 2);
  v.targets.reverse();
  assert.deepEqual(forecast("validate_plan", v, catalogs, trace).cascade, cascade);
});

test("enabling or removing an inactive provider is not a new loss", () => {
  const v = fixture();
  for (const t of v.targets) {
    t.from = v.states[t.package] = "Disabled";
    t.to = t.package === "a" ? "Enabled" : "Uninstalled";
  }
  assert.deepEqual(run(v).cascade.consumers, []);
});

test("service forecast separates optional loss, fallback and cycle recovery",async()=>{
  const {serviceForecast}=require("../ui/impact.js");
  const queries=["client sole","client sole optional","client shared","alpha reverse"];
  const lookup=async actions=>{
    assert.deepEqual(actions,["sole","shared","reverse"]);
    return {sole:["alpha/A"],shared:["beta/B","alpha/A","alpha/A2"],reverse:["client/R"]};
  };
  const lost=await serviceForecast(10,queries,["alpha"],lookup);
  assert.deepEqual(lost.rows.map(r=>r.status),["lost","optionalLoss","alternative","inactive"]);
  assert(lost.rows.every(r=>r.cycleBefore && !r.cycleAfter));
  const live=await serviceForecast(10,queries,[],lookup);
  assert(live.rows.every(r=>r.cycleAfter && r.status==="unchanged"));
  await assert.rejects(serviceForecast(10,["client bad;cmd"],[],lookup));
  await assert.rejects(serviceForecast(10,queries,[],async()=>({})));
});
