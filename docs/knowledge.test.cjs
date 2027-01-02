const test = require("node:test");
const assert = require("node:assert/strict");
const vm = require("node:vm");
const fs = require("node:fs");
const data = require("../knowledge/catalog.json");
const read = (path) => fs.readFileSync(require.resolve(path), "utf8");
const ctx = vm.createContext({});
vm.runInContext(read("../ui/catalog-sources.js"),ctx);
vm.runInContext(read("../ui/knowledge.js"), ctx);
ctx.loadKnowledge(data);
const query = (args) => JSON.parse(JSON.stringify(ctx.searchKnowledge(args)));

test("catalog version, provenance, translations and dates", () => {
  assert.equal(data.schema, 1);
  assert.match(data.version, /^\d{4}\.\d{2}\.\d{2}\.[1-9]\d*$/);
  const release = data.version.split(".").slice(0, 3).join("-");
  assert.equal(new Date(release).toISOString().slice(0, 10), release);
  assert.equal(data.sources.project, "knowledge/catalog.json");
  for (const source of [data.sources.original, data.sources.guard])
    assert.match(
      source,
      /^https:\/\/github\.com\/KosenkovPro\/CheKakDroidTrim\/blob\/[0-9a-f]{40}\//,
    );
  const seen = new Set();
  for (const e of data.entries) {
    assert.match(e.package, /^(android|[a-zA-Z]\w*(\.[a-zA-Z]\w*)+)$/);
    assert(!seen.has(e.package), e.package);
    seen.add(e.package);
    assert(["original", "project"].includes(e.source));
    assert(["guard", "editorial"].includes(e.evidence));
    assert.equal(new Date(e.updated).toISOString().slice(0, 10), e.updated);
    assert(e.updated <= release);
    for (const lang of ["ru", "en"]) {
      for (const field of ["name", "impact"]) {
        const value = e[lang][field];
        assert.equal(typeof value, "string");
        assert(value.trim() && value.trim() === value);
      }
    }
    assert.match(e.ru.impact, /[а-яё]/iu);
    assert.match(e.en.impact, /[a-z]/i);
  }
  assert(seen.size >= 44);
});

test("guard entries match every literal in the core critical package list", () => {
  const block = read("../src/guard.rs")
    .split("pub fn critical(")[1]
    .split("pub fn conflict(")[0];
  const expected = [...block.matchAll(/"([^"]+)"/g)].map((m) => m[1]).sort();
  assert(expected.length >= 32);
  const result = query({ detailed: true, evidence: "guard" });
  assert.deepEqual(result.entries.map((e) => e.package).sort(), expected);
  assert(result.entries.every((e) => e.ruleSource === data.sources.guard));
  const other = query({ detailed: true, evidence: "editorial" });
  assert(other.entries.every((e) => e.ruleSource === null));
  assert.equal(
    result.entries.length + other.entries.length,
    data.entries.length,
  );
});

