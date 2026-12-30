// No Android writes: group preview through both clients, then reject a stale group.
const {main,guard,serial}=require("./tasks-lab.cjs");
const assert=require("node:assert/strict");
const {spawnSync}=require("node:child_process");
const exe=process.env.TRIM_COVERAGE_EXE;
const base={serial,user:0,package:"com.android.egg",additionalPackages:["com.android.dreams.basic"],preset:"background",action:"preview"};
function cli(args,status=0){
  guard();
  const r=spawnSync(exe,["--call","privacy_profile",JSON.stringify(args),"--allow-tools","privacy_profile","--access",status?"full":"inspect"],{encoding:"utf8",timeout:90000});
  assert.equal(r.status,status,r.stderr+" "+r.stdout.slice(0,200));
  return JSON.parse(r.stdout);
}
async function test(){
  const plan=cli(base);
  assert(plan.plans.length===2 && !plan.verified && /^[0-9a-f]{64}$/.test(plan.digest));
  const invalid={...base,action:"apply",digest:"0".repeat(64)};
  assert.match(cli(invalid,1),/group changed/);
  await main({names:["privacy_profile"],async session({rpc,status}){
    for(const args of [base,invalid]){
      guard();
      const result=await rpc("tools/call",{name:"privacy_profile",arguments:args});
      const v=JSON.parse(result.content[0].text);
      if(args===base){assert(!result.isError);assert.deepEqual(v,plan);}
      else{assert(result.isError);assert.match(v,/group changed/);}
      assert(!(await status()).awaitingConfirmation);
    }
  }});
  assert.deepEqual(cli(base),plan);
  console.log("PASS identical group preview, stale digest refused and unchanged plans");
}
test().catch(e=>{console.error(e);process.exitCode=1;});
