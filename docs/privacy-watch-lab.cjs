const {main,guard,serial}=require("./tasks-lab.cjs");
const assert=require("node:assert/strict");
const {execFileSync}=require("node:child_process");
const name="privacy_watch", args={serial,user:0,package:"com.android.camera2",seconds:10,language:"ru"};
const shell=(...parts)=>execFileSync("adb",["-s",serial,"shell",...parts],{encoding:"utf8",timeout:10000}).trim();
async function run(){
  await main({names:[name],async session({rpc,status,pause,notifyCancel,lastId}){
    assert.equal((await status()).policy,"read");
    const call=(overrides)=>rpc("tools/call",{name,arguments:{...args,...overrides}});
    for(const bad of [{seconds:4},{seconds:1801},{package:"bad;exit"},{package:"com.android.settings"}]){
      const r=await call(bad).catch(e=>{if(!e.message.includes("-32602"))throw e;return {isError:true}});
      assert(r.isError);
      console.log("PASS rejected",bad);
    }
    guard();
    shell("input","keyevent","KEYCODE_HOME");
    const active=call({});
    await pause(3500);
    guard();
    shell("am","start","-n","com.android.camera2/com.android.camera.CameraActivity");
    await pause(3200);
    console.log(shell("cmd","appops","get","--user","0",args.package,"CAMERA"));
    const r=await active;
    guard();
    shell("input","keyevent","KEYCODE_HOME");
    assert(!r.isError,r.content[0].text.slice(0,200));
    const data=JSON.parse(r.content[0].text);
    console.log(data.events,data.traffic,data.appOpsSamples,data.unparsed);
    assert(data.events.some(e=>e.op==="CAMERA"&&e.kind==="access"&&e.sampleMs>0));
    assert(data.timeline.length>=3&&data.traffic);
    assert.equal(data.language,"ru");
    console.log("PASS MCP camera");
    const cancel=call({seconds:60}).catch(e=>e);
    const id=lastId();
    await pause(2200);
    notifyCancel(id);
    const result=await cancel;
    assert(result instanceof Error||result.isError);
    assert.equal((await status()).policy,"read");
    console.log("PASS cancellation");
  }});
  guard();
  for(const pkg of ["com.android.egg","com.android.vending"]){
    const out=execFileSync(process.env.TRIM_COVERAGE_EXE,["--call",name,JSON.stringify({...args,package:pkg,seconds:5,language:"zh"}),"--access","inspect","--allow-tools",name],
      {encoding:"utf8",timeout:90000,maxBuffer:16000000});
    const data=JSON.parse(out);
    assert.equal(data.package,pkg);
    assert.equal(data.language,"zh");
    assert(data.appOpsSamples>=2&&data.timeline.at(-1).sampleMs>=5000);
    assert.equal(data.payloadInspected,false);
    console.log("PASS CLI",pkg,data.traffic,data.events.length);
  }
}
run().catch(e=>{console.error(e);process.exitCode=1;});