test("legacy shape, bilingual queries and evidence filters", () => {
  assert.deepEqual(query({ query: "ПАСХАЛЬНОЕ" }), [
    [
      "com.android.egg",
      [
        "Пасхальное яйцо Android",
        "Android Easter Egg",
        "Скрытая мини-игра",
        "Hidden mini-game",
      ],
    ],
  ]);
  assert.deepEqual(
    query({ query: "hidden MINI" }),
    query({ query: "com.android.egg" }),
  );
  assert.deepEqual(query({ query: "System UI", evidence: "editorial" }), []);
  assert.equal(
    query({ query: "systemui", detailed: true }).entries[0].package,
    "com.android.systemui",
  );
  assert.deepEqual(query({ query: "__proto__" }), []);
  assert.throws(
    () => ctx.searchKnowledge({ evidence: "verified" }),
    /Unknown evidence/,
  );
  assert.throws(() => ctx.loadKnowledge({ schema: 2 }), /Unsupported/);
  assert.equal(query().length, data.entries.length);
});
test("exact package references remain separate from protection and catalog updates", () => {
  const entries = query({ detailed: true }).entries;
  const refs = entries.filter((row) => row.packageReference);
  assert.equal(entries.length,1000);
  assert.equal(refs.length, 971);
  const sources = read("../knowledge/README.md");
  assert.equal(refs.filter((r) => r.packageReference.kind === "aospSource").length, 3);
  assert.equal(refs.filter((r) => r.packageReference.kind === "vendorDocumentation").length, 12);
  assert.equal(refs.filter((r) => r.packageReference.kind === "integrationSource").length, 3);
  const aosp = refs.filter((row) => row.packageReference.kind === "aospManifest");
  assert.equal(aosp.length, 16);
  for (const row of refs) {
    const { url, kind, checked } = row.packageReference;
    assert.equal(checked, kind==="community"?"2026-12-29":row.updated==="2027-01-02"?"2027-01-02":"2026-12-24");
    const link = new URL(url);
    assert.equal(link.protocol, "https:");
    if (kind === "fdroid") {
      assert.equal(url,"https://f-droid.org/packages/"+row.package+"/");
    } else if (kind === "uad" || kind === "privacy") {
      assert.equal(link.host,"github.com");
      assert.match(link.hash,/^#L[1-9]\d*$/);
    } else if (kind === "aospManifest") {
      assert.equal(link.host, "android.googlesource.com");
      const tag = row.package === "com.android.providers.media" ? "10" : "14";
      assert(link.pathname.includes("/+/android-" + tag + ".0.0_r1/"));
      assert(link.pathname.endsWith("/AndroidManifest.xml"));
    } else if (kind === "playListing") {
      assert.equal(link.host, "play.google.com");
      assert.equal(link.searchParams.get("id"), row.package);
    } else {
      const line = sources.split(/\r?\n/).find((s) => s.startsWith("| `" + row.package + "` |"));
      assert(line?.endsWith("](" + url + ") |"), row.package);
      if (kind === "aospSource") {
        assert.equal(link.host, "android.googlesource.com");
        assert.match(link.pathname, /\/(?:[a-f0-9]{40}\/.*\.java|refs\/tags\/aml_per_341011100)$/);
      } else if(kind==="community") {
        assert.equal(link.host,"github.com");
      } else if (kind === "integrationSource") {
        assert.equal(link.host, "github.com");
        assert.match(link.pathname, /^\/TelegramMessenger\/Telegram-Android\/blob\/[0-9a-f]{40}\/.*\/NotificationBadge\.java$/);
        assert.match(link.hash, /^#L\d+$/);
      } else {
        assert.equal(kind, "vendorDocumentation");
        assert(["developer.android.com", "developer.huawei.com", "developer.honor.com",
          "dev.mi.com", "zhuti.designer.intl.xiaomi.com", "docs.samsungknox.com", "www.samsung.com"].includes(link.host));
      }
    }
  }
  for (const name of ["com.android.egg.other", "__proto__", "com.android.Egg"])
    assert.equal(ctx.packageReference(name), null);
  const replacement = structuredClone(data);
  replacement.entries[0].packageReference = { url: "untrusted" };
  try {
    ctx.loadKnowledge(replacement);
    assert.notEqual(ctx.knowledgeRecord(replacement.entries[0].package).packageReference.url, "untrusted");
  } finally {
    ctx.loadKnowledge(data);
  }
});

test("knowledge observations are scoped to a complete profile and never persist", () => {
  const c = vm.createContext({ T: (_, en) => en });
  for (const script of ["firmware", "knowledge"])
    vm.runInContext(read("../ui/" + script + ".js"), c);
  c.loadKnowledge(data);
  const id = "com.miui.home";
  const scan = {
    serial: "avd", sdk: 36, props: { "ro.build.fingerprint": "rom" },
    meta: { profileGenerations: { 0: 0, 10: 12 }, versions: { 10: { [id]: "123" } } },
    roles: { 0: { [id]: "home" }, 10: {} }, roleIssues: { 10: ["browser"] },
  };
  const user = { id: 10, rows: { [id]: "Uninstalled" }, issues: [] };
  const args = { serial: "avd", user: 10, knowledgeQuery: id };
  const run = (a = args, s = scan, u = user) =>
    JSON.parse(JSON.stringify(c.compareKnowledge(a, s, u)));
  const r = run();
  assert.equal(r.inventory.generation, 12);
  assert.deepEqual(r.inventory.roleIssues, ["browser"]);
  assert.deepEqual(r.entries[0].observation,
    { listed: true, state: "Uninstalled", versionCode: "123", role: null });
  assert.equal(run({...args, knowledgeQuery: "com.android.egg"}).inventory.unlisted, 1);
  for (const change of [{ user: 0 }, { serial: "other" }, { user: undefined }])
    assert.throws(() => run({...args, ...change}), /sync required/);
  for (const change of [{ meta: {} }, { props: {} }, { roleIssues: {} }])
    assert.throws(() => run(args, {...scan, ...change}), /sync required/);
  for (const change of [{ cached: true }, { issues: ["denied"] }])
    assert.throws(() => run(args, scan, {...user, ...change}), /sync required/);
  assert(!("observation" in c.knowledgeRecord(id)));
});

test("catalog change labels cover both languages and legacy previews", () => {
  const change = { fields: ["ru.name", "en.impact", "updated", "source", "evidence"] };
  for (const [language, labels] of [
    [0, "Название RU, Назначение EN, Дата, Источник, Степень проверки"],
    [1, "Name RU, Purpose EN, Date, Source, Evidence"],
  ]) {
    const view = vm.createContext({ T: (...names) => names[language] });
    vm.runInContext(read("../ui/knowledge.js"), view);
    assert.equal(view.catalogFields(change), labels);
    assert.equal(view.catalogFields({}), "");
  }
});

test("All privacy entries have descriptions and imported IDs have exact source links",()=>{
  const ids=new Set(query().map(([id])=>id));
  for(const row of require("../knowledge/privacy.json").apps)assert(ids.has(row.package),row.package);
  for(const [name,kind,total] of [["UAD-ng","uad",589],["F-Droid","fdroid",277],["CheKakPrivacyRegistry","privacy",47]]){
    const records=query({query:name,detailed:true}).entries.filter(e=>e.packageReference?.kind===kind);
    assert.equal(records.length,total);
    assert(records.every(e=>e.evidence==="editorial"&&!e.ruleSource));
  }
});
