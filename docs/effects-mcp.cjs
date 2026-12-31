// Compare the actual MCP response to the CLI audit of the same installed APK.
const {main,guard,serial}=require("./tasks-lab.cjs");
const assert=require("node:assert/strict");
const fs=require("node:fs");
main({names:["dex_compare","dex_methods"],async session({rpc}){
  for(const name of ["recordInvalidation","constructor","BasicText-RWo7tUw","Text--4IGK_g"]){
    guard();
    const cli=JSON.parse(fs.readFileSync("target/effects-audit/"+name+".json","utf8"));
    const base={user:0,serial,package:"com.android.egg"};
    const r=await rpc("tools/call",{name:"dex_compare",arguments:{...base,dex:cli.dex,
      descriptor:cli.descriptor,run:cli.run,engines:true}});
    assert(!r.isError,r.content[0].text.slice(0,200));
    const v=JSON.parse(r.content[0].text);
    for(const key of ["descriptor","dex","parameterBindings","parameterBase","effects","jadxRetry","smali","allocationThrows","controlFlow","run"])
      assert.deepEqual(v[key],cli[key],key);
    assert(v.reconstruction?.source && !v.reconstruction.verified);
    assert.equal(v.reconstruction.format,cli.reconstruction.format);
    const engine=v.reconstruction.engine;
    assert(v.alternatives[engine].landmarks.calls>0);
    assert.deepEqual(v.alternatives[engine].landmarks,cli.alternatives[engine].landmarks);
    console.log("PASS",name,v.effects.events.length,JSON.stringify(v.alternatives[engine].landmarks));
  }
}}).catch(e=>{console.error(e);process.exitCode=1});
