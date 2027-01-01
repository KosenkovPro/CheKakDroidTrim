// Only the internal sections. External links must never be opened by this test.
const { main, guard, serial } = require("./tasks-lab.cjs");
const { execFileSync } = require("node:child_process");
const assert = require("node:assert/strict");
const sections = [
  "apps",
  "snapshots",
  "history",
  "settings",
  "about",
  "center",
];
const views = ["apps_simple","apps_advanced","apps_expert","all_apps","recommendations","disabled","removed"];
const exe = process.env.TRIM_COVERAGE_EXE || "target/lab.exe";

function check(state, tab, page) {
  if (page?.startsWith("apps_")) assert.equal(state.settings.interfaceMode, page.slice(5));
  if (views.slice(3).includes(page)) {
    assert.equal(state.total,state.counts[page]);
    assert.equal(state.risk,page === "recommendations" ? "@review" : "");
    assert.equal(state.state,({disabled:"Disabled",removed:"Uninstalled"})[page] || "");
  }
  assert.equal(state.policy, "read");
  assert.equal(state.tab, tab, sections[tab]);
  assert.equal(state.serial, serial);
  assert.equal(state.profile, 0);
  assert.equal(state.stale, false);
  assert.equal(state.awaitingConfirmation, false);
  assert.deepEqual(state.selected, []);
}

async function run() {
  await main({
    names: ["navigate","settings"],
    async session({ rpc, status }) {
      for (const [tab, page] of [...sections,...views].entries()) {
        guard();
        const reply = await rpc("tools/call", {
          name: "navigate",
          arguments: { page },
        });
        assert.equal(reply.isError, false, page);
        check(JSON.parse(reply.content[0].text), tab < sections.length ? tab : 0, page);
        check(await status(), tab < sections.length ? tab : 0, page.startsWith('apps_') ? page : undefined);
      }
      const languages = (await status()).settings.languages;
      assert.equal(languages.length,13);
      for (const [key,value,language] of [...languages.map(code=>["language."+code,true,code]),["en",false,"ru"],["en",true,"en"],["autoLanguage",true,"auto"]]) {
        guard();
        const reply = await rpc("tools/call",{name:"settings",arguments:{key,value}});
        assert.equal(reply.isError,false);
        assert.equal((await status()).settings.language,language);
      }
      console.log("PASS MCP 13 pages, follow-up status and language choices");
    },
  });
  for (const [tab, page] of [...sections,...views].entries()) {
    guard();
    const output = execFileSync(
      exe,
      [
        "--call",
        "navigate",
        JSON.stringify({ page }),
        "--allow-tools",
        "navigate",
      ],
      { encoding: "utf8", timeout: 90000 },
    );
    const state = JSON.parse(output);
    check(state, tab < sections.length ? tab : 0, page);
    if (page === "all_apps") assert.equal(state.settings.interfaceMode, "expert");
    console.log("PASS CLI", page);
  }
  for (const [tool,args,language] of [
    ...["ru","en","zh-Hans","zh-Hant","es","de","fr","pt","it","ja","ko","tr","pl"].map(code=>["settings",{key:"language."+code,value:true},code]),
    ["settings",{key:"language.zh-Hant",value:true},"zh-Hant"],["status",{},"zh-Hant"],
    ["settings",{key:"en",value:false},"ru"],["status",{},"ru"],
    ["settings",{key:"autoLanguage",value:true},"auto"],["navigate",{page:"apps_simple"},"auto"]
  ]) {
    guard();
    const result = JSON.parse(execFileSync(exe,["--call",tool,JSON.stringify(args),"--allow-tools",tool],
      {encoding:"utf8",timeout:90000}));
    assert.equal(result.settings.language,language);
    console.log("PASS CLI locale",language);
    assert.equal(result.policy,"read");
  }
  console.log("PASS CLI language persistence, reset to automatic and simple");
}

run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
