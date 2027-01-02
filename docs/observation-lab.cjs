const {main,guard,serial}=require("./tasks-lab.cjs");
const assert=require("node:assert/strict");
const {execFileSync}=require("node:child_process");
const name="privacy_watch", args={serial,user:0,package:"com.android.egg",language:"ru"};
const exe=process.env.TRIM_COVERAGE_EXE;
function cli(options){
  guard();
  return JSON.parse(execFileSync(exe,["--call",name,JSON.stringify({...args,...options}),"--access","inspect","--allow-tools",name],
    {encoding:"utf8",timeout:120000,maxBuffer:16000000}));
}
async function run(){
  guard();
  let idle,active;
  await main({names:[name],async session({rpc,status,pause}){
    assert.equal((await status()).policy,"read");
    const call=async(options,task)=>{
      const r=await rpc("tools/call",{name,arguments:{...args,...options},...(task?{task:{ttl:120000}}:{})});
      if(task)return r.task.taskId;
      assert(!r.isError,r.content[0].text.slice(0,200));
      return JSON.parse(r.content[0].text);
    };
    const first=await call({seconds:5,includeScan:true,saveSession:true,scenario:"idle",additionalPackages:["com.android.vending"]});
    assert.equal(first.package,args.package);
    assert.equal(first.scan.package,args.package);
    assert.equal(first.evidence.transmissionVerified,false);
    assert.equal(first.additional[0].package,"com.android.vending");
    assert.equal(first.timeline.length,first.additional[0].timeline.length);
    assert.equal(first.additional[0].startedAt,first.startedAt);
    assert(first.versionCode&&first.session&&first.additional[0].session);
    console.log("PASS joint observation + APK",first.versionCode,first.timeline.length);
    idle=first.session;
    // Exercise the WebView heartbeat beyond its 90-second silence limit.
    const seconds=process.argv.includes("--long")?100:5;
    const started=Date.now();
    const taskId=await call({seconds,saveSession:true,scenario:"active"},true);
    const result=await rpc("tasks/result",{taskId});
    assert(!result.isError,result.content[0].text.slice(0,200));
    assert(Date.now()-started>=seconds*1000);
    console.log("PASS tasks/result",seconds,"seconds");
    active=JSON.parse(result.content[0].text).session;
    const history=await call({action:"history"});
    assert(history.sessions.some(x=>x.session===idle));
    assert(history.sessions.some(x=>x.session===active));
    const compared=await call({action:"compare",session:idle,otherSession:active});
    assert.equal(compared.before.scenario,"idle");
    assert.equal(compared.after.scenario,"active");
    assert.equal(compared.comparison.versionChanged,false);
    const show={action:"show",session:active};
    const html=await call({...show,format:"html"});
    assert(html.content.includes(args.package));
    const pdf=await call({...show,format:"pdf"});
    const bytes=Buffer.from(pdf.content,"base64");
    assert.equal(bytes.subarray(0,5).toString(),"%PDF-");
    require("node:fs").writeFileSync("target/observation316.pdf",bytes);
    console.log("PASS HTML and PDF export");
    console.log("PASS task, history and comparison");
    for(const invalid of [{action:"show",session:"../file"},{action:"show",session:first.additional[0].session},{action:"compare",session:idle,otherSession:idle},{additionalPackages:[args.package]}]){
      const r=await rpc("tools/call",{name,arguments:{...args,...invalid}});
      assert(r.isError);
    }
    const long=await call({seconds:1800},true);
    await pause(3000);
    const cancelled=await rpc("tasks/cancel",{taskId:long});
    assert.equal(cancelled.status,"cancelled");
    console.log("PASS invalid scopes and long observation cancellation");
  }});
  const diff=cli({action:"compare",session:idle,otherSession:active});
  assert.equal(diff.before.session,idle);
  assert.equal(diff.after.session,active);
  console.log("PASS CLI reading same measurements");
}
run().catch(e=>{console.error(e);process.exitCode=1;});
