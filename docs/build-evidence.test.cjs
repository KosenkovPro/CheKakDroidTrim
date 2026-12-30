const { test } = require("node:test");
const assert = require("node:assert/strict");
const vm = require("node:vm");
const ui = vm.createContext({T:(_,en)=>en});
vm.runInContext(require("node:fs").readFileSync(require.resolve("../ui/center.js"), "utf8"), ui);
const sha = "a".repeat(64), file = "CheKakDroidTrim_demo.deb";
const report = (run,extra={}) => JSON.stringify({format:1,commit:"1".repeat(40),
  target:"aarch64-unknown-linux-gnu",run,executable:sha,files:{[file]:sha},...extra});
test("distinguish executable equality, packaging changes and missing files",()=>{
  const result=ui.compareBuilds(report("1"),report("2",{files:{[file]:"b".repeat(64),"CheKakDroidTrim_amd64.rpm":sha}}));
  assert.equal(result.executable.equal,true);
  assert.equal(result.files.length,2);
  assert.equal(result.files[0].left,null);
  assert(result.files.every(f=>!f.equal));
  const other=ui.compareBuilds(report("1"),report("2",{executable:"c".repeat(64)}));
  assert.equal(other.executable.equal,false);
  assert(other.files[0].equal);
});
test("reject malformed hashes, mixed targets, repeated runs, different revisions and excessive input",()=>{
  for(const other of ["?", " ".repeat(12000)+report("2"), report("1"),report("2",{target:"x86_64-pc-windows-msvc"}),
    report("2",{commit:"a".repeat(40)}),report("2",{files:{"<html>":sha}}),report("2",{executable:"bad"}),
    report("2",{files:{}}),report("2",{files:{[file]:[sha]}})]) {
    assert.throws(()=>ui.compareBuilds(report("1"),other));
  }
});
