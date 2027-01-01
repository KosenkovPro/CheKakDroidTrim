const {main,guard,serial}=require("./tasks-lab.cjs");
const assert=require("node:assert/strict");
const {execFileSync}=require("node:child_process");
const name="privacy_scan", calls=[];
async function run(){
  await main({names:[name],async session({rpc,status}){
    assert.equal((await status()).policy,"read");
    for(const [pkg,language] of [["com.android.egg","ru"],["store.chekak.translator.debug.test","zh"],["com.android.settings","en"],["com.android.vending","en"]]){
      guard();
      const args={serial,user:0,package:pkg,language};
      const r=await rpc("tools/call",{name,arguments:args});
      assert(!r.isError,r.content[0].text.slice(0,200));
      const data=JSON.parse(r.content[0].text);
      assert.equal(data.package,pkg);
      assert.equal(data.runtimeVerified,false);
      assert.equal(data.language,language);
      assert.equal(data.comparison.buildVerified,false);
      const shell=(...parts)=>execFileSync("adb",["-s",serial,"shell",...parts],{encoding:"utf8"}).trim();
      const files=shell("pm","path","--user","0",pkg).split(/\r?\n/).map(x=>x.slice(8));
      const hashes=files.map(file=>shell("sha256sum",file).split(" ")[0]);
      assert.deepEqual(data.parts.map(p=>p.sha256).sort(),hashes.sort());
      assert.equal(data.dexCount,data.parts.reduce((n,p)=>n+p.dex.length,0));
      console.log("PASS MCP",pkg,data.parts.length,data.dexCount,data.signals.map(x=>x.id).join(","));
      calls.push([args,data]);
    }
    const invalid=await rpc("tools/call",{name,arguments:{serial,user:0,package:"demo;exit"}});
    assert(invalid.isError);
  }});
  for(const [args,data] of calls){
    guard();
    const out=execFileSync(process.env.TRIM_COVERAGE_EXE,["--call",name,JSON.stringify(args),"--access","inspect","--allow-tools",name],
      {encoding:"utf8",timeout:120000,maxBuffer:16000000});
    assert.deepEqual(JSON.parse(out),data);
    console.log("PASS CLI/MCP",args.package);
  }
}
run().catch(e=>{console.error(e);process.exitCode=1;});
