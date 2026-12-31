// Replay only identity keys. No writes to the emulator or export of device properties.
const {main, serial} = require("./tasks-lab.cjs");
const {execFileSync} = require("node:child_process");
const assert = require("node:assert/strict");
const api = process.env.TRIM_POLESTAR_API;
const read = (file, ...args) => execFileSync(file, args, {encoding:"utf8",timeout:60000}).trim();
const prop = key => read("adb", "-s", serial, "shell", "getprop", key);
function guard() {
  assert.match(api, /^(28|29)$/);
  assert.deepEqual(read("adb","devices").split(/\r?\n/).slice(1), [serial+"\tdevice"]);
  assert.equal(prop("ro.kernel.qemu"),"1");
  assert.equal(prop("ro.build.version.sdk"),api);
  assert.match(prop("ro.build.fingerprint"),/^Polestar\/.*\/ihu_emulator:/i);
}
main({names:["oem_catalog"], emulatorGuard:guard, async session({rpc}) {
  async function check(sample) {
    const args = sample ? {sample} : {};
    const response = await rpc("tools/call",{name:"oem_catalog",arguments:args});
    assert(!response.isError);
    const data = JSON.parse(response.content[0].text);
    const cli = read(process.env.TRIM_COVERAGE_EXE,"--call","oem_catalog", JSON.stringify(args));
    assert.deepEqual(data,JSON.parse(cli));
    return data;
  }
  const {identityKeys:keys} = await check();
  const values = keys.map(prop);
  const sample = values.map((value,i)=>value && keys[i]+"="+value).filter(Boolean).join("\n");
  assert.equal((await check(sample)).simulation.family,"Polestar");
  for (const brand of ["Volvo","Renault","Ford","Amazon","XREAL","PICO"]) {
    const lines = keys.map((k,i)=> k+"="+(i===1?brand:values[i])).filter(x=>!x.endsWith("="));
    const conflict = (await check(lines.join("\n"))).simulation;
    assert(conflict.conflict && conflict.family==="Unknown");
    assert.deepEqual(conflict.prefixes,[]);
  }
  console.log("PASS",api,"Polestar identity and six simulated mixed profiles, CLI/MCP");
}}).catch(e=>{ console.error(e);process.exitCode=1; });
