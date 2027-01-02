const { main,guard,serial } = require("./tasks-lab.cjs");
const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const target = {serial,user:0};
const expected = [];
async function run() {
  await main({
    names:["assess_risk","recommend","packages","details","knowledge"],
    async session({rpc,status}) {
      assert.equal((await status()).policy,"read");
      async function tool(name,args,compare=false) {
        guard();
        const response=await rpc("tools/call",{name,arguments:args});
        assert.equal(response.isError,false,response.content[0].text.slice(0,200));
        const result=JSON.parse(response.content[0].text);
        if(compare)expected.push({name,args,result});
        return result;
      }
      const all = await tool("assess_risk",target,true);
      assert(all.length>50);
      let count=0;
      for(const decision of ["review","keep","check","unknown","inactive"]) {
        const group=await tool("packages",{risk:"@"+decision,limit:500});
        assert.equal(group.total,all.filter(x=>x.decision===decision).length);
        assert(group.items.every(x=>x.decision===decision));
        count+=group.total;
        console.log("PASS",decision,group.total);
      }
      assert.equal(count,all.length);
      const review=await tool("recommend",target,true);
      assert.deepEqual(review.map(x=>x.package).sort(),all.filter(x=>x.review).map(x=>x.package).sort());
      assert(review.every(x=>x.description && !x.role && !x.linked.length && x.state==="Enabled"));
      console.log("Review:",review.map(x=>x.package));
      const unused=["payments","auto","watch","assistant","printing","family","cloud","work"];
      for(const preset of ["cautious","standard","privacy","battery","child","gaming","custom"]){
        const args={...target,preset,unused,...(preset==="custom"?{packages:["com.android.egg","com.android.settings"]}:{})};
        const items=await tool("recommend",args,true);
        assert(items.every(x=>x.state==="Enabled"&&x.review&&!x.role&&!x.linked.length));
        if(preset==="custom")assert(items.every(x=>x.package==="com.android.egg"));
        console.log("PASS preset",preset,items.length);
      }
      await tool("packages",{risk:""});
      const protectedApp=all.find(x=>x.package==="com.android.settings");
      assert.equal(protectedApp.decision,"keep");
      const added=all.find(x=>x.knowledge?.updated==="2027-01-01");
      assert(added && added.impact && added.description.text);
      const details=await tool("details",{package:added.package},true);
      assert.deepEqual(details.assessment,added);
      console.log("PASS",added.package,added.knowledge.version);
      assert.equal((await status()).policy,"read");
    }
  });
  for (const {name,args,result} of expected) {
    guard();
    const response=execFileSync(process.env.TRIM_COVERAGE_EXE,
      ["--call",name,JSON.stringify(args),"--allow-tools",name],
      {encoding:"utf8",timeout:90000,maxBuffer:16000000});
    assert.deepEqual(JSON.parse(response),result);
    console.log("PASS CLI/MCP",name);
  }
}
run().catch(e=>{console.error(e);process.exitCode=1;});
