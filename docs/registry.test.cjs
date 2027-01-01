const {test}=require("node:test");
const assert=require("node:assert/strict");
const db=require("../knowledge/privacy.json");
const ctx={privacyRegistry:db,stale:false,d:null,user:null,pref:{locale:"zh-Hans"}};
const search=require("node:vm").runInNewContext(require("node:fs").readFileSync(require.resolve("../ui/registry.js"),"utf8")+
  "\nprivacyRegistry=db;registrySearch", {...ctx,db});
test("Separate publisher links, dated claims and observed evidence",()=>{
  assert.deepEqual({...search().counts},{studied:30,related:12,unknown:0});
  assert.equal(search({topic:"clients"}).matched,8);
  assert.equal(search({kind:"observed"}).matched,3);
  assert.equal(search({kind:"declared",topic:"clients"}).matched,0);
  assert.equal(search({query:"seller"}).items[0].history.length,0);
  assert.equal(search({query:"seller"}).items[0].siblings.some(s=>s.studied&&s.name==="Ozon"),true);
  assert.equal(search({query:"ru.yandex.taxi"}).items[0].history.at(-1).text,db.findings.go.zh);
  assert.throws(()=>search({language:"bad"}));
  assert.throws(()=>search({kind:"invalid"}));
});
test("Only installed packages of the requested live profile, no claims about this build",()=>{
  const scan={serial:"emulator-5584",meta:{versions:{0:{"ru.ozon.app.android":7}}}};
  const profile={id:0,issues:[],rows:{"ru.ozon.app.android":"Disabled","ru.ozon.seller_app":"Enabled","test.app":"Enabled","ru.vk.store":"Uninstalled"}};
  const args={serial:scan.serial,user:0};
  const result=search(args,db,scan,profile);
  assert.deepEqual({...result.counts},{studied:1,related:1,unknown:1});
  assert.equal(result.items[0].versionCode,7);
  assert(result.items.every(x=>!x.buildVerified));
  for (const bad of [{user:10},{serial:"other"},{user:undefined}])
    assert.throws(()=>search({...args,...bad},db,scan,profile));
  assert.throws(()=>search(args,db,scan,{...profile,cached:true}));
});
