const {main,guard,serial}=require("./tasks-lab.cjs");
const assert=require("node:assert/strict");
const {execFileSync}=require("node:child_process");
const name="privacy_registry", calls=[];
async function run(){
  await main({names:[name],async session({rpc,status}){
    assert.equal((await status()).policy,"read");
    const fd=require("../knowledge/privacy.json").apps.find(a=>a.package==="org.fdroid.fdroid");
    for(const args of [{language:"ru"},{kind:"related",language:"zh"},{topic:"clients",language:"en"},
      {query:"QUERY_ALL_PACKAGES",kind:"static",topic:"inventory",language:"zh"},
      {query:fd.apkSha256.toUpperCase(),language:"ru"},{query:fd.signerSha256,language:"en"},
      {query:fd.reviewedVersion,language:"ru"},{serial,user:0}]){
      guard();
      const r=await rpc("tools/call",{name,arguments:args});
      assert(!r.isError,r.content[0].text.slice(0,200));
      const data=JSON.parse(r.content[0].text);
      if(args.serial){
        const pm=execFileSync("adb",["-s",serial,"shell","pm","list","packages","--show-versioncode","--user","0"],{encoding:"utf8"});
        const versions=new Map([...pm.matchAll(/package:(\S+) versionCode:(\d+)/g)].map(([,id,v])=>[id,v]));
        assert(data.total>50 && data.items.every(x=>!x.buildVerified));
        assert.equal(data.total,versions.size);
        for(const row of data.items)assert.equal(row.versionCode,versions.get(row.package),row.package);
      }
      else assert.equal(data.total,require("../knowledge/privacy.json").apps.length);
      if(args.query==="QUERY_ALL_PACKAGES"){
        assert.equal(data.matched,252);
        assert(data.items.every(item=>!item.buildVerified&&item.history.some(h=>h.text.includes(args.query))));
      }else if(args.query){
        const match=data.items.find(x=>x.package===fd.package);
        assert.equal(match.apkSha256,fd.apkSha256);
        assert.equal(match.buildVerified,false);
      }
      calls.push([args,data]);
    }
  }});
  for(const [args,data] of calls){
    guard();
    const out=execFileSync(process.env.TRIM_COVERAGE_EXE,["--call",name,JSON.stringify(args),"--access","inspect","--allow-tools",name],
      {encoding:"utf8",timeout:90000,maxBuffer:16000000});
    assert.deepEqual(JSON.parse(out),data);
    console.log("PASS CLI/MCP",args,data.matched);
  }
}
run().catch(e=>{console.error(e);process.exitCode=1;});
