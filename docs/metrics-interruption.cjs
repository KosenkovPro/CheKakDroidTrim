// Disposable read-only Api36 only. Creates and removes its own empty Android user.
const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const { main, guard, serial } = require("./tasks-lab.cjs");
const { setTimeout: delay } = require("node:timers/promises");
const exe = process.env.TRIM_COVERAGE_EXE;
const id = JSON.parse(process.env.TAURI_CONFIG).identifier;
assert.match(id, /^store\.chekak\.droidtrim\.perftest\d+$/);
assert(require("node:fs").readFileSync(exe).includes(Buffer.from(id)));
assert.equal(process.env.TRIM_DISPOSABLE_METRICS, serial);
const adb = (...args) => execFileSync("adb", ["-s", serial, ...args],
  { encoding: "utf8", timeout: 20000, stdio: ["ignore","pipe","pipe"] }).trim();
const shell = (...args) => adb("shell", ...args);
function history() {
  guard();
  return JSON.parse(execFileSync(exe, ["--call", "performance",
    JSON.stringify({serial, action: "history"}), "--allow-tools", "performance",
    "--access", "inspect"], { timeout: 60000 })).series.map(row => row.id);
}
async function run() {
  guard();
  const before = history();
  const boot = shell("cat", "/proc/sys/kernel/random/boot_id");
  const name = "TrimMetrics" + Date.now();
  const created = shell("pm", "create-user", name);
  assert.match(created, /^Success: created user id \d+$/);
  const user = Number(created.split(" ").at(-1));
  assert(user >= 10);
  const pkg = "com.android.egg";
  assert.equal(shell("pm","list","packages","--user",String(user),pkg),"package:"+pkg);
  for (const reboot of [false,true]) {
    await main({ names:["performance","profile"], async session({rpc,status}) {
      const selection = await rpc("tools/call",{name:"profile",arguments:{serial,user:reboot?0:user}});
      assert(!selection.isError, selection.content[0].text.slice(0,120));
      const args = {serial, action:"record", samples:30, intervalMs:1000,
        ...(reboot ? {} : {package:pkg,user})};
      const pending = rpc("tools/call",{name:"performance",arguments:args});
      let finished = false;
      pending.then(()=>{finished=true;},()=>{finished=true;});
      for (let i=0; i<100 && !finished; i++) {
        if ((await status()).busy) break;
        await delay(300);
      }
      await delay(7000);
      if (finished) throw Error("Unexpected early result "+(await pending).content[0].text.slice(0,120));
      assert((await status()).busy);
      guard();
      assert.equal(shell("cat","/proc/sys/kernel/random/boot_id"),boot);
      if (reboot) adb("reboot");
      else {
        assert(shell("pm","list","users").includes("UserInfo{"+user+":"+name+":"));
        assert.match(shell("pm","remove-user",String(user)),/^Success/);
      }
      const result = await pending;
      assert(result.isError);
      const error = JSON.parse(result.content[0].text);
      console.log("Rejected interrupted series",reboot?"boot":"profile",error);
      assert.equal((await status()).busy,false);
    }});
    if (reboot) {
      for(let i=0;i<100;i++){
        await delay(2000);
        try { if(shell("getprop","sys.boot_completed")==="1") break; } catch {}
      }
      guard();
      assert.notEqual(shell("cat","/proc/sys/kernel/random/boot_id"),boot);
    }
    assert.deepEqual(history(),before);
    console.log("PASS no partial series",reboot?"boot":"profile");
  }
}
run().catch(e=>{console.error(e);process.exitCode=1;});
