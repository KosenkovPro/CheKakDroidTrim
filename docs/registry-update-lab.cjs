const {main,guard}=require("./tasks-lab.cjs");
const assert=require("node:assert/strict");
const {execFileSync}=require("node:child_process");
const exe=process.env.TRIM_COVERAGE_EXE;
const tests=[
  ["knowledge_update",{registry:true,action:"status"}],
  ["privacy_registry",{category:"security",kind:"declared",language:"ru"}],
  ["privacy_registry",{category:"stores",language:"en"}]
];
async function run(){
  const results=[];
  await main({names:["privacy_registry","knowledge_update"],async session({rpc}){
    for(const [name,args] of tests){
      const response=await rpc("tools/call",{name,arguments:args});
      assert(!response.isError,response.content[0].text.slice(0,200));
      results.push(JSON.parse(response.content[0].text));
    }
  }});
  assert.equal(results[0].mode,"registry_update");
  assert.equal(results[1].matched,2);
  assert(results[2].items.some(a=>a.package==="com.aurora.store"));
  for(const [i,[name,args]] of tests.entries()){
    guard();
    const text=execFileSync(exe,["--call",name,JSON.stringify(args),"--access","inspect","--allow-tools",name],{encoding:"utf8",timeout:120000});
    assert.deepEqual(JSON.parse(text),results[i]);
  }
  console.log("PASS registry status, categories and evidence in MCP and CLI");
}
run().catch(e=>{console.error(e);process.exitCode=1;});
