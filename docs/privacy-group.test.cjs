const test = require("node:test");
const assert = require("node:assert/strict");
const group = require("../ui/privacy-group.js");
const args = {serial:"avd", user:0, package:"a",additionalPackages:["b","c"],
  action:"preview",preset:"background"};
function lab(options={}) {
  const writes = [];
  let stopped = false;
  const io = {
    check(){if(stopped)throw "cancelled";},
    resolve:p=>p,
    hash:s=>require("node:crypto").createHash("sha256").update(s).digest("hex"),
    confirm:()=>!options.reject,
    run(r,digest) {
      const p=r.package;
      const identity={uid:p, generation:r.rollback&&options.changed===p?1:0};
      const plan={profile:r.user,package:p,preset:r.preset,policy:"advanced",
        digest:p+r.rollback,verified:!!digest,identity,rollback:r.rollback,
        from:r.rollback?"ignore":"allow",to:r.rollback?"allow":"ignore"};
      if(digest){
        assert.equal(digest,plan.digest);
        writes.push((r.rollback?"-":"+")+p);
        if(options.fail===p)throw Error("transport lost");
        stopped=options.cancel===p;
      }
      return plan;
    },
  };
  return {io,writes};
}
async function commit(io,rollback=false) {
  const preview=await group({...args,action:rollback?"preview_rollback":"preview"},io);
  return group({...args,action:rollback?"rollback":"apply",digest:preview.digest},io);
}
test("group requires a matching ordered preview and local consent",async()=>{
  const {io,writes}=lab({reject:true});
  const plan=await group(args,io);
  await assert.rejects(group({...args,additionalPackages:["a"]},io),/Duplicate/);
  await assert.rejects(group({...args,preset:"camera"},io),/background/);
  await assert.rejects(group({...args,action:"apply"},io),/changed/);
  await assert.rejects(group({...args,action:"apply",additionalPackages:["c","b"],digest:plan.digest},io),/changed/);
  await assert.rejects(commit(io),/cancelled/);
  assert.deepEqual(writes,[]);
});
test("partial failure unwinds verified targets only in reverse order",async()=>{
  const {io,writes}=lab({fail:"c"});
  await assert.rejects(commit(io),e=>{
    const report=JSON.parse(e);
    assert.deepEqual(report.restored,["b","a"]);
    return report.uncertain && report.failed==="c";
  });
  assert.deepEqual(writes,["+a","+b","+c","-b","-a"]);
});
test("identity drift, cancellation and failed restoration do not replay writes",async()=>{
  for(const [opts,rollback,expected] of [
    [{changed:"b",fail:"c"},false,["+a","+b","+c","-a"]],
    [{cancel:"a"},false,["+a"]],
    [{fail:"b"},true,["-a","-b"]],
  ]){
    const {io,writes}=lab(opts);
    await assert.rejects(commit(io,rollback),e=>JSON.parse(e).mode==="privacy_group_error");
    assert.deepEqual(writes,expected);
  }
});
test("successful apply and explicit reverse plans verify every row",async()=>{
  const {io,writes}=lab();
  for(const reverse of [false,true]) assert((await commit(io,reverse)).verified);
  assert.deepEqual(writes,["+a","+b","+c","-a","-b","-c"]);
});
