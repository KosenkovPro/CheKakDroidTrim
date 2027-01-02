const {test}=require("node:test");
const assert=require("node:assert/strict");
const db=require("../knowledge/privacy.json");
const ctx={privacyRegistry:db,stale:false,d:null,user:null,pref:{locale:"zh-Hans"}};
const search=require("node:vm").runInNewContext(require("node:fs").readFileSync(require.resolve("../ui/registry.js"),"utf8")+
  "\nprivacyRegistry=db;registrySearch", {...ctx,db});
test("Separate publisher links, dated claims and observed evidence",()=>{
  assert.deepEqual({...search().counts},{studied:288,related:12,unknown:0});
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
test("Static topics need combined indicators and do not inherit claims",()=>{
  const summary=require("node:vm").runInNewContext(require("node:fs").readFileSync(require.resolve("../ui/privacy-scan.js"),"utf8")+"\nprivacySummary");
  const raw={package:"ru.ozon.app.android",parts:[{manifest:{signals:[["vpnQuery","VpnService"]]},dex:[{signals:[["transport","hasTransport"]]}]}]};
  const app=search({package:raw.package}).items[0];
  const initial=summary(raw,"ru",app,db.version);
  assert.equal(initial.comparison.sharedTopics.length,0);
  assert(initial.comparison.historicalOnly.includes("clients"));
  raw.parts[0].dex[0].signals.push(["services","queryIntentServices"],["inventory","getInstalledPackages"]);
  const report=summary(raw,"en",app,db.version);
  assert.equal(report.runtimeVerified,false);
  assert.equal(report.comparison.buildVerified,false);
  assert(report.comparison.sharedTopics.includes("clients"));
  assert(report.comparison.localOnly.includes("inventory"));
  const sibling=search({query:"seller"}).items[0];
  const other=summary({...raw,package:sibling.package},"zh",sibling,db.version);
  assert.equal(other.comparison.sharedTopics.length,0);
  assert.equal(other.comparison.status,"related");
  assert.match(other.limits,/代码/);
});
test("Joint evidence distinguishes operating system events, references and third-party claims",()=>{
  const obs=require("node:vm").runInNewContext(require("node:fs").readFileSync(require.resolve("../ui/privacy-scan.js"),"utf8")+"\n;({combinedEvidence,compareObservations})");
  const live={package:"org.example",serial:"avd",user:0,generation:1,versionCode:"12",uid:10001,
    timeline:[{sampleMs:0},{sampleMs:1000}],appOpsSamples:2,traffic:{rxBytes:100,txBytes:50},
    events:[{op:"CAMERA",kind:"rejection"},{op:"READ_CONTACTS",kind:"access"}]};
  const scan={package:live.package,signals:[{id:"vpnMarker"}],comparison:{
    sharedTopics:[],localOnly:[],history:[{topic:"vpn",kind:"observed",author:"researcher"}]}};
  const joint=obs.combinedEvidence(live,scan);
  assert.equal(joint.transmissionVerified,false);
  assert.equal(joint.registryBuildVerified,false);
  assert.equal(joint.topics.find(x=>x.id==="vpn").operations.length,0);
  assert.equal(joint.topics.find(x=>x.id==="camera").attention,"context");
  assert.equal(joint.topics.find(x=>x.id==="contacts").attention,"review");
  assert.throws(()=>obs.combinedEvidence(live,{...scan,package:"other"}));
  for(const key of ["serial","generation","user","package","device"])
    assert.throws(()=>obs.compareObservations(live,{...live,[key]:"wrong"}));
  const result=obs.compareObservations(live,{...live,versionCode:"13",events:[],traffic:null});
  assert(result.comparison.versionChanged);
  assert(result.comparison.incomplete);
  assert.equal(result.comparison.onlyBefore.length,2);
  assert.equal(result.comparison.bytesPerSecond[0].rxBytes,100);
  assert.equal(result.comparison.bytesPerSecond[1],null);
});

test("Category, historical build, correction and publisher reply",()=>{
  const data=structuredClone(db);
  const a=data.apps.find(a=>a.package==="com.kms.free");
  assert.equal(search({category:"security",kind:"declared"}).matched,2);
  assert.throws(()=>search({category:"__proto__"}));
  for(const kind of ["correction","reply"]){
    data.findings[kind]={...data.findings[a.history[0].finding],kind};
    a.history.push({finding:kind,reviewedVersion:"example"});
    const result=search({kind},data);
    assert.equal(result.matched,1);
    assert.equal(result.items[0].history.at(-1).reviewedVersion,"example");
  }
});

test("Static manifest records are searchable without claiming a local build match",()=>{
  const results=search({query:"query_all_packages",kind:"static",topic:"inventory",language:"zh"});
  assert.equal(results.matched,252);
  const known=new Set(db.apps.map(x=>x.package));
  assert.equal(known.size,300);
  for(const entry of results.items){
    assert.equal(entry.buildVerified,false);
    assert.match(entry.apkSha256,/^[a-f0-9]{64}$/);
    assert.match(entry.signerSha256,/^[a-f0-9]{64}$/);
    assert.match(entry.history[0].text,/QUERY_ALL_PACKAGES/);
    assert(entry.reviewedVersion);
    assert.equal(entry.history[0].url,"https://f-droid.org/packages/"+entry.package+"/");
  }
  const sample=results.items[0];
  assert.equal(search({query:sample.apkSha256.toUpperCase()}).items[0].package,sample.package);
  for(const query of [sample.signerSha256,sample.reviewedVersion]){
    assert(search({query}).items.some(e=>e.package===sample.package));
  }
  assert.equal(search({query:"QUERY_ALL_PACKAGES",kind:"observed"}).matched,0);
});
