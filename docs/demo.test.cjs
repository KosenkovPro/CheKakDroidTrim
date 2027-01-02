const {test}=require("node:test");
const assert=require("node:assert/strict");
const vm=require("node:vm"),fs=require("node:fs");
const demo=vm.runInNewContext(fs.readFileSync(require.resolve("../ui/demo.js"),"utf8")+"\ndemoLesson",{T:(_,en)=>en,regTitle:()=>"Privacy"});
test("Demonstration is independent of bridge, inventory and persistent settings",()=>{
 const steps=["game","backup","disable","remove"];
 assert.equal(demo({steps}).state,"Disabled");
 assert.equal(demo({steps:[...steps,"cancel"]}).state,"Disabled");
 assert.equal(demo({steps:[...steps,"confirm"]}).state,"Uninstalled");
 const result=demo({steps:[...steps,"confirm","restore"]});
 assert.equal(result.state,"Enabled");
 assert.equal(result.deviceChanges,false);
 assert.equal(demo({steps:["privacy"]}).stage,"privacy");
 for(const steps of [["system","remove"],["confirm"],["game","remove"],["__proto__"],Array(33).fill("reset")])
   assert.throws(()=>demo({steps}));
});
