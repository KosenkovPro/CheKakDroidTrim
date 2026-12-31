// Use a disposable AVD with an empty data disk. Only identity and profile reads.
const {main, serial} = require("./tasks-lab.cjs");
const {execFileSync} = require("node:child_process");
const assert = require("node:assert/strict");
const api = process.env.TRIM_GOOGLE_API;
const read = (file, ...args) => execFileSync(file, args, {encoding:"utf8",timeout:120000,maxBuffer:8<<20}).trim();
const adb = (...args) => read("adb", "-s", serial, ...args);
const prop = key => adb("shell","getprop",key);
function guard() {
  assert.match(api, /^(26|36|37)$/);
  assert.deepEqual(read("adb","devices").split(/\r?\n/).slice(1), [serial+"\tdevice"]);
  assert.equal(prop("ro.kernel.qemu"),"1");
  assert.equal(adb("emu","avd","name").split(/\r?\n/)[0].trim(),"TrimGoogle"+api);
  assert.equal(prop("ro.build.version.sdk"),api);
  assert.equal(prop("sys.boot_completed"),"1");
}
main({names:["oem_catalog","oem_audit"], emulatorGuard:guard, async session({rpc}) {
  async function check(name,args) {
    guard();
    const response = await rpc("tools/call",{name,arguments:args});
    assert(!response.isError,response.content[0].text.slice(0,100));
    const data = JSON.parse(response.content[0].text);
    const cli = JSON.parse(read(process.env.TRIM_COVERAGE_EXE,"--call",name,JSON.stringify(args)));
    if(name==="oem_catalog") assert.deepEqual(data,cli);
    else for(const key of ["family","signals","profiles","conflict","sdk"]) assert.deepEqual(data[key],cli[key],key);
    return data;
  }
  const {identityKeys:keys}=await check("oem_catalog",{});
  const sample=keys.map(k=>[k,prop(k)]).filter(([,v])=>v).map(x=>x.join("=")).join("\n");
  const {simulation}=await check("oem_catalog",{sample});
  const live=await check("oem_audit",{serial});
  require("./check-oem-state.cjs")(live,guard,(...args)=>adb("shell",...args));
  assert.equal(live.family,simulation.family);
  assert.equal(live.conflict,false);
  assert(live.profiles.some(p=>p.user===0 && p.complete));
  console.log("PASS",api,live.family,live.basis,"page",api==="26"?"unavailable":adb("shell","getconf","PAGE_SIZE"),"CLI/MCP");
}}).catch(e=>{console.error(e);process.exitCode=1;});
