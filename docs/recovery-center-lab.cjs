const {main,guard,serial}=require("./tasks-lab.cjs");
const assert=require("node:assert/strict");
const {execFileSync}=require("node:child_process");
const target={serial,user:0};
const tests=[
 ["rollback",{...target,action:"list",recoveryCenter:true}],
 ["safe_apply",{...target,packages:["com.android.egg"],wizard:true,preview:true,once:true,to:"Disabled",trialDays:3}]
];
async function run(){
 const results=[];
 await main({names:tests.map(([name])=>name),async session({rpc,status}){
   assert.equal((await status()).policy,"read");
   for(const [name,args] of tests){
     guard();
     const reply=await rpc("tools/call",{name,arguments:args});
     assert(!reply.isError,reply.content[0].text.slice(0,200));
     results.push(JSON.parse(reply.content[0].text));
   }
 }});
 assert.equal(results[0].includesAppData,false);
 assert.equal(results[0].serial,serial);
 assert.equal(results[1].trialDays,3);
 assert.equal(results[1].once,true);
 for(const [i,[name,args]] of tests.entries()){
   guard();
   const raw=execFileSync(process.env.TRIM_COVERAGE_EXE,["--call",name,JSON.stringify(args),"--allow-tools",name,...(i?[]:["--access","inspect"])],{encoding:"utf8",timeout:120000});
   assert.deepEqual(JSON.parse(raw),results[i]);
 }
 console.log("PASS CLI and MCP recovery history and trial preview on emulator");
}
run().catch(e=>{console.error(e);process.exitCode=1;});
