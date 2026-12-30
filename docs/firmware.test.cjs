const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const fixture = require("./firmware-36-diff.json");
const ui = vm.createContext({});
for (const name of ["center", "firmware"]) {
  const file = require.resolve("../ui/" + name + ".js");
  vm.runInContext(fs.readFileSync(file, "utf8"), ui, { filename: file });
}

function map(values) {
  assert.equal(values.length, fixture.packages.length);
  return Object.fromEntries(
    fixture.packages
      .map((id, i) => [id, values[i]])
      .filter(([, v]) => v !== null),
  );
}
function build(which, user) {
  const data = fixture[which];
  return {
    utc_ms: which === "before" ? 1 : 2,
    props: { "ro.build.fingerprint": data.build },
    sdk: 36,
    meta: {
      profileGenerations: { 0: 0, 10: 10 },
      firmware: {
        properties: { "ro.build.version.security_patch": data.patch },
        candidates: [],
        unreadable: [],
      },
      versions: { [user]: map(data.versions) },
    },
  };
}
for (const user of [0, 10]) {
  test("API 36 revision 5 to 7, profile " + user, () => {
    const before = build("before", user),
      after = build("after", user);
    const a = map(fixture.before.profiles[user]),
      b = map(fixture.after.profiles[user]);
    const report = ui.otaComparison(before, after, user, a, b, []);
    assert.equal(report.firmwareChanged, true);
    assert.equal(report.profileIdentity, "matched");
    const groups = report.versionChanges;
    assert.equal(groups.higher.length, 29);
    assert.equal(groups.lower.length, 0);
    assert.equal(groups.added.length, 6);
    assert.equal(groups.missing.length, 0);
    assert.equal(groups.unknown.length, 0);
    assert.equal(report.compatibility.affected, user === 10 ? 36 : 35);
    assert.equal(
      report.compatibility.untestedChanges.length,
      report.compatibility.affected,
    );
    assert.equal(report.reactivated.length, user === 10 ? 1 : 0);
    if (user === 10)
      assert.equal(report.reactivated[0].package, "com.android.dreams.basic");
    const reverse = ui.otaComparison(after, before, user, b, a, []);
    assert.equal(reverse.versionChanges.lower.length, 29);
    assert.equal(reverse.versionChanges.missing.length, 6);
    assert.equal(reverse.reactivated, null);
    assert(reverse.notices.includes("order"));
  });
}

test("incomplete versions are not new packages, replaced profiles have no comparison", () => {
  const a = build("before", 0),
    b = build("after", 0);
  const old = map(fixture.before.profiles[0]),
    current = map(fixture.after.profiles[0]);
  const compare = () => ui.otaComparison(a, b, 0, old, current, []);
  delete a.meta.versions[0]["com.android.chrome"];
  const report = compare();
  assert.equal(report.versionChanges.unknown[0].package, "com.android.chrome");
  assert.equal(report.versionChanges.added.length, 6);
  assert(report.notices.includes("versions"));
  a.meta.versions[0] = "unavailable";
  assert.equal(compare().versionChanges, null);
  a.meta.profileGenerations[0] = 1;
  assert.equal(compare().compatibility.affected, null);
  assert.equal(compare().versionChanges, null);
});
test("boot, slot and recovery need separate evidence",()=>{
  const a=build("before",0), b=build("after",0), c=build("after",0);
  const old={pkg:"Disabled"}, next={pkg:"Enabled"};
  const report=()=>ui.otaComparison(a,b,0,old,next,[],"sdkImage");
  assert.equal(report().transition.bootChanged,null);
  a.meta.bootDigest="1".repeat(64);b.meta.bootDigest="2".repeat(64);
  a.meta.bootSlot="_a";b.meta.bootSlot="_b";
  assert.equal(report().transition.bootChanged,true);
  assert.equal(report().transition.slotChanged,true);
  assert.equal(report().transition.verified,false);
  assert.equal(ui.recoveryEvidence(report(),b,c,old).status,"restored");
  assert.equal(ui.recoveryEvidence(report(),b,c,next).status,"partial");
  assert.equal(ui.recoveryEvidence(report(),b,c,{}).status,"partial");
  c.meta.profileGenerations[0]=42;
  assert.equal(ui.recoveryEvidence(report(),b,c,old).status,"unverified");
  assert.throws(()=>ui.otaComparison(a,b,0,old,next,[],"invalid"));
});
