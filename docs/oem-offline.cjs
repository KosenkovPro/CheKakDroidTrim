// No Android access. Exercise the native request path using only the catalog's own keys.
const assert = require("node:assert/strict");
const {spawn,execFileSync}=require("node:child_process");
const {createInterface}=require("node:readline");
const app=process.env.TRIM_COVERAGE_EXE || "target/release/CheKakDroidTrim.exe";
const env={SystemRoot:process.env.SystemRoot, PATH:""};
const server=spawn(app,["--mcp","--allow-tools","oem_catalog"],{env,stdio:["pipe","pipe","inherit"]});
const lines=createInterface({input:server.stdout})[Symbol.asyncIterator]();
let seq=0;
function send(data){ server.stdin.write(JSON.stringify({jsonrpc:"2.0",...data})+"\n"); }
async function rpc(method,params){
  send({method,params,id:++seq});
  const message=JSON.parse((await lines.next()).value);
  assert.equal(message.id,seq);
  assert(!message.error,JSON.stringify(message.error));
  return message.result;
}
async function call(args){
  const v=await rpc("tools/call",{name:"oem_catalog",arguments:args});
  assert.equal(v.isError,false,v.content[0].text.slice(0,100));
  return JSON.parse(v.content[0].text);
}
async function run(){
  await rpc("initialize",{protocolVersion:"2025-11-25",capabilities:{},clientInfo:{name:"oem",version:"2"}});
  send({method:"notifications/initialized"});
  const catalog=await call({});
  const {identityKeys:keys,families}=catalog;
  assert(families.length>=35);
  let single=0,conflicts=0;
  for (const [i,f] of families.entries()){
    for(const key of keys){
      const sample=key+"="+f.brands[0];
      const data=await call({sample});
      assert.equal(data.simulation.family,f.family,sample);
      if(key===keys[0]){
        const v=execFileSync(app,["--call","oem_catalog",JSON.stringify({sample})],{env,encoding:"utf8",timeout:10000});
        assert.deepEqual(JSON.parse(v),data);
      }
      single++;
      for(const other of keys){
        if(key===other)continue;
        for(const offset of [1,2]){
          const pair=sample+"\n"+other+"="+families[(i+offset)%families.length].brands[0];
          const {simulation:s}=await call({sample:pair});
          assert(s.simulated && s.conflict && s.family==="Unknown",pair);
          assert.deepEqual(s.prefixes,[]);
          conflicts++;
        }
      }
    }
  }
  console.log("PASS",families.length,"CLI/MCP matches,",single,"single-brand and",conflicts,"conflicting offline samples");
}
const timer=setTimeout(()=>server.kill(),180000);
run().catch(e=>{console.error(e);process.exitCode=1;}).finally(()=>{clearTimeout(timer);server.stdin.end();});
