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

function deviceFixture() {
  const vm = require("node:vm"), fs = require("node:fs");
  const ctx = vm.createContext({
    user: {id: 0, rows: {a:"Enabled", b:"Disabled", c:"Enabled", d:"Uninstalled", e:"Enabled"}, issues:[]},
    serial: "left", devices:[["left","device"],["right","device"]],
    stale:false, busy:false, stop:false, op:0, selected:new Set(),
    d:{meta:{versions:{0:{a:42,b:"9007199254740992",c:7,d:1,e:6}}}},
    T: (_,en)=>en, stateName:s=>s, esc:s=>String(s).replaceAll("<","&lt;"),
    btn:(id,text)=>id+" "+text,
    probeCount:0,
  });
  const peer = {
    id:10, issues:[], rows:{a:"Enabled",b:"Enabled",c:"Enabled",e:"Enabled","<peer>":"Uninstalled"},
  };
  ctx.invoke = async (_, {serial,job})=>{
    ctx.probeCount++;
    assert.equal(serial,"right");
    assert.equal(job.kind,"Scan");
    return {users:[peer],meta:{versions:{10:{a:"42",b:"9007199254740993",c:"?",e:5}}}};
  };
  for (const file of ["firmware","compare","center"])
    vm.runInContext(fs.readFileSync(require.resolve("../ui/"+file+".js"),"utf8"),ctx);
  const call = (options={})=>ctx.extra("compare_devices",{other:"right",otherUser:10,...options});
  return {ctx,peer,call};
}

test("peer-only rows remain visible, exact versions compare independently from states", async()=>{
  const {ctx,call} = deviceFixture();
  const legacy=await call();
  assert.equal(legacy.length,3);
  assert.equal(legacy.find(x=>x.package==="d").after,null);
  const data=await call({detailed:true});
  assert.equal(data.target.profile,10);
  assert.equal(data.total,6);
  assert.deepEqual({...data.counts},{onlySource:1,onlyTarget:1,states:1,versions:2,unknownVersions:1,identical:1});
  assert.equal(data.entries.find(x=>x.package==="b").version,"higher");
  assert.equal(data.entries.find(x=>x.package==="e").version,"lower");
  const html=ctx.deviceComparisonPanel(data);
  assert.match(html,/&lt;peer>/);
  assert.doesNotMatch(html,/x:open:%3Cpeer|<peer>/);
  assert.match(html,/x:open:d/);
  assert.match(html,/Not listed/);
  assert.match(html,/Uninstalled/);
  assert.match(html,/9007199254740993/);
  const many={...data,entries:Array.from({length:51},(_,i)=>({...data.entries[0],package:"row"+i}))};
  assert.doesNotMatch(ctx.deviceComparisonPanel(many),/row50/);
  assert.match(ctx.deviceComparisonPanel(many,1),/row50/);
  assert.throws(()=>ctx.deviceComparisonPanel(many,2),/Invalid comparison page/);
});

test("comparison refuses self, incomplete peer, stale results and invalid profile",async()=>{
  const {ctx,peer,call}=deviceFixture();
  for(const arg of [{other:"left"},{other:"offline"},{otherUser:-1},{otherUser:1.5}])
    await assert.rejects(call(arg));
  assert.equal(ctx.probeCount,0);
  await assert.rejects(call({otherUser:0}));
  peer.cached=true;
  await assert.rejects(call());
  peer.cached=false;
  peer.issues=["partial"];
  await assert.rejects(call());
  peer.issues=[];
  const request = call({detailed:true});
  ctx.user={...ctx.user};
  await assert.rejects(request,/stale/);
});
