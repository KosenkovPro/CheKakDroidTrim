// Run only on a fresh, read-only Api36 AVD. Never replace an existing package.
const {main,guard,serial}=require("./tasks-lab.cjs");
const {execFileSync}=require("node:child_process");
const assert=require("node:assert/strict");
const token=()=>require("node:crypto").randomBytes(8).toString("hex");
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const output=(file,...args)=>execFileSync(file,args,{timeout:120000,encoding:"utf8"}).trim();
const adb=(...args)=>{guard();return output("adb","-s",serial,...args)};
const shell=(...args)=>adb("shell",...args);
const serviceQueries=["client SHARED","client SOLE","client SOLE optional","alpha BACK"]
  .map(s=>s.replace(/^(\w+) (\w+)/,"lab.trim.$1 lab.trim.$2"));
const name="profile_dependencies", alpha="lab.trim.alpha", beta="lab.trim.beta";
async function compare(exclude) {
  guard();
  const args={serial,user:0,serviceQueries,exclude};
  const v=JSON.parse(output(process.env.TRIM_COVERAGE_EXE,"--call",name,JSON.stringify(args),"--access","inspect"));
  await main({names:[name], async session({rpc}){
    const r=await rpc("tools/call",{name,arguments:args});
    assert(!r.isError,r.content[0].text);
    assert.deepEqual(JSON.parse(r.content[0].text),v);
  }});
  return v.rows;
}
async function invoke(rows) {
  for(const row of rows) {
    if(row.status==="inactive")continue;
    const id=token();
    shell("am","start","--user","0","-W","-n",row.consumer+"/lab.trim.ServiceFixture",
      "--es","query",row.action,"--es","token",id,"--ez","optional",String(row.optional));
    let found;
    for(let i=0;i<15 && !found;i++) {
      await sleep(250);
      found=adb("logcat","-d","-t","500","-s","TrimBinding:I").split(/\r?\n/).find(s=>s.includes(id+" "));
    }
    const actual=found?.split(id+" ")[1];
    assert.equal(actual,row.after[0]??(row.optional?"fallback":"missing"),JSON.stringify(row));
    console.log("PASS",row.consumer,row.action,row.status,actual);
  }
}
async function test(){
  assert.equal(process.env.TRIM_DISPOSABLE_SERVICES,serial);
  assert.equal(shell("am","get-current-user"),"0");
  assert.equal(shell("pm","list","packages","-u","lab.trim."),"");
  for(const p of ["client","alpha","beta"])
    assert.match(adb("install","--user","0","target/service-fixtures/"+p+".apk"),/Success/);
  const base=await compare([]);
  assert.deepEqual(base[0].before,[alpha,beta]);
  assert(base[1].cycleBefore && base[3].cycleBefore);
  await invoke(base);
  const first=await compare([alpha]);
  const both=await compare([alpha,beta]);
  assert.deepEqual(first.map(r=>r.status),["alternative","lost","optionalLoss","inactive"]);
  assert(!first.some(r=>r.cycleAfter));
  const changed=[];
  try {
    for(const [p,plan] of [[alpha,first],[beta,both]]) {
      shell("pm","disable-user","--user","0",p);
      changed.push(p);
      await invoke(plan);
      const live=await compare([]);
      assert.deepEqual(live.slice(0,3).map(r=>r.before),plan.slice(0,3).map(r=>r.after));
    }
  } finally {
    for(const p of changed.reverse())shell("pm","enable","--user","0",p);
  }
  assert.deepEqual(await compare([]),base);
  await invoke(base);
  console.log("PASS CLI/MCP, fallback, cycle and Binder recovery");
}
test().catch(e=>{console.error(e);process.exitCode=1});
