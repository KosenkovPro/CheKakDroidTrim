// Read PackageManager independently of the application's scanner on guarded AVDs.
const assert = require("node:assert/strict");
module.exports = function checkState(report, guard, shell) {
  guard();
  const profiles = report.profiles.filter(p=>p.complete);
  assert(profiles.length>0);
  const inventories = new Map();
  for(const {user} of profiles) {
    assert(Number.isInteger(user) && user>=0);
    const list = flag => {
      const lines = shell("pm","list","packages",flag,"--user",String(user)).split(/\r?\n/).filter(Boolean);
      return new Set(lines.map(line=>{
        assert.match(line,/^package:\S+$/);
        return line.slice(8);
      }));
    };
    const installed = list("-e"), disabled = list("-d"), known = list("-u");
    assert(installed.size && known.size>=installed.size);
    for(const pkg of disabled) assert(!installed.has(pkg));
    inventories.set(user,pkg=>installed.has(pkg)?"Enabled":disabled.has(pkg)?"Disabled":known.has(pkg)?"Uninstalled":null);
  }
  for(const p of profiles) {
    const lookup=inventories.get(p.user);
    assert(p.protected.length>0);
    const unique=new Set();
    for(const item of p.protected) {
      const pkg=item.package;
      assert(!unique.has(pkg));
      unique.add(pkg);
      assert.equal(item.state,lookup(pkg),pkg);
      const divergent=profiles.some(q=>{
        const state=inventories.get(q.user)(pkg);
        return q.user!==p.user && state!==null && state!==item.state;
      });
      assert.equal(item.differentState,divergent,pkg);
    }
    console.log("PASS protected",report.sdk,p.user,unique.size);
  }
};
