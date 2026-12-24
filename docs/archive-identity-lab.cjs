// Read-only for Android. The three manifests are lab fixtures, not Android profile changes.
const {main,guard,serial} = require("./tasks-lab.cjs");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const {execFileSync} = require("node:child_process");
const hash = (v) => require("node:crypto").createHash("sha256").update(v).digest("hex");
const exe = process.env.TRIM_COVERAGE_EXE;
const app = JSON.parse(process.env.TAURI_CONFIG).identifier;
assert.match(app,/^store\.chekak\.droidtrim\.consenttest\d+$/);
assert(fs.readFileSync(exe).includes(Buffer.from(app)));
guard();
const pkg = "com.android.egg";
const root = path.join(process.env.LOCALAPPDATA,app,"apk",hash(serial),"0",hash(pkg));
const adb = (...args) => execFileSync("adb",["-s",serial,...args],{encoding:"utf8",timeout:30000}).trim();
const fingerprint = adb("shell","getprop","ro.build.fingerprint");
const remote = adb("shell","pm","path","--user","0",pkg);
assert.match(remote,/^package:\/[^\r\n]+\.apk$/);
assert.match(adb("shell","dumpsys","user"),/UserInfo\{0:[^\r\n]+serialNo=0\b/);
fs.mkdirSync(root,{recursive:true});
const base = Date.now();
const ids = [];
for (const [i,generation] of [0,99,undefined].entries()) {
  const id = String(base+i);
  ids.push(id);
  const dir = path.join(root,id);
  fs.mkdirSync(dir);
  const apk = path.join(dir,"0.apk");
  if (i===0) adb("pull",remote.slice(8),apk);
  else fs.copyFileSync(path.join(root,ids[0],"0.apk"),apk,fs.constants.COPYFILE_EXCL);
  const bytes = fs.readFileSync(apk);
  fs.writeFileSync(path.join(dir,"manifest.json"),JSON.stringify({
    profile:0, package:pkg, fingerprint, profileGeneration:generation,
    files:[{name:"0.apk",bytes:bytes.length,sha256:hash(bytes)}],
  }),{flag:"wx"});
}
main({
  names:["verify_apk","archive_versions"],
  async session({status,rpc}) {
    assert.equal((await status()).policy,"read");
    const target = {serial,user:0,package:pkg};
    const tool = async (name,args) => {
      guard();
      const r=await rpc("tools/call",{name,arguments:args});
      assert(!r.isError,JSON.stringify(r).slice(0,200));
      return JSON.parse(r.content[0].text);
    };
    const versions=await tool("archive_versions",target);
    for(const [i,expected] of ["matched","replaced","legacy"].entries()) {
      const args={...target,archiveId:ids[i]};
      const generation=[0,99,null][i];
      assert.equal(versions.versions.find(v=>v.archiveId===ids[i]).profileGeneration,generation);
      const mcp=await tool("verify_apk",args);
      assert.equal(mcp.sourceGeneration,generation);
      assert.equal(mcp.targetGeneration,0);
      assert.equal(mcp.profileIdentity,expected);
      assert(mcp.sameBuild && mcp.installContextAvailable && mcp.packageMatches);
      console.log("PASS MCP",expected);
    }
  },
}).then(()=>{
  for(const [i,expected] of ["matched","replaced","legacy"].entries()) {
    guard();
    const args={serial,user:0,package:pkg,archiveId:ids[i]};
    const cli=JSON.parse(execFileSync(exe,["--call","verify_apk",JSON.stringify(args)],{timeout:90000}));
    assert.equal(cli.profileIdentity,expected);
    assert.equal(cli.sourceGeneration,[0,99,null][i]);
    assert.equal(cli.targetGeneration,0);
    console.log("PASS CLI",expected);
  }
}).catch(e=>{console.error(e);process.exitCode=1;});
