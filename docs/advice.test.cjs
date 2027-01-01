const {test}=require("node:test");
const assert=require("node:assert/strict");
const vm=require("node:vm");
const fs=require("node:fs");
const ctx=vm.createContext({});
vm.runInContext(fs.readFileSync(require.resolve("../ui/advice.js"),"utf8"),ctx);
const base={p:"app",s:"Enabled",risk:"Recommended",a:[{}]};
const evidence={complete:true,linked:[],description:{text:"Known"}};
test("Each exclusion prevents a positive suggestion, including optional packages",()=>{
  for (const [row,extra,expected] of [
    [{},{role:"home"},"keep"],[{},{linked:["app.b"]},"keep"],
    [{risk:"Conflict"},{},"keep"],[{unsafe:true},{},"keep"],
    [{},{complete:false},"unknown"],[{s:"Disabled"},{},"inactive"],
    [{},{vendor:true},"check"],[{risk:"Advanced"},{},"check"],
  ]) {
    for(const id of ["app","com.android.egg"]) {
      const result=ctx.advise({...base,p:id,...row},{...evidence,impact:id==="app"?null:"Game",...extra});
      assert.equal(result.review,false,id);
      assert.equal(result.decision,expected);
    }
  }
  assert(ctx.advise(base,evidence).review);
  assert(!ctx.advise(base,{...evidence,description:null}).review);
  const local={...base,p:"com.android.egg",risk:"Unlisted",a:[]};
  const known={...evidence,description:null,impact:"Game"};
  assert(ctx.advise(local,known).review);
  assert(!ctx.advise({...local,p:"com.android.egg.clone"},known).review);
  assert(!ctx.advise({...local,a:[{}],risk:"Advanced"},known).review);
});
test("Both catalog directions are merged and scoped to the current profile",()=>{
  const catalogs=[{data:{a:{neededBy:["a","b","b"]},b:{dependencies:["a"]},c:{dependencies:["a"]}}}];
  const get=rows=>[...ctx.enabledConsumers("a",catalogs,{rows})];
  assert.deepEqual(get({a:"Enabled",b:"Enabled",c:"Enabled"}),["b","c"]);
  assert.deepEqual(get({b:"Disabled",c:"Enabled"}),["c"]);
  assert.deepEqual([...ctx.enabledConsumers("a",[],{rows:{b:"Enabled"}})],[]);
});
test("A matching translation outranks generic text and records its source",()=>{
  const entries=[{description:"Raw",source:"one"},{description:{zh:"中文",en:"English"},source:"two"}];
  assert.equal(ctx.packageDescription(entries,"zh-Hant").text,"中文");
  assert.equal(ctx.packageDescription(entries,"es").source,"two");
  assert.equal(ctx.packageDescription([{description:"  "}],"ru"),null);
  assert.equal(ctx.packageDescription([{description:"a".repeat(3000)}],"en").text.length,2000);
});
