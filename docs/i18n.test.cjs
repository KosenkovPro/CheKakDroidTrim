const {test} = require("node:test");
const assert = require("node:assert/strict");
const vm = require("node:vm");
const fs = require("node:fs");
const code = name => fs.readFileSync(require.resolve("../ui/"+name+".js"),"utf8");
const {languages,translations,systemLanguage,openPreferences} = vm.runInNewContext(
  ["i18n","translations","preferences"].map(code).join("\n")+
  "\n;({languages,translations,systemLanguage,openPreferences})");
test("Automatic language, Chinese scripts and unavailable locales",()=>{
  for (const [locale,expected] of [
    ["zh","zh-Hans"],["zh_CN","zh-Hans"],["zh-SG","zh-Hans"],
    ["zh-TW","zh-Hant"],["zh-HK","zh-Hant"],["zh-MO","zh-Hant"],
    ["zh-Hant-CN","zh-Hant"],["zh-Hans-HK","zh-Hans"],
    ["pt-BR","pt"],["es-419","es"],["ru_RU","ru"],["de-CH","de"],
    ["en-GB","en"],["sv-SE","en"],["","en"],[null,"en"],["!","en"],
  ]) assert.equal(systemLanguage(locale),expected,locale);
});
test("UI locales match settings in MCP and CLI with no markup or ambiguous actions",()=>{
  const keys=require("../mcp-tools.json").find(t=>t.name==="settings").inputSchema.properties.key.enum;
  assert.deepEqual(keys.filter(k=>k.startsWith("language.")),Object.keys(languages).map(c=>"language."+c));
  const baseline = Object.keys(translations["zh-Hans"]).sort();
  assert(baseline.length>=1100);
  for (const code of Object.keys(languages).filter(c=>!["ru","en"].includes(c))) {
    const table=translations[code];
    assert.deepEqual(Object.keys(table).sort(),baseline);
    for(const [key,value] of Object.entries(table)){
      assert(value.trim(),code+" "+key);
      assert(!/[<>]/.test(value.replaceAll("<br>","")),key);
      assert.equal(value.split("<br>").length,key.split("<br>").length);
    }
    const actions=["Remove","Restore","Disable","Cancel","Next","Back","Confirm","Erase data","Back up and disable"];
    assert.equal(new Set(actions.map(k=>table[k])).size,actions.length,code);
    for(const k of actions)assert.notEqual(table[k],k,code+" "+k);
  }
  assert.equal(translations["zh-Hans"].Settings,"设置");
  assert.equal(translations["zh-Hant"].Settings,"設定");
});
test("Preferences reject corrupt language values",()=>{
  for(const locale of ["zh-Hant", "pl", "constructor","__proto__",["en"],null]) {
    const storage={getItem:()=>JSON.stringify({locale}),setItem(){}};
    assert.equal(openPreferences(()=>storage).pref.locale,["zh-Hant","pl"].includes(locale)?locale:undefined);
  }
});
