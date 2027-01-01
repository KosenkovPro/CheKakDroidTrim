const { main,guard,serial } = require("./tasks-lab.cjs");
const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const target = {serial,user:0,packages:["com.android.egg"],preview:true};
async function run() {
  const plans = [];
  await main({
    names:["safe_apply"],
    async session({rpc,status}) {
      assert.equal((await status()).policy,"read");
      for (const to of ["Disabled","Uninstalled"]) {
        guard();
        const reply = await rpc("tools/call",{name:"safe_apply",arguments:{...target,to}});
        assert.equal(reply.isError,false,reply.content[0].text);
        const plan = JSON.parse(reply.content[0].text);
        assert.equal(plan.mode,"removal_preview");
        assert.equal(plan.profile,0);
        assert.equal(plan.items[0].package,target.packages[0]);
        assert.equal(plan.includesAppData,false);
        assert.equal(plan.steps.includes("confirmRemoval"),to==="Uninstalled");
        assert.equal((await status()).policy,"read");
        plans.push(plan);
        console.log("PASS MCP preview",to,plan.blocked);
      }
    }
  });
  for (const plan of plans) {
    guard();
    const result = execFileSync(process.env.TRIM_COVERAGE_EXE,
      ["--call","safe_apply",JSON.stringify({...target,to:plan.to}),"--allow-tools","safe_apply"],
      {encoding:"utf8",timeout:90000});
    assert.deepEqual(JSON.parse(result),plan);
    console.log("PASS CLI matches MCP",plan.to);
  }
}
run().catch(e=>{console.error(e);process.exitCode=1;});
