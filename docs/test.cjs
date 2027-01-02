const { chromium } = require("playwright-core"),
  assert = require("node:assert");
(async () => {
  const scale = Number(process.env.TRIM_ORCA_SCALE);
  let b = await chromium.launch(scale ? {
    channel:"chrome", headless:false,
    args:["--force-renderer-accessibility","--force-device-scale-factor="+scale],
  } : { channel: "msedge" });
  try {
    let page = await b.newPage(scale ? {viewport:null,locale:"ru-RU"} : {locale:"ru-RU", viewport: { width: 1280, height: 720 } });
    const errors = [];
    page.on("pageerror", (e) => errors.push(String(e)));
    await page.exposeFunction("readReference", ({ method, params }) => {
      if (process.env.TRIM_REFERENCE_LAB === "1")
        return JSON.parse(
          require("node:child_process").execFileSync(
            "target/lab.exe",
            ["--reference", method, JSON.stringify(params)],
            { encoding: "utf8", timeout: 10000 },
          ),
        );
      if (method === "resources/list")
        return {
          resources: [{ uri: "droidtrim://guide/ru", name: "Руководство MCP" }],
        };
      if (method === "prompts/list")
        return {
          prompts: [
            {
              name: "package-review",
              arguments: [{ name: "package", required: true }],
            },
            {
              name: "compare-apps",
              arguments: [
                { name: "package", required: true },
                { name: "other", required: true },
              ],
            },
          ],
        };
      if (method === "resources/read") {
        const tools = [{ name: "status" }, { name: "compare_packages" }];
        if (params.uri.endsWith("/ru"))
          return {
            contents: [
              { mimeType: "text/markdown", text: "# Локальный MCP <unsafe>" },
            ],
          };
        return {
          contents: [
            {
              mimeType: "application/json",
              text: JSON.stringify(
                params.uri.endsWith("/tools") ? tools : tools[1],
              ),
            },
          ],
        };
      }
      if (
        method === "prompts/get" &&
        params.name === "compare-apps" &&
        params.arguments.language === "ru"
      )
        return {
          messages: [
            {
              content: {
                text:
                  "Только чтение " +
                  params.arguments.package +
                  " " +
                  params.arguments.other,
              },
            },
          ],
        };
      throw Error("Unexpected reference request");
    });
    await page.exposeFunction("checkPermissions", ({ mode, allow }) => {
      if (process.env.TRIM_REFERENCE_LAB === "1")
        return JSON.parse(
          require("node:child_process").execFileSync(
            "target/lab.exe",
            [
              "--permissions",
              "--access",
              mode,
              ...(allow ? ["--allow-tools", allow] : []),
            ],
            { encoding: "utf8", timeout: 10000 },
          ),
        );
      return {
        mode,
        allowList: !!allow,
        tools: allow
          ? allow.split(",")
          : mode === "reference"
            ? []
            : ["status", "knowledge"],
      };
    });
    await page.addInitScript(({knowledge,registry}) => {
      const rows = {},
        data = {};
      for (let i = 0; i < 5000; i++) {
        let p = "org.example.app" + String(i).padStart(4, "0");
        rows[p] = i % 3 ? "Enabled" : "Disabled";
        data[p] = {
          list: i % 3 ? "Google" : "OEM",
          removal: i % 3 ? "Recommended" : "Advanced",
          description: "Synthetic test data · " + p,
        };
      }
      window.__TAURI__ = {
        event: {
          listen: async (name, handler) => {
            if (name === "mcp-request") window.clientRequest = handler;
            if (name === "progress") window.progressEvent = handler;
            if (name === "safe-confirm") window.safeConfirm = handler;
          },
        },
        core: {
          invoke: async (cmd, a) => {
            if(cmd==="preview_media"){
              if(!window.previewCalls)throw "No AAPT";
              window.previewCalls.push(a);
              return {label:"Visible preview",icon:"data:image/png;base64,AA=="};
            }
            if (cmd === "mcp_preflight" && window.holdStartup)
              return new Promise((resolve) => { window.releaseStartup = resolve; });
            if (cmd === "mcp_ready" && window.holdStartup) window.startedBridge++;
            if (window.auditCalls && ["run", "update", "cancel"].includes(cmd))
              window.auditCalls.push(
                cmd === "run"
                  ? a.job.kind + (a.job.digest ? ":write" : "")
                  : cmd,
              );
            if (cmd === "run" && a.job.kind === window.rejectDrift) {
              window.driftJobs.push(a.job);
              throw "Android profile was replaced";
            }
            if (cmd === "update" && a.kind === "dex_engines_status")
              return {mode:a.kind,verified:false,files:[{name:"fixture.jar",valid:false}]};
            if (cmd === "update" && a.kind === "app") {
              if (a.install) {
                window.installerRequest = a;
                return { installerLaunched: true };
              }
              return window.releaseFixtures?.[a.channel] ?? null;
            }
            if (cmd === "safe_decision") {
              window.decisions.push(a);
              return;
            }
            if (cmd === "run" && a.job.kind === window.pauseJob)
              await new Promise((resolve) => (window.resumeJob = resolve));
            if (cmd === "run" && a.job.kind === "Probe" && window.restoreFixture) {
              if (a.job.op !== "verify_apk" || a.job.archive !== "123")
                throw Error("Unexpected APK operation " + a.job.op);
              return window.restoreFixture;
            }
            if (cmd === "mcp_accept_delivery") {
              window.accepted ??= new Set();
              if (window.accepted.has(a.token) || a.token === "expired") return false;
              window.accepted.add(a.token);
              return true;
            }
            if (cmd === "mcp_status_stage") {
              if (a.synced) return true;
              window.receipts ??= new Set();
              if (window.receipts.has(a.token)) return false;
              window.receipts.add(a.token);
              return true;
            }
            if (cmd === "mcp_result_ready") return String(a.id);
            if (cmd === "mcp_reply") {
              if (a.statusToken) window.statusReplies?.push(a.statusToken);
              if (!a.statusToken && a.replyToken !== String(a.id)) throw Error("missing reply token");
              const { replyToken, ...response } = a;
              window.lastReply = response;
              return;
            }
            if (cmd === "run" && a.job.kind === "Reboot") {
              window.rebootCalled = true;
              return;
            }
            if (cmd === "knowledge_update") {
              const updated = window.updatedCatalog;
              const reset = ["preview_reset", "reset"].includes(a.action);
              const state = {
                mode: "knowledge_update",
                builtin: knowledge.version,
                state: updated ? "updated" : "builtin",
                current: updated?.version || knowledge.version,
                currentDigest: (updated ? "a" : "b").repeat(64),
                source: "https://example.test/catalog.json",
              };
              if (a.action === "status") return state;
              const plan = {
                ...state,
                available: reset ? !!updated : !updated,
                changes: [{ package: "com.android.egg", kind: "changed", fields: ["en.impact", "updated"] }],
                target: reset ? knowledge.version : "2099.01.01.1",
                digest: (reset ? "b" : "a").repeat(64),
              };
              if (["check", "preview_reset"].includes(a.action)) return plan;
              if (JSON.stringify(a.approval) !== JSON.stringify(plan))
                throw Error("Unexpected catalog approval");
              if (reset) delete window.updatedCatalog;
              else {
                window.updatedCatalog = structuredClone(knowledge);
                window.updatedCatalog.version = plan.target;
                window.updatedCatalog.entries.find(
                  (e) => e.package === "com.android.egg",
                ).en.impact = "Updated test";
              }
              return {
                ...state,
                current: plan.target,
                state: reset ? "builtin" : "updated",
                catalog: window.updatedCatalog || knowledge,
              };
            }
            if (cmd === "mcp_access")
              return { mode: "off", tools: [], allowList: false };
            if (cmd === "mcp_permissions") return window.checkPermissions(a);
            if (cmd === "mcp_reference") return window.readReference(a);
            if (
              cmd === "run" &&
              a.job.kind === "Probe" &&
              a.job.op === "apk_components" &&
              window.compareMock
            ) {
              const { package: id, user } = a.job;
              if (id.endsWith("0004")) throw "Unavailable <script>";
              const second = id.endsWith("0003");
              return {
                mode: "apk_components",
                package: id,
                profile: user,
                parts: [
                  {
                    split: "",
                    attrs: { package: id, "android:versionName": "<danger>" },
                    file: { sha256: "abc", bytes: second ? 100 : 10 },
                    declarations: second
                      ? Array.from({ length: 95 }, (_, i) => ({
                          tag: "uses-permission",
                          attrs: { "android:name": "example.PERM" + i },
                        }))
                      : [],
                    components: [],
                  },
                ],
              };
            }
            if (cmd === "run" && a.job.kind === "InspectArchive")
              return {
                mode: "inspect_archive",
                format: "APKS",
                package: "org.example.external",
                selection: a.serial ? {status:"preview", scenario: {country:a.job.country,deviceGroups:a.job.deviceGroups}, serial:a.serial, sdk:36, languages:["en"], deviceAbis:["x86_64","<img src=arch>"], densityDpi:320, paths:["<img src=chosen>.apk"],
                  textureFormats:["astc","etc2","<img src=texture>"],physicalDisplay:{status:"preview", densityDpi:420, paths:["<img src=physical>.apk"]}} : undefined,
                skipped: 2,
                variants: [{number: 0, standalone: true, count: 1, verification: {abis: ["<img src=abi>"]},
                  modules: [{name:"<img src=module>", delivery:"on-demand", dependencies:["base"], conditional:true,
                    conditions:{sdk:{minimum:[28],alternatives:[31]},features:[{name:"<img src=feature>",version:2}],
                      countries:{codes:["DE"],exclude:true},deviceGroups:{values:["tablet"]}}}]}],
                verification: { versionCode: "543" },
                files: [
                  { variant: 0, name: "<img src=bad>.apk", split: "", sha256: "123abc" },
                ],
              };
            if (cmd === "run" && a.job.kind === "ServiceCandidates") {
              if (a.job.user !== 10 || a.job.actions.join()!=="lab.SHARED") throw "Unexpected query";
              return {"lab.SHARED":["lab.one/.A","lab.two/.B"]};
            }
            if (cmd === "run" && a.job.kind === "ProfileLinks") {
              const [from, to] = a.job.packages;
              return {
                profile: a.job.user,
                roles: {},
                states: rows,
                scanned: 5000,
                full: false,
                missingRoles: [],
                targets: [
                  { package: from, issue: "<denied>" },
                  {
                    package: to,
                    parts: [
                      {
                        components: [],
                        declarations: [],
                        file: { sha256: "fixture" },
                      },
                    ],
                  },
                ],
                items: [],
                externalLibraries: [],
                dexLinks: [
                  { from, to, count: 1, ambiguous: true, examples: ["<demo>"] },
                ],
              };
            }
            if (cmd === "run" && a.job.kind === "SystemHealth")
              return {
                mode: "system_health",
                profile: a.job.user,
                verdict: "unknown",
                inventory: [
                  { profile: 10, counts: [8, 6, 4, 3], conflicts: { "1111": 1 }, recheck: "consistent" },
                  { profile: 12, counts: [7, 5, 3, 1], conflicts: { "1100": 1 }, recheck: "conflicting" },
                ],
                checks: [
                  { key: "keyboard", state: "unknown", detail: "<private>" },
                ],
              };
            if (cmd === "files" && a.op === "report") {
              window.savedReport = JSON.parse(a.value);
              return;
            }
            if (cmd === "files" && a.op === "auto")
              return "\ufefforg.example.app0002\norg.example.app0002\r\n";
            if (cmd === "files" && a.op === "snapshots") return ["saved.json"];
            if (cmd === "files" && a.op === "saved" && window.otaFixture !== undefined) {
              const [,id] = JSON.parse(a.value), profile = window.otaFixture;
              const after = id === "b.json";
              return {props:{"ro.build.fingerprint":"lab/test"},
                meta:{profileGenerations:{[profile]:42},bootDigest:(id==="a.json"?"1":"2").repeat(64)},
                users:[{id:profile,packages:[{name:"org.example.fixture",state:after?"Enabled":"Disabled"}]}]};
            }
            if (cmd === "files" && a.op === "recoveryHistory") return window.recoveryRowsFixture||[];
            if (cmd === "files" && a.op === "batches") return window.batchRows || [];
            if (cmd === "files" && a.op === "rollbackDigest") {
              const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(a.value));
              return Array.from(new Uint8Array(bytes), x => x.toString(16).padStart(2, "0")).join("");
            }
            if (cmd === "files" && a.op === "history") return [];
            if (cmd === "run" && a.job.kind === "Reactivations") {
              if (
                a.job.acknowledge !== undefined &&
                a.job.acknowledge !== "event-1"
              )
                throw "Invalid acknowledgement";
              const acknowledged = Boolean(a.job.acknowledge);
              return {
                mode: "reactivation_history",
                unread: acknowledged ? 0 : 1,
                dropped: 0,
                events: [
                  {
                    id: "event-1",
                    profile: 10,
                    fromAt: 100,
                    at: 200,
                    from: "<old>",
                    to: "new",
                    acknowledged,
                    changes: [
                      { package: "org.example.app0002", before: "Disabled" },
                    ],
                  },
                ],
              };
            }
            if (cmd === "run" && a.job.kind === "Performance") {
              const r = a.job.request;
              if (r.package && (r.user !== user.id || r.package !== "org.app"))
                throw "Wrong measurement target";
              const base = {
                target: r.package ? { package: r.package, user: r.user } : null,
                count: 3,
                intervalMs: 1100,
                startedAt: 1000,
                build: "<test>",
              };
              if (r.action === "history")
                return {
                  mode: "performance_history",
                  before: r.before || "first",
                  series: [
                    { ...base, id: "last", comparisonIssue: r.before === "last" ? "baseline" : null },
                    { ...base, id: "other", comparisonIssue: "target" },
                    { ...base, id: "first", comparisonIssue: r.before === "last" ? "order" : "baseline" },
                  ],
                };
              if (r.action === "compare") {
                if (r.before !== "first" || r.id !== "last")
                  throw "Wrong measurement order";
                return {
                  mode: "performance_comparison",
                  sameBoot: false,
                  delta: {
                    cpuPct: {
                      before: 30,
                      after: 10,
                      change: -20,
                      beforeCount: 3,
                      afterCount: 2,
                    },
                  },
                };
              }
              if (
                r.action === "record" &&
                (r.samples !== 3 || r.intervalMs !== 1100)
              )
                throw "Wrong sampling settings";
              return {
                ...base,
                mode: "performance_series",
                id: r.id,
                summary: { cpuPct: { min: 10, max: 30, median: 20, count: 2 } },
                samples: [30, null, 10].map((n, i) => ({
                  at: 1000 + i * 1100,
                  elapsedMs: 1100,
                  metrics: { cpuPct: n },
                  counterIssues: n === null
                    ? { cpuPct: "counterReset", rxKiBs: "denied", txKiBs: "<test>" }
                    : undefined,
                  app: r.package
                    ? {
                        processes: [{ name: "<proc>", pid: 123, rssKiB: 128 }],
                        services: ["<service>"],
                      }
                    : null,
                  topRss: [{ name: "<test>", pid: 1, rssKiB: 1024 }],
                })),
              };
            }
            if (cmd === "run" && a.job.kind === "Transfer") {
              if (a.job.request.action !== "import") throw Error("Unexpected transfer");
              const entry = {transfer:"import", stage:"unlock", status:"running", ms:120};
              window.progressEvent({payload:{id:a.id, serial:"", time:Date.now(), entry}});
              return new Promise(resolve => {
                window.finishTransfer = () => resolve({mode:"archive_transfer",action:"import"});
              });
            }
            if (cmd === "run" && a.job.kind === "PrivacyProfile") {
              if (a.job.digest) window.privacyWrite = a.job.digest;
              const { package: pkg, user, preset, rollback } = a.job.request;
              return {
                mode: "privacy_profile",
                package: pkg,
                profile: user,
                preset,
                rollback,
                setting: "RUN_ANY_IN_BACKGROUND",
                from: rollback ? "ignore" : "allow",
                to: rollback ? "allow" : "ignore",
                verified: Boolean(a.job.digest),
                policy: "advanced",
                command: "command-" + preset + (rollback ? "-rollback" : "-apply"),
                digest: "profile-1",
              };
            }
            if (cmd === "run" && a.job.kind === "RestorePlan") {
              const r = a.job.request;
              const batch = r.batch === "42";
              if (!batch && r.snapshot !== "saved.json") throw "Unexpected snapshot";
              return {
                snapshot: batch ? "42-test.json" : r.snapshot,
                profileIdentity: window.testIdentities?.[r.user] ?? "matched",
                profile: r.user,
                goals: r.packages.map((packageId) => ({
                  user: r.user,
                  package: packageId,
                  from: rows[packageId],
                  to: "Disabled",
                  stop: false,
                  clear: false,
                })),
                unchanged: [],
                sameBuild: true,
                digest: batch ? "digest-" + r.user : "preview-v1",
              };
            }
            if (cmd === "files" && a.op === "snapshot") return window.fixture;
            if (cmd === "files" && a.op === "restoreSource") {
              const raw = JSON.stringify(window.fixture);
              return {raw, generations: window.fixture.meta?.profileGenerations || {},
                digest: "mock-" + raw};
            }
            if (
              cmd === "run" &&
              a.job.kind === "Probe" &&
              a.job.op.startsWith("apk_")
            ) {
              const entry = {
                tag: "activity",
                attrs: { "android:name": "<demo>" },
              };
              const part =
                a.job.op === "apk_manifest"
                  ? {
                      manifest: {
                        tag: "manifest",
                        attrs: {},
                        children: [entry],
                      },
                    }
                  : {
                      components: [
                        {
                          name: "<demo>",
                          kind: "activity",
                          attrs: entry.attrs,
                          filters: [],
                        },
                      ],
                      declarations: [],
                    };
              return {
                mode: a.job.op,
                package: a.job.package,
                parts: [{ file: { name: "0.apk" }, split: "", ...part }],
              };
            }
            if (cmd === "run" && a.job.kind === "Forecast") {
              return {
                scanned: 5000,
                states: rows,
                profile: 10,
                policy: "read",
                items: [],
                roles: {},
                targets: a.job.goals.map((g) => ({
                  ...g,
                  check: { Err: "<policy>" },
                  critical: true,
                  parts: [],
                  issue: "<bad>",
                })),
              };
            }
            if (cmd === "run" && a.job.kind === "Links")
              return {
                scanned: 5000,
                items: [
                  {
                    from: "org.example.app0002",
                    to: "org.example.app0003",
                    kind: "library",
                    evidence: "<demo>",
                  },
                ],
              };
            if (cmd === "run" && a.job.kind === "Policy")
              return a.job.mode;
            if (cmd === "run" && a.job.kind === "RecoveryKit") {
              window.kitRequest = a;
              return {
                mode: "recovery_kit", kitId: a.job.verify,
                manifest: { serial: a.serial, profile: a.job.user, packages: a.job.packages, snapshot: a.job.snapshot },
                verification: { matchesCurrent: false, mismatches: ["restore.sh", "<unsafe>"] },
              };
            }
            if (cmd === "run" && a.job.kind === "Preview")
              return a.job.goals.map(() => ({
                Ok: [window.testRestoreCommand || "pm disable-user --user 10 org.example.app4999"],
              }));
            if (cmd === "run" && a.job.kind === "Apply") {
              window.appliedContext = a.job.context;
              window.applied = a.job.goals;
              window.selectionConfirmation = a.job.selection;
              return a.job.goals.map((goal) => ({
                goal,
                result: { Ok: goal.to },
              }));
            }
            if (cmd === "registry_update"){
              if(a.action==="schedule")window.schedule=a.approval.intervalDays;
              return {catalog:registry,current:registry.version,builtin:registry.version,intervalDays:window.schedule||0,changes:[]};
            }
            if (cmd === "files")
              return {
                knowledge,registry,
                path: "adb",
                cats: [{ data, format: "NG", rejected: [] }],
              };
            if (cmd === "run" && a.job.kind==="PrivacyWatch"){
              if(a.job.seconds!==7)throw Error("Wrong duration");
              return {package:a.job.package,user:0,uid:10151,seconds:7,appOpsSamples:2,unparsed:0,
                ...(a.job.connections?{connections:{tablesRead:7,tablesExpected:8,peers:[{protocol:"tcp",remote:"10.0.2.2:4567",firstSampleMs:100,lastSampleMs:120}]}}:{}),
                ...(a.job.includeScan?{scan:{package:a.job.package,dexCount:1,parts:[{bytes:100,split:"",sha256:"c".repeat(64),dex:[{name:"classes.dex",sha256:"b".repeat(64),signals:[["inventory","getInstalledPackages"]]}]}]}}:{}),
                events:[{op:"CAMERA<script>",kind:"access",sampleMs:7000}],
                timeline:[{sampleMs:0,appOpsAvailable:true,networkAvailable:true},{sampleMs:7000,appOpsAvailable:true,traffic:null}],traffic:null};
            }
            if (cmd === "run" && ["PrivacyScan","PrivacyFile"].includes(a.job.kind))
              return {package:a.job.package??null,dexCount:1,parts:[{bytes:200,sha256:"a".repeat(64),split:"",
                dex:[{name:"classes.dex",sha256:"b".repeat(64),signals:[["vpnAction","android.net.VpnService"],["services","queryIntentServices"],["sdk","<script>test</script>"]]}]}]};
            if (cmd === "run" && a.job.kind === "RegistryInventory")
              return {rows:{"ru.ozon.app.android":"Enabled","ru.ozon.seller_app":"Disabled","org.example.app0002":"Enabled"},versions:{}};
            if (cmd === "run" && a.job.kind === "Scan" && a.serial === "TEST-B")
              return {
                serial: "TEST-B", sdk: 35, props: { "ro.product.model": "<script>bad</script>" },
                users: [{ id: 12, issues: [], rows: { "aaa.only.right": "Enabled" } }],
              };
            if (cmd === "run")
              return a.job.kind === "List"
                ? { version: "adb test", devices: [["TEST-A", "device"]] }
                : {
                    props: {
                      "ro.product.model": "Android Test",
                      "ro.build.fingerprint": "test-build",
                      "ro.build.version.release": "16",
                    },
                    oem: {
                      family: "Samsung",
                      evidence: { "ro.build.version.oneui": "70000" },
                      prefixes: ["com.samsung."],
                      components: {},
                    },
                    sdk: 36,
                    current: 10,
                    serial: "TEST-A",
                    roleIssues: { 10: ["example <role>"] },
                    meta: { profileGenerations: { 10: 12, 11: 15, 13: 16 } },
                    users: [
                      ...(window.batchRows ? [{
                        id: 11, rows: { "org.example.app0002": "Enabled" },
                        name: "Second", issues: [], counts: [1,1,1,0],
                      }] : []),
                      {
                        name: "Owner",
                        id: 10,
                        rows,
                        issues: [],
                        counts: [5000, 5000, 3333, 1667],
                      },
                      {
                        name: "Test",
                        id: 13,
                        issues: ["pm list packages: denied"],
                        rows: {},
                        counts: [0, 0, 0, 0],
                      },
                    ],
                  };
          },
        },
      };
    }, {knowledge:require("../knowledge/catalog.json"),registry:require("../knowledge/privacy.json")});
    await page.goto(
      require("url").pathToFileURL(process.cwd() + "/ui/index.html").href,
    );
    await page.waitForSelector(".item", { timeout: 10000 });
    if(process.env.TRIM_BENCHMARK){
      const stats=await page.evaluate(()=>{
        mediaReady=false;
        const calls=(fn,count)=>{
          const times=[];
          for(let i=0;i<count;i++){
            const start=performance.now();fn(i);times.push(performance.now()-start);
          }
          times.sort((a,b)=>a-b);
          return {median:times[Math.floor(count/2)],p95:times[Math.ceil(count*.95)-1]};
        };
        const results=[];
        for(const count of [5000,20000]){
          for(let i=5000;i<count;i++){
            const id="org.example.app"+i;
            user.rows[id]="Enabled";
            cats[0].data[id]={description:"Synthetic test data · "+id,removal:"Recommended",list:"OEM"};
          }
          const rebuild=calls(()=>refresh(),5);
          render();
          const search=calls(i=>{
            query=["app","Synthetic","app1234","missing"][i%4];
            filter();
            if(filtered.length!==[count,count,1+(count>12340?10:0),0][i%4])throw Error("search results");
          },40);
          query="";filter();
          const list=$("#scroll");
          const scroll=calls(i=>{list.scrollTop=i*count;paint()},40);
          const visible=document.querySelectorAll(".item").length;
          if(visible>60||!visible)throw Error("virtual rows");
          results.push({count,rebuild,search,scroll,visible});
        }
        return results;
      });
      console.log(JSON.stringify(stats));
      assert.deepEqual(errors,[]);
      return;
    }
    assert.equal(await page.inputValue("#interfaceMode"), "simple");
    assert.equal(await page.inputValue("#language"), "auto");
    const realBefore=await page.evaluate(()=>JSON.stringify([serial,user,selected.size,access(),localStorage]));
    await page.focus('[data-do="demo"]');
    await page.keyboard.press("Enter");
    await page.waitForSelector("[data-demo=game]");
    for(const id of ["system","reset","privacy","reset","game","backup","disable","remove","cancel","remove","confirm","restore"]){
      await page.focus("[data-demo="+id+"]");
      await page.keyboard.press("Enter");
      assert(await page.evaluate(()=>document.activeElement.matches('dialog h2')));
    }
    await page.keyboard.press("Escape");
    await page.waitForFunction(()=>!document.querySelector("dialog").onclose);
    assert.equal(await page.evaluate(()=>JSON.stringify([serial,user,selected.size,access(),localStorage])),realBefore);
    assert.equal(await page.evaluate(()=>document.activeElement.dataset.do),"demo");
    console.log("PASS isolated demo and keyboard focus");
    assert.equal(await page.getAttribute("html","lang"), "ru");
    await page.evaluate(()=>{
      window.recoveryRowsFixture=[{time:1,snapshot:"test",generation:12,build:"old",applied:true,to:"Disabled",
        archives:[{package:"org.example.app0002"}],reviewAfter:2,bootDigest:"a".repeat(64)}];
    });
    await page.click('[data-do="recoveryHome"]');
    await page.waitForSelector("[data-recovery]");
    assert.match(await page.innerText("dialog[open] section"),/Сборка изменилась/);
    const recoveryTests=await page.evaluate(async()=>{
      const scan=structuredClone(d);
      scan.meta.bootDigest="b".repeat(64);
      const profile={id:10,rows:{"org.example.app0002":"Disabled"}};
      const trial={...window.recoveryRowsFixture[0],build:"test-build"};
      const [valid,obsolete]=recoveryRows([trial,trial],scan,profile,3);
      const [other]=recoveryRows([{...trial,generation:99}],scan,profile,3);
      const data=await extra("rollback",{serial,user:user.id,action:"list",recoveryCenter:true});
      return [valid.due,valid.bootChanged,valid.resume.length,obsolete.resume.length,other.restore.length,data.operations[0].resume.length];
    });
    assert.deepEqual(recoveryTests,[true,true,1,0,0,0]);
    await page.click('dialog [data-do="no"]');
    await page.waitForFunction(()=>!document.querySelector("dialog").onclose);
    await page.evaluate(()=>{window.recoveryRowsFixture=[]});
    console.log("PASS recovery, trial identity, reboot and OTA checks");
    await page.evaluate(()=>showRegistry("org.example.app0002"));
    assert.equal(await page.inputValue("#regScope"),"device");
    assert.equal(await page.locator("#regList details[open]").count(),1);
    assert.match(await page.innerText("#regList"),/Публикаций в реестре нет/);
    assert(await page.isVisible('[data-watch="org.example.app0002"]'));
    await page.click('[data-analyze="org.example.app0002"]');
    await page.waitForSelector("#regReport article");
    await page.click("[data-reg-back]");
    await page.selectOption("#regScope","all");
    await page.click("[data-reset-search]");
    assert.equal(await page.inputValue("#regQuery"),"");
    assert(await page.locator("#regList details").count()>0);
    await page.selectOption("#regCategory","security");
    assert.equal(await page.locator("#regList details").count(),require("../knowledge/privacy.json").apps.filter(a=>a.category==="security").length);
    await page.click("#regUpdates summary");
    await page.click('[data-registry-action="schedule"][data-days="7"]');
    await page.waitForSelector("#confirmText");
    await page.click('dialog [data-do="yes"]');
    await page.waitForSelector('[data-registry-action="schedule"][data-days="0"]');
    assert.equal(await page.evaluate(()=>window.schedule),7);
    console.log("PASS registry category and opt-in interval confirmation");
    await page.click('dialog [data-do="no"]');
    await page.click('[data-do="registry"]');
    assert.equal(await page.inputValue("#regScope"),"device");
    assert.equal(await page.locator("#regList details").count(),3);
    await page.locator("#regList summary").first().click();
    await page.click('[data-analyze="ru.ozon.app.android"]');
    await page.waitForSelector("#regReport article");
    assert.match(await page.innerText("#regReport"),/RKS Global/);
    assert.equal(await page.locator("#regReport script").count(),0);
    await page.click("[data-reg-back]");
    await page.fill("#regList details[open] .watchSeconds","7");
    await page.click('[data-watch="ru.ozon.app.android"]');
    await page.waitForSelector("#regReport .trafficChart");
    assert.match(await page.innerText("#regReport"),/CAMERA/);
    assert.equal(await page.locator("#regReport script").count(),0);
    assert.doesNotMatch(await page.innerText("#regReport"),/10\.0\.2\.2/);
    await page.click("[data-reg-back]");
    await page.check("#regList details[open] .watchConnections");
    await page.click('[data-combine="ru.ozon.app.android"]');
    await page.waitForSelector("#regReport .trafficChart");
    const cardText=await page.innerText("#regReport");
    assert.match(cardText,/10\.0\.2\.2:4567/);
    assert.match(cardText,/RKS Global/);
    assert.match(cardText,/CAMERA/);
    assert.equal(await page.locator("[data-observation-export]").count(),3);
    assert.equal(await page.locator("#regReport script").count(),0);
    await page.click("[data-repeat]");
    await page.waitForSelector("#regReport .trafficChart");
    await page.click("[data-reg-back]");
    await page.click('[data-analyze=""]');
    await page.waitForSelector("#regReport article");
    assert.match(await page.innerText("#regReport"),/DEX/);
    await page.click("[data-reg-back]");
    await page.selectOption("#regScope","all");
    await page.fill("#regQuery","dac55a0d17b1edf7e7286b48cfbd70c7c52fbb32a00af062c68830a437c47959");
    assert.equal(await page.locator("#regList details").count(),1);
    assert.match(await page.innerText("#regList"),/QUERY_ALL_PACKAGES/);
    assert.match(await page.innerText("#regList"),/2\.0\.3 \(2000053\)/);
    assert.match(await page.innerText("#regList"),/43238d512c1e5eb2/);
    await page.fill("#regQuery","Ozon Seller");
    assert.equal(await page.locator("#regList details").count(),1);
    await page.click('[data-peer="ru.ozon.app.android"]');
    assert.match(await page.innerText("#regList"),/queryIntentServices/);
    await page.fill("#regQuery","");
    await page.fill("#regQuery","otello.dgis.ru");
    await page.click('[data-peer="ru.dublgis.dgismobile"]');
    assert.equal(await page.locator("#regList details").count(),1);
    assert.match(await page.innerText("#regList"),/TRANSPORT_VPN/);
    await page.fill("#regQuery","");
    await page.selectOption("#regKind","observed");
    assert.equal(await page.locator("#regList details").count(),3);
    await page.click('dialog.registry [data-do="no"]');
    await page.waitForSelector("dialog.registry",{state:"detached"});
    const initialPolicy = await page.evaluate(() => access());
    const adviceCheck = await page.evaluate(async () => {
      const client="org.example.app0002", provider="org.example.app0001";
      const partial=await mcpTool("recommend",{});
      const missing=await mcpTool("details",{package:provider});
      const previous=d.roleIssues[user.id];
      d.roleIssues[user.id]=[];
      const catalog=cats.find(c=>c.data[client]);
      const old=catalog.data[client];
      catalog.data[client]={...old,dependencies:[provider]};
      refresh();
      const risk=(await mcpTool("assess_risk",{packages:[provider]}))[0];
      const list=await mcpTool("packages",{risk:"@keep"});
      const review=await mcpTool("recommend",{});
      catalog.data[client]=old;
      d.roleIssues[user.id]=previous;
      focus="";
      reset();
      refresh();
      render();
      return [partial.length,missing.assessment.reasons.includes("incomplete"),
        risk.decision,risk.linked,list.items[0]?.p,review.length,review[0].description.text];
    });
    assert.deepEqual(adviceCheck.slice(0,6),[0,true,"keep",["org.example.app0002"],"org.example.app0001",3332]);
    assert.match(adviceCheck[6],/Synthetic test data/);
    console.log("PASS incomplete roles, reverse dependency exclusion and recommendation evidence");
    const savedIssues=await page.evaluate(()=>{const old=d.roleIssues[user.id];d.roleIssues[user.id]=[];return old});
    const custom=await page.evaluate(()=>mcpTool("recommend",{preset:"custom",packages:["org.example.app0002"]}));
    await page.click('[data-do="cleanupGuide"]');
    await page.selectOption("#cleanupPreset","custom");
    await page.fill("#cleanupIds","org.example.app0002");
    assert.deepEqual(custom.map(x=>x.package),["org.example.app0002"]);
    assert.equal(await page.locator("#cleanupItems input").count(),custom.length);
    await page.check("#cleanupItems input");
    assert(await page.isEnabled("#cleanupReview"));
    await page.fill("#cleanupQuery","no-such-package");
    assert(await page.isDisabled("#cleanupReview"));
    await page.click('dialog [data-do="no"]');
    await page.evaluate(v=>{d.roleIssues[user.id]=v},savedIssues);
    console.log("PASS cleanup preset parity and hidden selection reset");
    await page.evaluate(()=>{
      window.previewCalls=[];
      window.oldMediaSettings=[mcpEnabled,mediaReady,noAapt];
      mcpEnabled=false;mediaReady=true;noAapt=false;
      paint();
    });
    await page.waitForFunction(()=>window.previewCalls.length>0);
    const previewCheck=await page.evaluate(()=>{
      const {package:id,generation}=window.previewCalls[0];
      [mcpEnabled,mediaReady,noAapt]=window.oldMediaSettings;
      clearTimeout(previewTimer);
      const result=[generation,cachedMedia(id)?.label,document.querySelector("#space").innerText.includes("Visible preview")];
      localStorage.removeItem("media:"+mediaKey(id));media.delete(mediaKey(id));delete window.previewCalls;
      refresh();render();return result;
    });
    assert.deepEqual(previewCheck,[12,"Visible preview",true]);
    for (const name of ["recommendations","removed","disabled","all_apps"]) {
      await page.click('[data-do="quick:'+name+'"]');
      assert(await page.evaluate(name => filtered.every(r =>
        name === "all_apps" || (name === "recommendations" ? assess(r).review :
          r.s === (name === "disabled" ? "Disabled":"Uninstalled"))),name));
    }
    await page.click(".item:nth-child(2) b");
    await page.click('[data-do="singleWizard"]');
    for (const [step,button] of [
      ["wizardTarget","yes"],["wizardRisk","wizardBack"],["wizardTarget","yes"],
      ["wizardRisk","yes"],["wizardBackup","no"]
    ]) {
      await page.waitForFunction(stage => document.querySelector("dialog").confirmStage === stage,step,{timeout:5000});
      assert.match(await page.innerText("#confirmText"), /org.example.app0001/);
      await page.click('dialog [data-do="'+button+'"]');
    }
    await page.waitForFunction(()=>!busy);
    assert.equal(await page.evaluate(()=>access()),initialPolicy);
    console.log("PASS removal wizard target, risk, back and cancellation before changes");
    for (const state of ["Disabled","Uninstalled","Enabled"])
      assert(await page.isDisabled('[data-do="single'+state+'"]'));
    await page.evaluate(() => {
      Object.defineProperty(navigator,"language",{configurable:true,value:"zh-CN"});
      setLanguage("auto");
      render();
    });
    assert.equal(await page.getAttribute("html","lang"),"zh-Hans");
    assert.equal(await page.innerText('[data-do="singleUninstalled"]'),"移除");
    await page.evaluate(() => { delete navigator.language; });
    const locales = await page.evaluate(()=>Object.keys(languages));
    assert.equal(locales.length,13);
    for (const locale of locales) {
      await page.selectOption("#language",locale);
      assert.equal(await page.getAttribute("html","lang"),locale);
      const localized=await page.evaluate(()=>{
        const first=registrySearch({category:"security",kind:"declared"}).items[0].history[0];
        return [regTitle(),regText("Начать наблюдение","Start observation","开始观察"),first.text];
      });
      if(!["ru","en"].includes(locale)){
        assert.notEqual(localized[1],"Start observation",locale);
        assert(!localized[2].startsWith("Kaspersky Free Android 11.90 help describes"),locale);
      }
      const state = await page.evaluate(()=>overview());
      assert.equal(state.settings.resolvedLanguage,locale);
      assert.equal(state.policy,initialPolicy);
      for (const width of [400,1280]) {
        if (page.viewportSize()) await page.setViewportSize({width,height:720});
        assert(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth),locale+" "+width);
      }
      await page.click('[data-do="singleWizard"]');
      await page.waitForSelector("dialog[open]");
      assert.match(await page.innerText("#confirmText"), /org.example.app0001/);
      await page.click('dialog [data-do="no"]');
      await page.waitForFunction(()=>!busy);
    }
    await page.selectOption("#language","zh-Hant");
    assert.equal(await page.innerText('[data-do="singleUninstalled"]'),"移除");
    console.log("PASS 13 locales, 26 layouts and wizard cancellation");
    await page.selectOption("#language","en");
    assert.equal(await page.getAttribute("html","lang"), "en");
    await page.selectOption("#language","auto");
    const layoutSize = page.viewportSize();
    if (layoutSize) {
      for (const width of [400, 900, 1280]) {
        await page.setViewportSize({width,height:720});
        assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth &&
          document.querySelector("#scroll").clientHeight >= 145),String(width));
      }
      await page.setViewportSize(layoutSize);
    }
    await page.click('[data-do="showAdvanced"]');
    await page.click('[data-do="showExpert"]');
    assert.equal(await page.inputValue("#interfaceMode"), "expert");
    assert.equal(await page.evaluate(() => access()),initialPolicy);
    await page.click('aside [data-do="close"]');
    console.log("PASS simple layout, language, filters and policy isolation");
    if(scale) return await require("./orca.cjs")(page,scale);
    assert.deepEqual(await page.evaluate(async () => {
      window.statusReplies = [];
      const request = (statusToken) => window.clientRequest({
        payload: { id: 700, name: "status", args: {}, statusToken },
      });
      await Promise.all([request("1"), request("1")]);
      await request("2");
      await request("1");
      return window.statusReplies;
    }), ["1", "2"]);
    assert.match(await page.innerText("main"), /Android запретил доступ ADB/);
    const key = (name) => page.keyboard.press(name);
    const reports = await page.evaluate(async () => {
      const length = events.length;
      events.push({ serial, time: 1, entry: {
        stage: "APK 2/5 · org.private.example", status: "scan", ms: 3,
      }});
      try {
        await action("report");
        await window.clientRequest({payload: {
          id: 701, name: "files", args: { action: "report", inline: true },
        }});
        return [window.savedReport, window.lastReply.output];
      } finally {
        events.length = length;
      }
    });
    assert.deepEqual(reports[0], reports[1]);
    assert.doesNotMatch(JSON.stringify(reports), /org\.private\.example|TEST-A/);
    assert.equal(reports[0].safe.at(-1)[1], "APK 2/5");
    console.log("PASS diagnostic file and inline report privacy");
    await require("./selection.cjs")(page);
    await require("./navigation.cjs")(page);
    await require("./dialogs.cjs")(page);
    await require("./reports.cjs")(page);
    await require("./rollback.cjs")(page);
    await require("./snapshot.cjs")(page);
    const activeOption = () =>
      page.evaluate(() => {
        const list = document.querySelector("#scroll");
        const item = document.getElementById(
          list.getAttribute("aria-activedescendant"),
        );
        if (!item || document.activeElement !== list) return null;
        const rect = item.getBoundingClientRect();
        const bounds = list.getBoundingClientRect();
        return {
          id: item.id,
          selected: item.getAttribute("aria-selected"),
          size: item.getAttribute("aria-setsize"),
          visible:
            rect.top >= bounds.top - 1 &&
            rect.bottom <= bounds.bottom + 1 &&
            rect.top >= -1 &&
            rect.bottom <= innerHeight + 1,
        };
      });
    for (const scale of [1, 1.25, 1.5, 1.75, 2, 2.25, 2.5]) {
      await page.setViewportSize({
        width: Math.floor(1280 / scale),
        height: Math.floor(720 / scale),
      });
      await key("Control+f");
      await key("ArrowDown");
      await key("Home");
      await key("ArrowDown");
      assert.equal((await activeOption()).id, "pkg1");
      await key("PageDown");
      assert.notEqual((await activeOption()).id, "pkg1");
      await key("PageUp");
      await key("End");
      const tail = await activeOption();
      assert.deepEqual(
        tail,
        { id: "pkg4999", selected: "false", size: "5000", visible: true },
        "End at " + scale + " " + JSON.stringify(tail),
      );
      await key("Space");
      assert.equal((await activeOption()).selected, "true");
      await key("Enter");
      assert(
        await page
          .locator("aside [data-do=close]")
          .evaluate((el) => el === document.activeElement),
      );
      assert(await page.isVisible("#query"));
      assert(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
        "Overflow " + scale,
      );
      // List reflow or scrolling while details are open can move the virtual cursor.
      await page.evaluate(() => {
        $("#scroll").scrollTop = 0;
        paint();
      });
      await key("Escape");
      assert.deepEqual(await activeOption(), { ...tail, selected: "true" });
      await key("Space");
      await key("Home");
      assert.equal((await activeOption()).id, "pkg0");
    }
    await key("End");
    for (const height of [720, 600, 580, 288, 720]) {
      await page.setViewportSize({ width: 1280, height });
      await page.evaluate(() => new Promise((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
      assert.equal((await activeOption()).id, "pkg4999");
      assert.equal((await activeOption()).visible, true);
    }
    await key("Home");
    await page.evaluate(() => {
      (opts().view ??= {}).compact = true;
      render();
    });
    await key("Control+f");
    await key("ArrowDown");
    await key("End");
    assert.equal((await activeOption()).visible, true);
    await page.evaluate(
      () => (document.querySelector("#scroll").scrollTop = 36000),
    );
    await page.waitForFunction(
      () => document.querySelector(".cursor")?.dataset.i < 2000,
    );
    assert.equal((await activeOption()).visible, true);
    await key("Home");
    await key("Enter");
    await key("Space");
    assert.equal((await activeOption()).id, "pkg0");
    await page.evaluate(() => {
      opts().view.compact = false;
      render();
    });
    await page.evaluate(() => {
      window.confirmKeys = confirmPlan("test");
    });
    await key("Control+f");
    assert(
      await page
        .locator("dialog [data-do=no]")
        .evaluate((el) => el === document.activeElement),
    );
    await key("Escape");
    assert.equal(await page.evaluate(() => window.confirmKeys), false);
    assert.deepEqual(
      await page.evaluate(async () => {
        const first = confirmPlan("original");
        const overlapping = await confirmPlan("replacement");
        const text = $("dialog").querySelector("pre").textContent;
        $("dialog").close("yes");
        const queued = await confirmPlan("too early");
        return [overlapping, text, queued, await first];
      }),
      [false, "original", false, true],
    );
    for (const change of ["serial", "profile", "generation", "scan", "operation", "owner", "stop"]) {
      assert.equal(
        await page.evaluate(async (change) => {
          const saved = [serial, user, op, mcpActive, busy, stop, d, stale];
          const generation = d.meta.profileGenerations[user.id];
          try {
            mcpActive = 123;
            busy = true;
            stop = false;
            const result = confirmPlan("MCP test").catch(String);
            if (change === "serial") serial += "-other";
            if (change === "profile") user = { ...user, id: -1 };
            if (change === "generation") d.meta.profileGenerations[user.id]++;
            if (change === "scan") d = { ...d };
            if (change === "operation") op++;
            if (change === "owner") mcpActive = 456;
            if (change === "stop") stop = true;
            $("dialog").close("yes");
            return await result;
          } finally {
            [serial, user, op, mcpActive, busy, stop, d, stale] = saved;
            d.meta.profileGenerations[user.id] = generation;
          }
        }, change),
        change === "generation" ? "Android profile was replaced" : "cancelled",
        change,
      );
    }
    await page.fill("#query", "no.such.package.zzzz");
    assert.equal(
      await page.getAttribute("#scroll", "aria-activedescendant"),
      null,
    );
    await page.fill("#query", "");
    await page.evaluate(() => window.scrollTo(0, 0));
    const paging = await page.evaluate(async () => {
      const last = await mcpTool("packages", { offset: 4999, limit: 1 });
      const status = await mcpTool("status", {});
      const first = await mcpTool("packages", { offset: 0, limit: 1 });
      const detail = await mcpTool("details", { package: last.items[0].p });
      const closed = await mcpTool("details", { package: "" });
      await mcpTool("packages", { offset: 0, limit: 1 });
      return [
        last.cursor,
        status.cursor,
        first.cursor,
        detail.cursor,
        closed.cursor,
        status.selected,
      ];
    });
    assert.deepEqual(paging[0], {
      offset: 4999,
      package: "org.example.app4999",
    });
    for (const i of [1, 3, 4]) assert.deepEqual(paging[i], paging[0]);
    assert.equal(paging[2].offset, 0);
    assert.deepEqual(paging[5], []);
    const analysis = await page.evaluate(() => {
      const sample = {
        name: "classes.dex",
        methodIds: 20,
        fieldIds: 4,
        classes: 5,
        definedNamespaces: [],
        externalMemberOwners: [],
        inheritanceAndInterfaces: [],
      };
      const dex = analysisPanel(
        { package: "demo", analysis: [{ dex: [sample], sdkHints: [] }] },
        "",
      );
      const links = analysisPanel(
        {
          scanned: 1,
          items: [
            { from: "a", to: "b", kind: "visibility", evidence: "<demo>" },
          ],
        },
        "",
      );
      return [
        dex.includes("classes.dex"),
        links.includes("Видимость"),
        !links.includes("<demo>"),
      ];
    });
    for (const [name, id] of [
      ["dependency_tree", "0002"],
      ["dependency_paths", "0003"],
    ]) {
      const result = await page.evaluate(
        async ([name, id]) => {
          const v = await mcpTool(name, {
            package: "org.example.app" + id,
            user: 10,
          });
          return [v.nodes.length, analysisPanel(v, "")];
        },
        [name, id],
      );
      assert.equal(result[0], 2);
      assert(result[1].includes("&#60;demo&#62;"));
      assert(!result[1].includes("<demo>"));
    }
    await page.evaluate(async () => {
      await mcpTool("details", { package: "org.example.app0002" });
    });
    await page.click('[data-do="x:graph:one"]');
    await page.waitForSelector("#zgraphRoot");
    assert.equal(await page.inputValue("#zgraphRoot"), "org.example.app0002");
    await page.click('[data-do="x:dependency_tree:graph"]');
    await page.waitForSelector("#depExplorer");
    await page.click("[data-do=sessionTasks]");
    await page.waitForSelector("#taskPanel");
    assert((await page.innerText("#taskPanel")).includes("dependency_tree"));
    assert.deepEqual(await page.evaluate(() => sessionTasks.list()), []);
    await page
      .locator('#taskPanel [data-do^="sessionResult:"]')
      .first()
      .click();
    assert.equal(
      JSON.parse(await page.textContent("#taskOutput")).mode,
      "dependency_tree",
    );
    await page.click("[data-do=sessionClose]");
    await page.waitForFunction(() => !document.querySelector("#taskOutput"));
    const staleCancel = await page.evaluate(async () => {
      const old = sessionTasks.create("system_health", 10000, false);
      sessionTasks.finish(old, "completed", { ok: true });
      const previousStop = stop;
      busy = true;
      stop = false;
      activeSessionTask = sessionTasks.create("performance", 10000, false);
      try {
        await action("sessionCancel:" + old.state.taskId);
        return [stop, activeSessionTask.state.status];
      } finally {
        sessionTasks.finish(activeSessionTask, "completed", null);
        busy = false;
        stop = previousStop;
        activeSessionTask = null;
      }
    });
    assert.deepEqual(staleCancel, [false, "working"]);
    assert.equal(await page.locator(".depArrow").innerText(), "→");
    await page.click(".depNode summary");
    assert((await page.textContent(".depNode details")).includes("<demo>"));
    assert.equal(await page.locator("#depExplorer demo").count(), 0);
    await page.fill("#zdepQuery", "0003");
    await key("Enter");
    await page.waitForSelector(".depMap.searching");
    await page.click(".depNode button");
    assert.equal(
      await page.locator(".depHub strong").innerText(),
      "org.example.app0003",
    );
    assert.equal(await page.locator(".depArrow").innerText(), "←");
    assert.equal(await page.locator(".depPath button").count(), 2);
    await page.click('[data-do="x:explore:reverse"]');
    await page.waitForFunction(
      () => !busy && JSON.parse(report).mode === "dependency_paths",
    );
    await page.click('[data-do="x:explore:source"]');
    await page.waitForFunction(() => !busy && JSON.parse(report).declaredOnly);
    await page.setViewportSize({ width: 512, height: 380 });
    assert(
      await page
        .locator("#depExplorer")
        .evaluate((el) => el.scrollWidth <= el.clientWidth),
    );
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.click(".depNode button");
    await page.click('[data-do="x:explore:root"]');
    await page.waitForFunction(
      () => !busy && JSON.parse(report).root === "org.example.app0002",
    );
    await page.click(".depHub button.accent");
    assert.equal(await page.inputValue("#query"), "org.example.app0002");
    await page.click('[data-do="close"]');
    await page.click('[data-do="reset"]');
    await page.evaluate(() => {
      report = "";
    });
    await page.evaluate(async () => {
      window.compareMock = true;
      await mcpTool("select", {
        mode: "replace",
        packages: [
          "org.example.app0002",
          "org.example.app0003",
          "org.example.app0004",
        ],
      });
    });
    await page.click("[data-do=tab5]");
    await page.evaluate(() => {
      report = JSON.stringify({ mode: "recovery_kit", kitId: "kit-123-123456", folder: "test",
        manifest: {serial: "OFFLINE", profile: 77, snapshot: "saved.json", packages: ["org.other"]} });
      render();
    });
    await page.click('[data-do="x:recovery_kit:recheck"]');
    await page.waitForSelector("#centerReport [role=status]");
    const kitRequest = await page.evaluate(() => window.kitRequest);
    assert.equal(kitRequest.serial, "OFFLINE");
    assert.deepEqual(kitRequest.job, {kind: "RecoveryKit", user:77, snapshot:"saved.json",
      packages:["org.other"], verify:"kit-123-123456"});
    assert.match(await page.innerText("#centerReport"), /restore.sh, <unsafe>/);
    assert.equal(await page.locator("#centerReport unsafe").count(), 0);
    await page.click('[data-do="x:close"]');
    const buildReport={format:1,commit:"1".repeat(40),target:"x86_64-unknown-linux-gnu",
      executable:"a".repeat(64),files:{"CheKakDroidTrim_2.3.0_amd64.deb":"2".repeat(64)}};
    const left=JSON.stringify({...buildReport,run:"1"}),right=JSON.stringify({...buildReport,run:"2",
      files:{"CheKakDroidTrim_2.3.0_amd64.deb":"3".repeat(64)}});
    await page.fill("#zleft",left);
    await page.fill("#zright",right);
    await page.click('[data-do="x:build_compare"]');
    await page.waitForFunction(()=>report.includes('"build_compare"'),null,{timeout:5000});
    const comparison=await page.evaluate(()=>JSON.parse(report));
    assert.equal(comparison.executable.equal,true);
    assert.equal(comparison.files[0].equal,false);
    await page.click('[data-do="x:close"]');
    await page.click('[data-do="x:dex_engines_status"]');
    await page.waitForFunction(()=>report.includes('"dex_engines_status"'),null,{timeout:5000});
    assert.match(await page.innerText("#centerReport"),/fixture.jar/);
    await page.click('[data-do="x:close"]');
    console.log("PASS build comparison and offline engine checks");
    await page.evaluate(() => { window.otaFixture = user.id; });
    await page.fill("#zid","a.json");
    await page.fill("#zother","b.json");
    await page.selectOption("#ztransition","sdkImage");
    await page.fill("#zrecovery","c.json");
    await page.click('[data-do="x:ota_report"]');
    await page.waitForFunction(() => report.includes('"restored"'), null, {timeout:5000});
    const ota = await page.evaluate(() => {delete window.otaFixture; return JSON.parse(report);});
    assert.equal(ota.transition.declared,"sdkImage");
    assert.equal(ota.transition.bootChanged,true);
    assert.equal(ota.recovery.restored[0].package,"org.example.fixture");
    await page.click('[data-do="x:close"]');
    console.log("PASS firmware form, three snapshots and recovery");
    await page.fill("#zsearch", "org.fdroid.fdroid");
    await page.selectOption("#zevidence","all");
    await page.click('[data-do="x:knowledge"]');
    await page.waitForSelector("#knowledgeResults article");
    assert.match(await page.innerText("#knowledgeResults"),/org\.fdroid\.fdroid/);
    await page.click("#knowledgeResults summary");
    assert.match(await page.innerText("#knowledgeResults"),/f-droid\.org\/packages\/org\.fdroid\.fdroid/);
    await page.fill("#zsearch", "SYSTEMUI");
    await page.selectOption("#zevidence", "guard");
    await page.click('[data-do="x:knowledge"]');
    await page.waitForSelector("#knowledgeResults article");
    assert.equal(await page.locator("#knowledgeResults article").count(), 1);
    assert.equal(await page.inputValue("#zevidence"), "guard");
    assert.equal(await page.inputValue("#zsearch"), "SYSTEMUI");
    await page.click("#knowledgeResults summary");
    assert.match(
      await page.innerText("#knowledgeResults"),
      /Интерфейс системы/,
    );
    assert.match(await page.innerText("#knowledgeResults"), /System UI/);
    assert.match(await page.innerText("#knowledgeResults"), /src\/guard\.rs/);
    assert.match(await page.innerText("#knowledgeResults"), /SystemUI\/AndroidManifest\.xml/);
    await page.click('[data-do="x:analyze_device:knowledge"]');
    await page.waitForSelector("#knowledgeResults .knowledgeObservation");
    const inventory = await page.evaluate(() => JSON.parse(report).inventory);
    assert.equal(inventory.generation, 12);
    assert.equal(inventory.user, 10);
    assert.equal(inventory.fingerprint, "test-build");
    assert.equal(inventory.unlisted, 1);
    assert.match(await page.innerText("#knowledgeResults"), /example <role>/);
    assert.equal(await page.locator("#knowledgeResults role").count(), 0);
    await page.evaluate(async () => {
      await task(() => sync());
      if (report) throw Error("Profile comparison survived sync");
    });
    await page.selectOption("#zevidence", "all");
    for (const [id, label, site] of [
      ["com.samsung.android.honeyboard", "Документация производителя", "docs.samsungknox.com"],
      ["com.miui.home", "Документация производителя", "xiaomi.com"],
      ["com.asus.launcher", "Сторонняя интеграция", "Telegram-Android"],
      ["com.google.android.apps.nexuslauncher", "Исходники и метки AOSP", "NexusLauncherStrategy.java"],
    ]) {
      await page.fill("#zsearch", id);
      await page.click('[data-do="x:knowledge"]');
      await page.locator("#knowledgeResults article").filter({ hasText: id }).locator("summary").click();
      const detail = await page.innerText("#knowledgeResults");
      assert(detail.includes(label) && detail.includes(site));
    }
    await page.fill("#zsearch", "<img>");
    await page.click('[data-do="x:knowledge"]');
    await page.waitForSelector("#knowledgeResults [role=status]");
    assert.equal(await page.locator("#knowledgeResults img").count(), 0);
    await page.fill("#zsearch", "");
    await page.selectOption("#zevidence", "all");
    await page.click('[data-do="x:knowledge"]');
    await page.waitForSelector("#knowledgeResults article");
    await page.click('[data-do="x:knowledge_update:status"]');
    await page.waitForSelector("#catalogStatus");
    await page.click('[data-do="x:knowledge_update:check"]');
    await page.waitForSelector('[data-do="x:knowledge_update:install"]');
    assert.match(await page.innerText("#catalogStatus"), /2099.01.01.1/);
    await page.click("#catalogStatus summary");
    assert.match(await page.innerText("#catalogStatus details"), /com\.android\.egg · (Назначение EN, Дата|Purpose EN, Date)/);
    await page.click('[data-do="x:knowledge_update:install"]');
    await page.waitForSelector("dialog[open]");
    assert.match(await page.innerText("dialog"), /SHA-256 a{64}/);
    await page.click('dialog [data-do="no"]');
    await page.waitForFunction(() => !busy);
    assert.equal(await page.evaluate(() => window.updatedCatalog), undefined);
    await page.click('[data-do="x:knowledge_update:install"]');
    await page.click('dialog [data-do="yes"]');
    await page.waitForSelector('[data-do="x:knowledge_update:reset"]');
    assert.equal(
      await page.evaluate(() => localInfo("com.android.egg")[3]),
      "Updated test",
    );
    await page.evaluate(() => {
      window.requestReset = window.clientRequest({
        payload: {
          id: 940,
          name: "knowledge_update",
          args: { action: "reset" },
        },
      });
    });
    await page.waitForSelector("dialog[open]");
    assert.match(await page.innerText("dialog"), /MCP/);
    await page.keyboard.press("Escape");
    await page.evaluate(() => window.requestReset);
    assert.deepEqual(await page.evaluate(() => window.lastReply), {
      id: 940,
      output: "cancelled",
      failed: true,
    });
    await page.click('[data-do="x:knowledge_update:reset"]');
    await page.click('dialog [data-do="yes"]');
    await page.waitForFunction(() => !busy);
    assert.equal(
      await page.evaluate(() => localInfo("com.android.egg")[3]),
      "Hidden mini-game",
    );
    await page.evaluate(() =>
      window.clientRequest({
        payload: {
          id: 941,
          name: "knowledge_update",
          args: { action: "install", digest: "0".repeat(64) },
        },
      }),
    );
    assert.deepEqual(await page.evaluate(() => window.lastReply), {
      id: 941,
      failed: true,
      output: "Редакция базы изменилась. Повторите проверку.",
    });
    assert(
      await page.evaluate(() => !window.updatedCatalog && !$("dialog").open),
    );
    await page.evaluate(() => {
      window.previousDevices = devices;
      devices = [...devices, ["TEST-B", "device"], ["TEST-OFF", "offline"]];
      render();
    });
    assert.equal(await page.locator("#zdevice option[value=TEST-OFF]").count(), 0);
    await page.selectOption("#zdevice", "TEST-B");
    await page.fill("#zotherProfile", "12");
    await page.click('[data-do="x:compare_devices"]');
    await page.waitForSelector("#deviceComparison");
    assert.equal(await page.locator("#deviceComparison tbody tr").count(), 50);
    assert.equal(await page.locator("#deviceComparison script").count(), 0);
    assert.match(await page.innerText("#deviceComparison"), /TEST-B · #12/);
    assert.match(await page.innerText("#deviceComparison tbody tr:first-child"), /aaa.only.right/);
    assert.equal(await page.locator("#deviceComparison tbody tr:first-child button").count(), 0);
    await page.click('[data-do="x:devicePage:1"]');
    assert(await page.evaluate(() => document.activeElement.id === "deviceComparison"));
    assert.doesNotMatch(await page.innerText("#deviceComparison"), /aaa.only.right/);
    await page.evaluate(() => {
      devices = window.previousDevices;
      delete window.previousDevices;
      report = "";
      render();
    });
    await page.check("#zdiffOnly");
    await page.click('[data-do="x:compare_packages"]');
    await page.waitForSelector("#pkgComparison");
    assert(
      await page.evaluate(
        () => JSON.parse(report).partial && JSON.parse(report).differencesOnly,
      ),
    );
    assert.equal(
      await page
        .locator("#pkgComparison danger, #pkgComparison script")
        .count(),
      0,
    );
    assert(
      (await page.textContent("#pkgComparison")).includes(
        "Unavailable <script>",
      ),
    );
    assert.equal(await page.locator(".cmpScroll thead button").count(), 3);
    await page.click('[data-do="x:cmpPage:1"]');
    assert((await page.textContent(".cmpScroll")).includes("example.PERM94"));
    await page.setViewportSize({ width: 512, height: 380 });
    assert(
      await page
        .locator(".cmpScroll")
        .evaluate(
          (el) =>
            el.clientWidth < el.scrollWidth && el.clientWidth < innerWidth,
        ),
    );
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.locator(".cmpScroll thead button").first().click();
    assert.equal(await page.inputValue("#query"), "org.example.app0002");
    await page.evaluate(async () => {
      window.compareMock = false;
      report = "";
      await mcpTool("select", { mode: "clear" });
      await mcpTool("details", { package: "" });
      await mcpTool("packages", { query: "" });
    });
    const privacyPlan = await page.evaluate(async () => {
      const args = {
        serial,
        user: 10,
        package: "org.example.app0002",
        preset: "background",
      };
      const preview = await mcpTool("privacy_profile", {
        ...args,
        action: "preview",
      });
      const rollback = await mcpTool("privacy_profile", {
        ...args,
        action: "preview_rollback",
      });
      return [
        analysisPanel(preview, ""),
        analysisPanel(rollback, ""),
        analysisPanel({ ...preview, verified: true }, ""),
      ];
    });
    assert(privacyPlan[0].includes("x:privacy_profile:apply:background"));
    assert(privacyPlan[1].includes("x:privacy_profile:rollback:background"));
    assert(
      privacyPlan[2].includes("x:privacy_profile:preview_rollback:background"),
    );
    assert(!privacyPlan[2].includes("x:privacy_profile:apply:background"));
    for (const name of ["apk_manifest", "apk_components"]) {
      const html = await page.evaluate(
        async (name) =>
          analysisPanel(
            await mcpTool(name, { package: "org.example.app0002", user: 10 }),
            "",
          ),
        name,
      );
      assert(html.includes("&#60;demo&#62;"));
      assert(!html.includes("<demo>"));
      assert(html.includes("0.apk"));
    }
    for (const name of [
      "predict_impact",
      "simulate_removal",
      "validate_plan",
    ]) {
      const result = await page.evaluate(async (name) => {
        const pkg = "org.example.app0002";
        const v = await mcpTool(name, {
          package: pkg,
          packages: [pkg],
          user: 10,
          to: "Disabled",
        });
        return [v.verdict, v.targets[0].to, analysisPanel(v, "")];
      }, name);
      assert.equal(result[0], "blocked");
      assert.equal(
        result[1],
        name === "validate_plan" ? "Disabled" : "Uninstalled",
      );
      assert(result[2].includes("&#60;policy&#62;"));
      assert(!result[2].includes("<bad>"));
      assert(result[2].includes("Уведомления"));
    }
    const health = await page.evaluate(async () =>
      analysisPanel(await mcpTool("system_health", { user: 10 }), ""),
    );
    assert(
      health.includes("Клавиатура") &&
        health.includes("Требуется проверка") &&
        health.includes("#10"),
    );
    assert(
      !health.includes("<private>") && health.includes("&#60;private&#62;"),
    );
    assert(health.includes("активные, отключённые"));
    assert(health.includes("При повторном чтении списки согласованы."));
    assert(health.includes("При повторном чтении остались расхождения."));
    const savedServiceState = await page.evaluate(()=>({tab,report}));
    await page.evaluate(()=>{tab=5;report="";render();});
    await page.fill("#zserviceQueries","lab.client lab.SHARED");
    await page.fill("#zserviceExclude","lab.one");
    await page.click('[data-do="x:profile_dependencies:services"]');
    await page.waitForFunction(()=>!busy && report.includes("service_impact"),null,{timeout:5000});
    const service=await page.evaluate(async()=>[JSON.parse(report),await mcpTool("profile_dependencies",{
      user:10,serviceQueries:["lab.client lab.SHARED"],exclude:["lab.one"]})]);
    assert.deepEqual(service[0],service[1]);
    assert.equal(service[0].rows[0].status,"alternative");
    assert((await page.innerText("main")).includes("Есть альтернатива"));
    await page.evaluate(v=>{tab=v.tab;report=v.report;render();},savedServiceState);
    console.log("PASS UI/MCP service alternatives");
    const profilePanel = await page.evaluate(async () => {
      const v = await mcpTool("profile_dependencies", {
        user: 10,
        packages: ["org.example.app0002", "org.example.app0003"],
      });
      return [v.inspected, analysisPanel(v, "")];
    });
    assert.equal(profilePanel[0], 1);
    assert(profilePanel[1].includes("несколько владельцев"));
    assert(profilePanel[1].includes("&#60;denied&#62;"));
    assert(!profilePanel[1].includes("<demo>"));
    const archiveReports = await page.evaluate(() => {
      const report = {
        package: "<pkg>",
        archiveId: "123",
        approvalDigest: "abc",
        targetUser: 0, otherProfiles: {10:"Disabled"}, installContextAvailable: true, profileIdentity: "matched", sourceGeneration: 12, targetGeneration: 12,
        versionCode: "42",
        versionCodeMajor: "2",
        verifiedFiles: 2,
        splitNames: ["<split>"],
        signers: ["<signer>"],
        packageMatches: true,
        abiSupported: true,
        sdkSupported: true,
        sameBuild: true,
      };
      const installed = {
        ...report,
        installedState: "Enabled", enabledSetting: 0, stopped: true,
        verifiedInstalledFiles: 2,
        pathsRechecked: true,
      };
      return [
        report,
        installed,
        { ...installed, pathsRechecked: false },
        { ...installed, verifiedInstalledFiles: 1 },
        { ...report, sdkSupported: null },
        { ...report, installContextAvailable: false },
        { ...report, profileIdentity: "legacy", sourceGeneration: null },
        { ...report, profileIdentity: "replaced", targetGeneration: 17 },
      ].map((r) => analysisPanel(r, ""));
    });
    assert(archiveReports[0].includes("#10 Отключено"));
    assert(archiveReports[5].includes("Установка заблокирована"));
    assert(archiveReports[6].includes("нет серийного номера профиля"));
    assert(archiveReports[7].includes("12 → 17"));
    assert(archiveReports[0].includes("Архив совместим"));
    assert(archiveReports[1].includes("Установка проверена"));
    assert(archiveReports[1].includes("После установки · Активно · По умолчанию"));
    assert(archiveReports[1].includes("«остановлено» · Да"));
    assert(!archiveReports[0].includes("После установки"));
    assert(
      archiveReports.slice(2).every((x) => x.includes("Требуется проверка")),
    );
    assert(archiveReports.every((x) => !/<(pkg|split|signer)>/.test(x)));
    const safePanels = await page.evaluate(() => [
      analysisPanel(
        {
          mode: "safe_apply",
          profile: 10,
          snapshot: "<id>",
          applied: true,
          kit: {
            folder: "<bad>",
            manifest: { serial: "TEST", profile: 10, profileGeneration: 42, packages: ["<pkg>"] },
          },
          steps: [
            { package: "<pkg>", to: "Disabled", health: { verdict: "ok" } },
          ],
        },
        "",
      ),
      analysisPanel(
        {
          mode: "emergency_restore",
          profile: 10,
          snapshot: "<id>",
          recovery: {
            verified: false,
            complete: false,
            finalScanError: "<offline>",
            items: [{ package: "<pkg>", verified: false, error: "<bad>", savedEnabled: 0, finalEnabled: 1, enabledSettingVerified: false }],
            health: { Err: "<failed>" },
          },
        },
        "",
      ),
    ]);
    assert(safePanels[0].includes("Изменения проверены"));
    assert(safePanels[1].includes("Операция не завершена"));
    assert(safePanels[1].includes("Режим включения 0 → 1"));
    assert(safePanels[1].includes("Исходный режим не подтверждён"));
    assert(safePanels[1].includes("Не удалось повторно прочитать профиль"));
    assert(!safePanels[1].includes("<offline>"));
    const incomplete = await page.evaluate(() =>
      analysisPanel(
        {
          mode: "emergency_restore",
          profile: 10,
          snapshot: "id",
          recovery: {
            verified: true,
            complete: false,
            health: { Ok: { verdict: "unknown" } },
          },
        },
        "",
      ),
    );
    assert(incomplete.includes("Проверьте состояние системы"));
    assert(
      safePanels[0].includes("restore.ps1") &&
        safePanels[0].includes("Серийный номер профиля 42") &&
        safePanels[0].includes("restore.sh"),
    );
    assert(safePanels.every((x) => !/<(pkg|id|bad|failed)>/.test(x)));
    const extraPanels = await page.evaluate(async () => {
      const o = await extra("oem_profile");
      const summary = analysisPanel(o, "");
      const versions = analysisPanel(
        {
          mode: "archive_versions",
          package: "<pkg>",
          profile: 0,
          versions: [
            {
              archiveId: "123",
              status: "unchecked",
              versionCode: "<unsafe>",
              sameBuild: true,
              files: 2,
              reusedBytes: 4,
              bytes: 5,
            },
            { archiveId: "122", status: "invalid", error: "<bad>" },
          ],
        },
        "",
      );
      const oldBuild = {
        props: { "ro.build.fingerprint": "old" },
        utc_ms: 1,
        meta: { profileGenerations: { 0: 0 } },
      };
      const nextBuild = {
        props: { "ro.build.fingerprint": "<new>" },
        utc_ms: 2,
        meta: {
          profileGenerations: { 0: 0 },
          firmware: {
            candidates: ["LineageOS", "crDroid"],
            basis: "multiple",
            properties: { "ro.lineage.version": "<unsafe>" },
            unreadable: [],
          },
        },
      };
      const ota = analysisPanel(
        otaComparison(
          oldBuild,
          nextBuild,
          0,
          { "com.test": "Disabled" },
          { "com.test": "Enabled" },
          [],
        ),
        "",
      );
      const versionsFor = (scan, codes) => ({
        ...scan, meta: {...scan.meta, versions: {0: codes}},
      });
      const changesByCode = otaComparison(
        versionsFor(oldBuild, {up:"9007199254740992",down:"10",gone:"1",same:5,bad:"<bad>",gap:"2"}),
        versionsFor(nextBuild, {up:"9007199254740993",down:"9",added:"0",same:"5",bad:"18446744073709551616"}),
        0,
        {up:"Enabled",down:"Enabled",gone:"Enabled",same:"Enabled",bad:"Enabled",gap:"Enabled"},
        {up:"Enabled",down:"Disabled",added:"Enabled",same:"Enabled",bad:"Enabled",gap:"Enabled"},
        [],
      );
      const groups = changesByCode.versionChanges;
      for (const [k, names] of Object.entries({
        higher:"up",lower:"down",added:"added",missing:"gone",unknown:"bad,gap",
      })) {
        if (groups[k].map((x) => x.package).join() !== names) throw Error(k);
      }
      if (changesByCode.compatibility.affected !== 4 ||
          changesByCode.compatibility.untestedChanges.length !== 4 ||
          !changesByCode.notices.includes("versions") ||
          changesByCode.versions.length !== 6)
        throw Error("version-only changes missing or counted twice");
      const originalLocale = pref.en;
      for (const en of [true,false]) {
        pref.en = en;
        for (const mode of ["ota_report","changes"]) {
          const html = otaPanel({...changesByCode,mode,
            transition:{declared:"sdkImage",bootChanged:true,slotChanged:null},
            recovery:{status:"restored",id:"<bad>",restored:[{package:"<bad>",before:"Disabled",after:"Enabled",current:"Disabled"}]}});
          if(mode==="ota_report" && (!html.includes(en?"SDK image replacement":"Замена образа SDK") ||
             !html.includes(en?"States restored":"Состояния восстановлены"))) throw Error("missing firmware evidence");
          if (html.includes("<bad>") || !html.includes(en?"Higher version code":"Код версии выше") ||
              !html.includes(en?"Lower version code":"Код версии ниже"))
            throw Error("invalid version comparison output");
        }
      }
      pref.en = originalLocale;
      for (const [generation, identity] of [
        [1, "replaced"],
        [null, "unknown"],
        ["0", "unknown"],
        [-1, "unknown"],
        [4294967296, "unknown"],
      ]) {
        const old = {
          ...oldBuild,
          meta: { profileGenerations: { 0: generation } },
        };
        const report = otaComparison(
          old,
          nextBuild,
          0,
          { demo: "Disabled" },
          { demo: "Enabled" },
          [],
        );
        if (
          report.profileIdentity !== identity ||
          report.changes !== null ||
          report.reactivated !== null ||
          report.compatibility.untestedChanges !== null ||
          report.versionChanges !== null ||
          !report.firmwareChanged ||
          !otaPanel(report).includes("—")
        )
          throw Error("unsafe profile comparison");
      }
      if (
        otaComparison(
          nextBuild,
          oldBuild,
          0,
          { demo: "Disabled" },
          { demo: "Enabled" },
          [],
        ).reactivated !== null
      )
        throw Error("reverse activation");
      for (const value of [" NULL ", "Unknown", " ? "]) {
        if (
          buildInfo({ props: { "ro.build.fingerprint": value } })
            .fingerprint !== null
        )
          throw Error("invalid fingerprint");
      }
      const readBuild = async (id) => {
        if (id === "broken") throw "schema";
        return {
          ...(id === "latest" ? nextBuild : oldBuild),
          ...(id === "replaced"
            ? { meta: { profileGenerations: { 0: 99 } } }
            : {}),
          users: [{ id: 0, issues: id === "incomplete" ? ["denied"] : [] }],
        };
      };
      const baseline = await otaBaseline(
        ["broken", "latest", "incomplete", "replaced", "correct"],
        "old",
        0,
        nextBuild,
        readBuild,
        () => false,
      );
      const noBaseline = await otaBaseline(
        ["latest", "incomplete"],
        "old",
        0,
        nextBuild,
        readBuild,
        () => false,
      );
      const cancelled = await otaBaseline(
        ["correct"],
        "old",
        0,
        nextBuild,
        readBuild,
        () => true,
      ).catch((e) => e);
      const previousDevice = d;
      let offlineCatalog, offlineKit;
      try {
        d = null;
        const offlineHtml = center((title, body) => body);
        offlineKit =
          offlineHtml.includes("x:recovery_kit") &&
          offlineHtml.includes("x:recovery_kit:verify") &&
          offlineHtml.includes("zverifyKit") &&
          offlineHtml.includes("zkitSerial") &&
          offlineHtml.includes("zkitProfile") &&
          offlineHtml.includes("zkitPackages");
        offlineCatalog = ["x:oem_catalog","x:oem_catalog:simulate","zoemSample"].every(s=>offlineHtml.includes(s));
        if (analysisPanel({mode:"activity",items:[{name:"<script>",time:"t",state:"failed",durationMs:0}]},"").includes("<script>"))
          throw Error("unsafe activity report");
      } finally {
        d = previousDevice;
      }
      const rules = analysisPanel(
        {
          mode: "oem_catalog",
          count: 36,
          families: [
            {
              family: "HMD",
              brands: ["Nokia"],
              properties: ["<unsafe>"],
              prefixes: ["com.hmd."],
            },
          ],
        },
        "",
      );
      const wasEnglish = pref.en;
      pref.en = true;
      const mixed = analysisPanel({
        family: "Unknown", components: {}, packages: [], evidence: {},
        families: ["Samsung","Google"], conflict: true, basis: "conflict",
      }, "");
      pref.en = wasEnglish;
      const audit = analysisPanel(
        {
          scope: "OEM audit",
          basis: "conflict",
          family: "Unknown",
          families: ["Samsung", "Google"],
          firmwareFamilies: ["Honor"],
          firmwareMismatch: true,
          firmwareUnreadable: ["<test>"],
          signals: [{ key: "vendor", value: "<test>", family: "Google" }],
          profiles: [
            {
              user: 10,
              complete: false,
              protected: [],
              roleProbeSkipped: true,
              work: true,
            },
          ],
          unreadable: ["ro.product.odm.brand"],
          conflict: true,
        },
        "",
      );
      const java = analysisPanel(
        {
          engine: "JADX",
          package: "demo",
          mode: "quality",
          quality: {
            markersBefore: 5,
            markersBest: 1,
            stubsBefore: 2,
            stubsBest: 0,
            improvedFiles: 1,
          },
          diagnosticCount: 1,
          diagnosticLines: [{ line: 2, offset: 17, message: "<diagnostic>" }],
          comparison: {
            best: "structured",
            alternatives: [{ mode: "structured", markers: 1 }],
          },
          javaFiles: 1,
          dexInputs: [{}],
          source: "<script>bad</script>",
          partial: true,
          diagnostics: "<b>bad</b>",
          next: 50,
        },
        "",
      );
      const x = {
        package: "demo",
        parts: [{ name: "<bad>", part: 0 }],
        dex: 0,
        descriptor: "<bad>",
      };
      const index = analysisPanel(
        { ...x, mode: "dex_methods", query: '"><bad>', rows: [x], next: 80 },
        "",
      );
      const compare = analysisPanel(
        { ...x, mode: "dex_compare", java: "<script>", smali: "<bad>" },
        "",
      );
      const resources = analysisPanel(
        {
          ...x,
          mode: "apk_resources",
          query: '"><bad>',
          kinds: { "<script>": 2 },
          next: 80,
          rows: [{ part: 0, value: "<bad>" }],
        },
        "",
      );
      const signatures = analysisPanel(
        {
          ...x,
          mode: "apk_certificates",
          parts: [{ split: "<bad>", signers: [{ subject: "<script>" }] }],
        },
        "",
      );
      const hit = analysisPanel(
        {
          mode: "dex_search",
          query: '"><bad>',
          hits: [{ path: "<bad>", snippet: "<script>" }],
          next: 101,
        },
        "",
      );
      const quality = analysisPanel(
        {
          mode: "dex_quality_report",
          alternatives: [],
          unresolved: [{ path: "<bad>", methodHints: [
            { line: 42, signature: "<script>", query: "X;-><init>(" },
          ] }],
        },
        "",
      );
      const exported = analysisPanel({ mode: "dex_export", path: "<bad>" }, "");
      const multi = analysisPanel(
        {
          ...x,
          mode: "dex_compare",
          jadxRetry:{quality:"inconsistent",java:"retry <script>",verified:false},
          reconstruction:{engine:"vineflowerRetry",format:"javaWithDex",source:"@69a <script>"},
          effects:{complete:true,events:[{pc:1690,op:"new-instance",reference:"<bad>",kind:"allocation",expression:"v0 = allocate(<bad>)",inputs:[{register:1,writePc:9,origin:{pc:5,op:"const/4",bits:"f"}}]}],
            handlers:[{start:0,end:1,target:2,type:"<script>"}]},
          allocationThrows: [{allocationPc:1690,allocationRegister:0,type:"<script>",throwPc:1692,throwRegister:43,throwValue:"null"}],
          alternatives: {
            versions: { cfr: "0.152", vineflower: "1.12.0" },
            dexHandlers: 1,
            jvmHandlers: 1,
            preserveHandlers: true,
            cfr: {
              status: "parsed",
              source: "<bad>",
              originalSource: "<script>",
              catchOrderRestored: true,
            },
            vineflower: { status: "stub", source: "<script>" },
            vineflowerRetry: {
              status: "pseudocode",
              source: "<bad>",
              explicitCatchAll: 5,
              uninitializedAllocations: [{ type: "<script>", local: 1 }],
            },
          },
        },
        "",
      );
      return [
        compare.includes("x:dex_compare:engines"),
        multi.includes("JADX FALLBACK") && multi.includes("retry &#60;script&#62;") && multi.includes("CFR 0.152") && multi.includes("Vineflower 1.12.0"),
        !/<bad>|<script>/.test(multi) &&
          multi.includes("const/4 0xf") && multi.includes("v0 = allocate(") && multi.includes("@69a new-instance") && multi.includes("@69a &#60;script&#62;") &&
          multi.includes("DroidTrimPseudo.allocateWithoutConstructor") &&
          multi.includes("ASTORE 1") &&
          multi.includes("0x69c  throw v43  // throw null") &&
          multi.includes("DEX 1 · JVM 1") &&
          multi.includes("исходный вывод CFR"),
        hit.includes("x:dex_sources:hit:0"),
        hit.includes("x:dex_search:next"),
        quality.includes("x:dex_sources:unresolved:0") &&
          quality.includes("x:dex_methods:stub:0:0") &&
          quality.includes(esc("42 · <script>")) && quality.includes(esc("X;-><init>(")),
        java.includes("x:dex_export:file"),
        java.includes("x:dex_search:best"),
        java.includes("x:dex_quality_report:show"),
        ![resources, signatures, hit, quality, exported].some((v) =>
          /<bad>|<script>/.test(v),
        ),
        signatures.includes("Не все подписи подтверждены"),
        resources.includes("x:apk_resources:next"),
        resources.includes("x:apk_resources:search"),
        index.includes("x:dex_compare:method:0"),
        index.includes("x:dex_methods:next"),
        compare.includes("x:dex_references:selected"),
        compare.includes("x:dex_compare:variant:simple"),
        analysisPanel(
          {
            ...x,
            mode: "dex_references",
            rows: [{ ...x, target: "<bad>", caller: "demo" }],
          },
          "",
        ).includes("x:dex_methods:target:0"),
        ![index, compare].some((v) => /<bad>|<script>/.test(v)),
        audit.includes("Разные семейства") &&
          audit.includes("Samsung, Google") &&
          audit.includes("Подсказки по префиксам отключены") &&
          audit.includes("Honor") &&
          audit.includes("расходятся") &&
          audit.includes(esc("<test>")),
        !audit.includes("<test>") && mixed.includes("Package prefix hints are disabled"),
        offlineKit,
        offlineCatalog,
        versions.includes("x:archive_transfer:export:123") &&
          !versions.includes("x:archive_transfer:export:122"),
        versions.includes("x:verify_apk:123") &&
          !versions.includes("x:verify_apk:122") &&
          !versions.includes("x:install_apk:") &&
          !/<pkg>|<unsafe>|<bad>/.test(versions),
        baseline?.id === "correct" &&
          noBaseline === null &&
          cancelled === "cancelled",
        ota.includes("Снова активны") &&
          ota.includes("Отпечаток сборки изменился"),
        ota.includes("LineageOS") &&
          ota.includes("crDroid") &&
          !ota.includes("<unsafe>") &&
          !ota.includes("<new>"),
        audit.includes("Противоречивые признаки"),
        rules.includes("Nokia") &&
          rules.includes("com.hmd.") &&
          !rules.includes("<unsafe>"),
        audit.includes("Неполные данные"),
        audit.includes("Проверка ролей пропущена"),
        audit.includes("ro.product.odm.brand"),
        java.includes("x:dex_sources:jump:17"),
        !java.includes("<diagnostic>"),
        java.includes("5 → 1"),
        java.includes("x:dex_sources:variant:structured"),
        java.includes("x:decompile_dex:quality"),
        summary.includes("Samsung"),
        summary.includes("70000") &&
          analysisPanel({ installed: true, engine: "JADX", noticeFile: "<file>", noticeSha256: "123" }, "")
            .includes(esc("<file>") + "\nSHA-256 123"),
        !java.includes("<script>"),
        !java.includes("<b>bad"),
        java.includes("x:dex_sources:next"),
        java.includes("x:decompile_dex:fallback"),
      ];
    });
    assert(extraPanels.every(Boolean));
    const pixels = await page.evaluate(async () => {
      const icon = renderVector([
        `E: vector (line=1)
  A: android:viewportWidth(1)=(type 0x4)0x42c80000
  A: android:viewportHeight(2)=(type 0x4)0x42c80000
  E: group (line=2)
    A: android:translateX(3)=(type 0x4)0x42480000
    E: group (line=3)
      A: android:scaleX(4)=(type 0x4)0x40000000
      E: path (line=4)
        A: android:pathData(5)="M0 20H15V80H0Z"
        E: aapt:attr (line=5)
          A: name="android:fillColor"
          E: gradient (line=6)
            A: android:startColor(6)=(type 0x1c)0xffff0000
            A: android:endColor(7)=(type 0x1c)0xff0000ff
            A: android:endX(8)=(type 0x4)0x41700000
  E: path (line=7)
    A: android:pathData(5)="M25 25H45V75H25Z"
    A: android:fillColor(6)=(type 0x1c)0xff00ff00`,
      ]);
      const img = new Image();
      img.src = icon;
      await img.decode();
      const c = document.createElement("canvas").getContext("2d");
      c.drawImage(img, 0, 0);
      return [30, 65, 108].map((x) =>
        Array.from(c.getImageData(x, 60, 1, 1).data),
      );
    });
    assert.deepEqual(pixels[0], [0, 255, 0, 255]);
    assert(pixels[1][0] > 200 && pixels[2][2] > 200);
    assert.deepEqual(analysis, [true, true, true]);
    await page.click("[data-do=tab5]");
    await page.click('[data-do="x:reactivation_history"]');
    await page.waitForSelector('[data-do="x:reactivation_history:ack:0"]');
    assert((await page.innerText("main")).includes("<old>"));
    assert.equal(await page.locator("main old").count(), 0);
    assert((await page.innerText("nav")).includes("Центр · 1"));
    await page.click('[data-do="x:reactivation_history:ack:0"]');
    await page.waitForFunction(() => !busy);
    assert.equal(
      await page.locator('[data-do="x:reactivation_history:ack:0"]').count(),
      0,
    );
    assert(!(await page.innerText("nav")).includes("Центр · 1"));
    await page.click('[data-do="x:close"]');
    await page.fill("#zperfSamples", "3");
    await page.fill("#zperfInterval", "1100");
    await page.click('[data-do="x:performance:record"]');
    await page.waitForSelector(".perfGrid");
    assert.equal(await page.locator(".perfGraph circle").count(), 2);
    assert.equal(await page.locator(".perfGraph line").count(), 0);
    const readings = page.locator(".perfReadings summary").first();
    await readings.focus();
    await page.keyboard.press("Enter");
    const table = page.getByRole("table", { name: "CPU · %" });
    await table.waitFor({ timeout: 3000 });
    assert.equal(await table.getByRole("columnheader").count(), 3);
    assert.deepEqual(await table.getByRole("rowheader").allTextContents(), ["1","2","3"]);
    assert.deepEqual(await table.locator("tbody td:last-child").allTextContents(), ["30","Счётчик уменьшился","10"]);
    await page.keyboard.press("Space");
    assert.equal(await table.isVisible(), false);
    const gapText = await page.innerText(".perfGrid");
    assert.match(gapText, /Счётчик уменьшился · № 2/);
    assert.match(gapText, /Нет доступа · № 2/);
    assert.match(gapText, /Причина неизвестна · № 2/);
    assert(!gapText.includes("<test>"));
    assert.match(await page.evaluate(() => {
      const saved = pref.en;
      try {
        pref.en = true;
        return performancePanel({
          summary: {}, samples: [{counterIssues: {cpuPct: "denied"}}],
        });
      } finally {
        pref.en = saved;
      }
    }), /Access denied · № 1/);
    assert.equal(await page.locator("main test").count(), 0);
    await page.locator('[data-do="x:performance:history"]').last().click();
    await page.waitForSelector("#zperfBefore");
    assert.equal(await page.inputValue("#zperfBefore"), "first");
    assert.equal(await page.locator('[data-do^="x:performance:compare:"]').count(), 1);
    await page.selectOption("#zperfBefore", "last");
    await page.waitForFunction(() => !busy && JSON.parse(report).before === "last");
    assert.equal(await page.locator('[data-do^="x:performance:compare:"]').count(), 0);
    await page.waitForFunction(() => document.activeElement.id === "zperfBefore");
    await page.click('[data-do="x:performance:show:1"]');
    await page.waitForSelector(".perfGrid");
    assert.equal(await page.evaluate(() => JSON.parse(report).id), "other");
    await page.locator('[data-do="x:performance:history"]').last().click();
    await page.waitForSelector("#zperfBefore");
    await page.selectOption("#zperfBefore", "last");
    await page.waitForFunction(() => !busy && JSON.parse(report).before === "last");
    await page.selectOption("#zperfBefore", "first");
    await page.waitForFunction(() => !busy && JSON.parse(report).before === "first");
    await page.click('[data-do="x:performance:compare:0"]');
    await page.waitForFunction(() => !busy);
    assert((await page.innerText("main")).includes("Δ -20"));
    await page.click('[data-do="x:close"]');
    await page.fill("#zperfSamples", "3");
    await page.fill("#zperfInterval", "1100");
    await page.fill("#zperfPackage", "org.app");
    await page.click('[data-do="x:performance:record"]');
    await page.waitForSelector(".perfGrid");
    assert.equal(await page.locator(".perfGraph").count(), 14);
    assert((await page.textContent("main")).includes("<service>"));
    assert((await page.textContent("main")).includes("<proc>"));
    assert.equal(await page.locator("main proc, main service").count(), 0);
    await page.click('[data-do="x:close"]');
    const privacy = await page.evaluate(() =>
      analysisPanel(
        {
          mode: "privacy_report",
          package: "org.example",
          profile: 0,
          observedAt: 1000,
          issues: ["<partial>"],
          parts: [
            {
              startup: [{ receiver: "<boot>", action: "BOOT_COMPLETED" }],
              sdkHints: ["example.sdk"],
              urlHosts: ["example.org"],
              requested: ["PERM"],
            },
          ],
          android: {
            appOps: {
              modes: [{ op: "CAMERA", mode: "ignore" }],
              events: [{ op: "READ_SMS", kind: "rejection", when: "1s ago" }],
            },
            permissions: { install: {}, runtime: { MIC: false } },
          },
        },
        "",
      ),
    );
    assert(
      privacy.includes("&#60;partial&#62;") &&
        privacy.includes("&#60;boot&#62;"),
    );
    assert(
      privacy.includes("CAMERA · ignore") &&
        privacy.includes("example.org") &&
        privacy.includes("1s ago"),
    );
    await page.evaluate(() => {
      window.oldPolicy = d.policy;
      d.policy = "advanced";
      report = JSON.stringify({
        mode: "privacy_report",
        package: "org.example.app0002",
        profile: 10,
        observedAt: 1000,
        parts: [],
        issues: [],
        android: {},
      });
      render();
    });
    const savedPrivacy = await page.evaluate(() => {
      const previous = {selection:[...selected],report};
      selected = new Set(["org.example.app0002","org.example.app0004"]);
      render();
      return previous;
    });
    await page.click('[data-do="x:privacy_profile:preview:group"]');
    await page.waitForSelector("#privacyGroupHeading");
    const viaUI = await page.evaluate(()=>JSON.parse(report));
    const viaMCP = await page.evaluate(()=>mcpTool("privacy_profile",{
      serial,user:10,package:"org.example.app0002",additionalPackages:["org.example.app0004"],
      preset:"background",action:"preview",
    }));
    assert.deepEqual(viaMCP,viaUI);
    assert.deepEqual(viaUI.plans.map(p=>p.package),["org.example.app0002","org.example.app0004"]);
    const cdpScale = await page.context().newCDPSession(page);
    for(const scale of [1.25,1.5,1.75,2,2.25,2.5]){
      await cdpScale.send("Emulation.setDeviceMetricsOverride",{
        width:Math.floor(1280/scale),height:Math.floor(720/scale),deviceScaleFactor:scale,mobile:false,
      });
      await page.click('[data-do="x:privacy_profile:apply:group"]');
      const modal = page.locator("dialog[open]");
      await modal.waitFor();
      assert((await modal.innerText()).includes(viaUI.digest));
      assert.equal(await page.evaluate(()=>devicePixelRatio),scale);
      assert(await page.evaluate(()=>document.activeElement.dataset.do==="no"));
      const button = await modal.locator('[data-do="no"]').boundingBox();
      assert(button && button.y>=0 && button.y+button.height<=Math.floor(720/scale)+1);
      await page.keyboard.press("Escape");
      await page.waitForFunction(()=>!busy);
      assert.equal(await page.evaluate(()=>window.privacyWrite),undefined);
    }
    await cdpScale.send("Emulation.clearDeviceMetricsOverride");
    await cdpScale.detach();
    await page.setViewportSize({width:1280,height:720});
    await page.evaluate(saved=>{
      selected = new Set(saved.selection);
      report = saved.report;
      render();
    },savedPrivacy);
    console.log("PASS UI/MCP group preview, keyboard refusal and six emulated display scales");
    await page.click('[data-do="x:privacy_profile:preview:background"]');
    await page.click('[data-do="x:privacy_profile:apply:background"]');
    await page.click("dialog [data-do=no]");
    await page.waitForFunction(() => !busy);
    assert.equal(await page.evaluate(() => window.privacyWrite), undefined);
    await page.click('[data-do="x:privacy_profile:apply:background"]');
    await page.click("dialog [data-do=yes]");
    await page.waitForFunction(() => !busy);
    assert.equal(await page.evaluate(() => window.privacyWrite), "profile-1");
    await page.click(
      '[data-do="x:privacy_profile:preview_rollback:background"]',
    );
    await page.waitForSelector(
      '[data-do="x:privacy_profile:rollback:background"]',
    );
    await page.evaluate(() => {
      d.policy = window.oldPolicy;
      report = "";
      render();
    });
    const replay = await page.evaluate(() => {
      const fixture = {
        mode: "archive_transfer",
        action: "import",
        archiveId: "12345",
        package: "org.example.app",
        files: [{}],
      };
      return [false, true].map((replayed) =>
        analysisPanel({ ...fixture, replayed }, ""),
      );
    });
    assert.match(replay[0], /Копия добавлена|Backup imported/);
    assert.match(replay[1], /Копия уже импортирована|Existing import verified/);
    assert(replay.every((panel) => panel.includes("12345")));
    await page.click('[data-do="x:inspect_archive"]');
    await page.waitForSelector("#archiveCheck");
    await page.click("#archiveCheck details summary");
    const inspected = await page.locator("#archiveCheck").innerText();
    assert(
      inspected.includes("org.example.external") &&
        inspected.includes("123abc"),
    );
    assert(inspected.includes("<img src=bad>.apk"));
    assert(inspected.includes("<img src=abi>"));
    for (const text of ["<img src=module>", "SDK min · 28", "<img src=feature> ≥ 2", "DE", "tablet"])
      assert(inspected.includes(text), text);
    assert.equal(inspected.match(/(?:Variant|Вариант) 0/g)?.length, 2);
    assert.equal(await page.locator("#archiveCheck img").count(), 0);
    assert(!inspected.includes("src=chosen"));
    await page.fill("#zapksCountry", "de");
    await page.fill("#zapksGroups", "phone, tablet");
    await page.click('[data-do="x:inspect_archive:device"]');
    await page.waitForFunction(() => document.querySelector("#archiveCheck")?.textContent.includes("<img src=chosen>.apk"));
    assert.match(await page.locator("#archiveCheck").innerText(), /DE · (?:Группы|Groups) phone, tablet/);
    assert((await page.locator("#archiveCheck").innerText()).includes("x86_64 → <img src=arch>"));
    assert((await page.locator("#archiveCheck").innerText()).includes("420 dpi"));
    assert((await page.locator("#archiveCheck").innerText()).includes("320 dpi"));
    assert((await page.locator("#archiveCheck").innerText()).includes("ASTC → ETC2 → <IMG SRC=TEXTURE>"));
    assert((await page.locator("#archiveCheck").innerText()).includes("<img src=physical>.apk"));
    assert.equal(await page.locator("#archiveCheck img").count(), 0);
    const expansion = await page.evaluate(() => {
      const area = document.createElement("section");
      area.innerHTML = analysisPanel({
        mode: "inspect_archive", package: "org.test", files: [], verification: { versionCode: "1" },
        format: "XAPK", skipped: 0,
        xapk: { expansions: [{name:"<img src=obb>",target:"<img src=target>",bytes:123,sha256:"<img src=sha>"}] },
      }, "{}");
      return [area.textContent, area.querySelectorAll("img").length];
    });
    assert.match(expansion[0], /подлинность OBB|authenticate OBB/);
    assert(expansion[0].includes("<img src=obb>") && expansion[0].includes("SHA-256"));
    assert.equal(expansion[1],0);
    for (const indexed of [true, false]) {
      const [text, images] = await page.evaluate((indexed) => {
        const area = document.createElement("section");
        area.innerHTML = analysisPanel({
          mode: "inspect_archive", package: "org.test", files: [], verification: { versionCode: "1" },
          format: "APKM", skipped: 0,
          apkm: indexed ? {version: 5, minSdk: "<img src=unsafe>", indexSha256: "<img src=index>"} : undefined,
        }, "{}");
        return [area.textContent, area.querySelectorAll("img").length];
      }, indexed);
      assert.match(text, /Подпись контейнера APKM не проверялась|APKM container signature was not checked/);
      assert.match(text, indexed ? /APKM 5.*min SDK <img src=unsafe>.*<img src=index>/ : /info.json отсутствует|No info.json found/);
      assert.equal(images, 0);
    }
    const rules = await page.evaluate(() => {
      const el = document.createElement("section");
      el.innerHTML = splitRulesPanel({splitRules: [
        {split:"", isSplitRequired:true, requiredTypes:["base__abi","base__density"]},
        {split:"<img src=split>", dependencies:["<img src=dep>"], providedTypes:["<img src=type>"]},
      ]});
      return [el.textContent, el.querySelectorAll("img").length];
    });
    assert.match(rules[0], /base__abi, base__density/);
    assert.match(rules[0], /<img src=dep>/);
    assert.equal(rules[1], 0);
    const deliveryCodes = [
      "invalid-split-rules", "incomplete-split-set",
      "abi-mismatch", "ambiguous-sdk", "country-or-device-group",
      "indexed-apks-required", "invalid-multi-abi", "manifest-sdk",
      "missing-abis", "missing-base", "missing-compatible-split",
      "missing-features", "missing-module-master", "missing-required-split",
      "missing-variants", "no-unique-variant", "texture-mismatch",
      "unavailable-dependency", "unknown-abi", "unknown-abis", "unknown-delivery",
      "unknown-density", "unknown-locale", "unknown-sdk",
      "unknown-texture-support", "unsupported-targeting",
    ];
    const delivery = await page.evaluate((codes) => {
      const old = pref.en;
      try {
        return [false, true].map((en) => {
          pref.en = en;
          const element = document.createElement("section");
          element.innerHTML = analysisPanel({
            mode: "inspect_archive", package: "org.test", files: [],
            verification: { versionCode: "1" }, format: "APKS", skipped: 0,
            selection: {status:"unknown", reason:"missing-features",
              physicalDisplay:{densityDpi:420, reason:"unknown-locale"}},
          }, "{}");
          return {
            rendered: element.textContent,
            descriptions: codes.map(archiveSelectionReason),
            fallback: archiveSelectionReason("<img src=unexpected>"),
          };
        });
      } finally {
        pref.en = old;
      }
    }, deliveryCodes);
    assert.match(delivery[0].rendered, /Неполный список возможностей.*языки устройства/s);
    assert.match(delivery[1].rendered, /Android feature list incomplete.*device languages/s);
    for (const [i, code] of deliveryCodes.entries()) {
      for (const lang of delivery) {
        assert(lang.descriptions[i].includes("<code>" + code + "</code>"));
        assert(!lang.fallback.includes("<img"));
      }
      assert.notEqual(delivery[0].descriptions[i], delivery[1].descriptions[i]);
    }
    console.log("PASS", deliveryCodes.length, "APKS selection reasons in RU/EN");
    await page.click('[data-do="x:close"]');
    await page.fill("#ztransferPackage", "org.example.app0002");
    await page.fill("#zgeneration", "123");
    await page.click('[data-do="x:archive_transfer:export"]');
    const secretFields = page.locator("dialog input[type=password]");
    assert.equal(await secretFields.count(), 2);
    await secretFields.first().fill("test-mismatch-value");
    await secretFields.last().fill("different");
    await page.click("dialog [data-do=yes]");
    await page.waitForFunction(() => !busy);
    assert.equal(await secretFields.count(), 0);
    assert(
      !(await page.evaluate(() =>
        JSON.stringify(localStorage).includes("test-mismatch-value"),
      )),
    );
    await page.fill("#ztransferPackage", "org.example.app0002");
    await page.click('[data-do="x:archive_transfer:import"]');
    assert.equal(await secretFields.count(), 1);
    await page.click("dialog [data-do=no]");
    await page.waitForFunction(() => !busy);
    assert.equal(await secretFields.count(), 0);
    await page.evaluate(() => {
      window.remote = window.clientRequest({payload: {
        id: 488, name: "archive_transfer", args: {serial:"offline-lab", user:0, package:"org.example.app0002",action:"import"},
      }});
    });
    await secretFields.first().fill("transfer-test-value");
    await page.click("dialog [data-do=yes]");
    await page.waitForFunction(() => !!window.finishTransfer);
    assert.equal(await secretFields.count(), 0);
    const during = await page.evaluate(async () => {
      window.progressEvent({payload:{id:op-1,serial:"",entry:{transfer:"import",stage:"store"}}});
      await window.clientRequest({payload:{id:489,name:"status",args:{}}});
      const result = window.lastReply.output;
      const prior = pref.en;
      pref.en = true;
      const english = logLine(events.at(-1));
      pref.en = false;
      const russian = logLine(events.at(-1));
      pref.en = prior;
      return [result, english, russian, JSON.stringify(events.at(-1))];
    });
    assert.equal(during[0].busy, true);
    assert.deepEqual(during[0].transferProgress, {transfer:"import",stage:"unlock",status:"running",ms:120});
    assert.match(during[0].phase, /Проверка пароля|Unlocking archive/);
    assert.match(during[1], /Unlocking archive/);
    assert.match(during[2], /Проверка пароля/);
    assert(!JSON.stringify(during).includes("transfer-test-value"));
    assert(!during[3].includes("offline-lab"));
    await page.evaluate(async () => {
      window.finishTransfer();
      await window.remote;
      delete window.finishTransfer;
    });
    assert.equal(await page.evaluate(() => overview().transferProgress), undefined);
    console.log("PASS offline import stage, stale event, status, RU/EN and redaction");
    await page.click('[data-do="x:analyze_device"]');
    await page.waitForSelector("#result");
    await page.click('[data-do="x:close"]');
    await page.evaluate(() => (document.querySelector("main").scrollTop = 0));
    await page.click('[data-do="x:clientAccess"]');
    await page.waitForSelector("#clientArgs");
    assert.deepEqual(JSON.parse(await page.textContent("#clientArgs")), [
      "--mcp",
      "--access",
      "inspect",
    ]);
    await page.fill("#zclientNames", "status, knowledge");
    assert(!(await page.isVisible("#clientArgs")));
    await page.click('[data-do="x:clientAccess:preview"]');
    await page.waitForSelector("#clientArgs");
    assert.deepEqual(JSON.parse(await page.textContent("#clientArgs")), [
      "--mcp",
      "--access",
      "inspect",
      "--allow-tools",
      "status,knowledge",
    ]);
    await page.fill("#zclientNames", "");
    await page.selectOption("#zclientMode", "reference");
    await page.click('[data-do="x:clientAccess:preview"]');
    await page.waitForSelector("#clientArgs");
    assert.deepEqual(JSON.parse(await page.textContent("#clientArgs")), [
      "--mcp",
      "--access",
      "reference",
    ]);
    assert.equal(
      await page.evaluate(() => JSON.parse(report).active.mode),
      "off",
    );
    await page.click('[data-do="x:close"]');
    await page.click('[data-do="x:reference"]');
    await page.waitForSelector("#referencePanel");
    await page.click('[data-do="x:reference:read:0"]');
    await page.waitForFunction(() =>
      document
        .querySelector("#referenceText")
        ?.textContent.includes("# Локальный MCP"),
    );
    assert.equal(await page.locator("#referenceText unsafe").count(), 0);
    await page.selectOption("#zrefTool", "compare_packages");
    await page.click('[data-do="x:reference:tool"]');
    await page.waitForFunction(() =>
      document.querySelector("#referenceText")?.textContent.startsWith("{"),
    );
    assert.equal(
      JSON.parse(await page.textContent("#referenceText")).name,
      "compare_packages",
    );
    await page.selectOption("#zrefPrompt", "compare-apps");
    await page.fill("#zref-package", "org.a");
    await page.fill("#zref-other", "org.b");
    await page.click('[data-do="x:reference:get"]');
    await page.waitForFunction(() =>
      document
        .querySelector("#referenceText")
        ?.textContent.includes("Только чтение"),
    );
    assert.match(await page.textContent("#referenceText"), /org\.a.*org\.b/);
    await page.click('[data-do="x:close"]');
    await page.screenshot({ path: "docs/center.png" });
    await page.evaluate(()=> { d.roleIssues[user.id]=[]; });
    await page.click('[data-do="x:recommend"]');
    await page.waitForSelector(".reportList");
    await page.locator(".reportList button").first().click();
    await page.evaluate(()=> { d.roleIssues[user.id]=["example <role>"]; });
    assert.equal(await page.locator(".item").count(), 1);
    await page.click("[data-do=reset]");
    await page.click("[data-do=uad]");
    await page.click("#check");
    assert.match(await page.innerText("footer"), /3333/);
    await page.click("[data-do=reset]");
    await page.click(".item b");
    await page.screenshot({ path: "docs/dark.png" });
    await page.click("[data-do=tab3]");
    await page.click("#light");
    await page.selectOption("#language","en");
    await page.click("[data-do=tab0]");
    await page.setViewportSize({ width: 853, height: 480 });
    await page.screenshot({ path: "docs/light.png" });
    await page.fill("#query", "app4999");
    assert.equal(await page.locator(".item").count(), 1);
    assert.ok((await page.innerText("footer")).includes("3332"));
    await page.evaluate(() => {
      window.holdStartup = true;
      window.startedBridge = 0;
      window.waitingBridge = connectMcp(Promise.resolve());
    });
    await page.waitForFunction(() => !!window.releaseStartup);
    assert.equal(await page.evaluate(() => window.startedBridge), 0);
    assert.equal(await page.evaluate(async () => {
      window.releaseStartup();
      await window.waitingBridge;
      window.holdStartup = false;
      return window.startedBridge;
    }), 1);
    console.log("PASS readiness requires a live page after preflight");
    // Hold startup open and deliver cancellation before dispatch.
    for (const method of ["notification", "tool"]) {
      const queued = await page.evaluate(async (method) => {
        const original = window.clientRequest;
        let release;
        await connectMcp(new Promise((resolve) => (release = resolve)));
        window.auditCalls = [];
        const oldBusy = busy;
        const oldStop = stop;
        busy = true;
        stop = false;
        const pending = window.clientRequest({
          payload: { id: 501, name: "navigate", args: { page: "about" } },
        });
        await window.clientRequest({
          payload:
            method === "notification"
              ? { cancel: 501 }
              : { id: 502, name: "cancel", args: {} },
        });
        const syncStopped = stop;
        busy = oldBusy;
        stop = oldStop;
        release();
        await pending;
        window.clientRequest = original;
        return [syncStopped, window.auditCalls, window.lastReply, tab];
      }, method);
      assert.deepEqual(queued, [
        false,
        [],
        { id: 501, failed: true, output: "cancelled" },
        0,
      ]);
    }
    await page.evaluate(() => {
      window.savedUpdate = [latest, pref.manual, releasePlan, tab];
      window.releaseFixtures = {
        rollback: {
          tag: "v1.4.0",
          channel: "rollback",
          name: "old.exe",
          digest: "a".repeat(64),
          sha256: "c".repeat(64),
          commit: "a".repeat(40),
        },
        preview: {
          tag: "v2.0.0-rc.2",
          channel: "preview",
          name: "rc.exe",
          digest: "b".repeat(64),
          sha256: "d".repeat(64),
          commit: "b".repeat(40),
        },
      };
      releasePlan = { tag: "2.0.1", channel: "stable", digest: "e".repeat(64) };
      pref.manual = false;
      latest = "2.0.1";
      window.remote = window.clientRequest({
        payload: { id: 503, name: "update", args: { target: "install" } },
      });
    });
    await page.waitForSelector("dialog[open]");
    assert.match(await page.innerText("dialog"), /Install 2\.0\.1/);
    await page.evaluate(() => {
      latest = "2.0.2";
    });
    await page.click("dialog [data-do=yes]");
    await page.evaluate(async () => {
      await window.remote;
    });
    assert.deepEqual(await page.evaluate(() => window.auditCalls), []);
    assert.deepEqual(await page.evaluate(() => window.lastReply), {
      id: 503,
      failed: true,
      output: "Version changed. Check for updates again.",
    });
    await page.evaluate(() => {
      tab = 3;
      render();
    });
    await page.click('[data-do="release:preview"]');
    await page.waitForFunction(() => releasePlan?.channel === "preview");
    assert.match(await page.innerText("body"), /v2\.0\.0-rc\.2/);
    await page.click('[data-do="install"]');
    await page.waitForSelector("dialog[open]");
    assert.match(await page.innerText("dialog"), /unstable/);
    assert.match(await page.innerText("dialog"), /Commit b{40}/);
    await page.click("dialog [data-do=no]");
    await page.waitForFunction(() => !document.querySelector("dialog").onclose);
    await page.evaluate(async () => {
      await window.clientRequest({
        payload: {
          id: 504,
          name: "update",
          args: { target: "check", channel: "rollback" },
        },
      });
    });
    assert.equal(
      await page.evaluate(() => window.lastReply.output.release.tag),
      "v1.4.0",
    );
    await page.evaluate(async () => {
      await window.clientRequest({
        payload: {
          id: 505,
          name: "update",
          args: {
            target: "install",
            channel: "rollback",
            expectedDigest: "f".repeat(64),
          },
        },
      });
    });
    assert.equal(await page.evaluate(() => window.lastReply.failed), true);
    assert.equal(await page.evaluate(() => window.installerRequest), undefined);
    await page.evaluate(() => {
      window.remote = window.clientRequest({
        payload: {
          id: 506,
          name: "update",
          args: {
            target: "install",
            channel: "rollback",
            expectedDigest: "a".repeat(64),
          },
        },
      });
    });
    await page.waitForSelector("dialog[open]");
    assert.match(await page.innerText("dialog"), /Downgrading/);
    assert.match(await page.innerText("dialog"), /Commit a{40}/);
    assert.match(await page.innerText("dialog"), /c{64}/);
    await page.click("dialog [data-do=yes]");
    await page.evaluate(async () => {
      await window.remote;
      [latest, pref.manual, releasePlan, tab] = window.savedUpdate;
      render();
    });
    assert.deepEqual(await page.evaluate(() => window.installerRequest), {
      kind: "app",
      locale: "en-US",
      channel: "rollback",
      install: "a".repeat(64),
      clientId: 506,
    });
    assert.equal(
      await page.evaluate(() => window.lastReply.output.installerLaunched),
      true,
    );
    const target = { serial: "TEST-A", user: 10 };
    const pkg = "org.example.app0002";
    const batch = { ...target, packages: [pkg] };
    await page.evaluate(() => {
      window.savedAccess = d.policy;
      d.policy = "advanced";
      const removed = rows.find((r) => r.p === "org.example.app0004");
      window.restoreFixture = {
        package: removed.p, versionCode: "1", signers: ["test"],
        archiveId: "123", approvalDigest: "a".repeat(64),
        sameBuild: true, abiSupported: true, sdkSupported: true,
        packageMatches: true, targetUser: 10, otherProfiles: {0:"Disabled"}, installContextAvailable: true, profileIdentity: "matched", sourceGeneration: 12, targetGeneration: 12,
      };
      window.oldPackageState = removed.s;
      removed.s = user.rows[removed.p] = "Uninstalled";
    });
    const install = { ...target, package: "org.example.app0004", archiveId: "123" };
    for (const change of [
      { installContextAvailable: false }, { package: "other" },
      { targetUser: 0 }, { otherProfiles: null }, { otherProfiles: {10:"Enabled"} },
      { otherProfiles: {0:"Unknown"} }, { otherProfiles: {"<bad>":"Disabled"} },
      { profileIdentity: "unknown" }, {sourceGeneration: 15}, {targetGeneration: 15},
      {profileIdentity: "legacy",sourceGeneration: 12},
      { archiveId: "124" }, { approvalDigest: "" }, { sameBuild: false },
      { sdkSupported: false }, { abiSupported: false }, { packageMatches: false },
    ]) {
      const failed = await page.evaluate(async ({ change, install }) => {
        const previous = window.restoreFixture;
        window.restoreFixture = { ...previous, ...change };
        window.auditCalls = [];
        await window.clientRequest({payload: {id: 599, name: "install_apk", args: install}});
        window.restoreFixture = previous;
        return [window.lastReply, window.auditCalls, $("dialog").open];
      }, { change, install });
      assert.deepEqual(failed, [
        { id: 599, failed: true, output: "Incompatible archive" }, ["Probe"], false,
      ]);
    }
    const mismatch = await page.evaluate(async (args) => {
      const fixture = window.restoreFixture;
      window.restoreFixture = {...fixture,profileIdentity:"replaced",sourceGeneration:15};
      window.auditCalls=[];
      await window.clientRequest({payload:{id:598,name:"install_apk",args}});
      const state = [window.lastReply, window.auditCalls, $("dialog").open, stale];
      stale=false;
      window.restoreFixture=fixture;
      return state;
    }, install);
    assert.deepEqual(mismatch, [
      {id:598,failed:true,output:"Android profile was replaced. Restore blocked."},
      ["Probe"],false,true,
    ]);
    await page.evaluate((args)=>{
      window.originalArchive = window.restoreFixture;
      window.restoreFixture={...window.originalArchive,profileIdentity:"legacy",sourceGeneration:null};
      window.auditCalls=[];
      window.remote=window.clientRequest({payload:{id:597,name:"install_apk",args}});
    },install);
    await page.waitForSelector("dialog[open]");
    assert.match(await page.innerText("dialog"),/Original profile identity is unverified/);
    assert.match(await page.innerText("dialog"),/Package in other profiles · #0 Disabled/);
    assert.equal(await page.evaluate(() => overview().confirmationStage), "installApk");
    await page.click("dialog [data-do=no]");
    assert.deepEqual(await page.evaluate(async ()=>{
      await window.remote;
      window.restoreFixture=window.originalArchive;
      return [window.lastReply,window.auditCalls];
    }),[{id:597,failed:true,output:"cancelled"},["Probe"]]);
    console.log("PASS archive identity mismatch and legacy cancellation");
    await require("./apply-plan.cjs")(page, batch);
    const preset = { ...target, name: "test:<img id=badPreset>", packages: [pkg] };
    const addr = "127.0.0.1:1";
    await page.evaluate(async ({ preset, addr }) => {
      pref.endpoints = [addr];
      await extra("presets", { ...preset, action: "save" });
    }, { preset, addr });
    const restores = [];
    for (const source of [{ snapshot: "saved.json" }, { batch: "42" }]) {
      const args = { ...batch, ...source, action: "preview" };
      const digest = await page.evaluate(async (args) => {
        await window.clientRequest({payload: {id: 598, name: "restore_selected", args}});
        if (window.lastReply.failed) throw Error(window.lastReply.output);
        return window.lastReply.output.digest;
      }, args);
      assert.match(digest, /^[0-9a-f]{64}$/);
      const apply = { ...args, action: "apply", expectedDigest: digest };
      for (const option of ["archive", "expert", "command", "role", "policy"]) {
        const refused = await page.evaluate(async ({apply, option}) => {
          const previous = { archive: opts().archive, expert: opts().expert };
          const {roles, policy} = d;
          window.auditCalls = [];
          try {
            if (option === "command") window.testRestoreCommand = "pm disable --user 10 " + apply.packages[0];
            else if (option === "role") d.roles = { 10: { [apply.packages[0]]: "new-role" } };
            else if (option === "policy") d.policy = "read";
            else opts()[option] = !previous[option];
            const pending = window.clientRequest({payload: {id: 598, name: "restore_selected", args: apply}});
            const deadline = setTimeout(() => {
              if ($("dialog").open) $("dialog").close("no");
            }, 2000);
            try {
              await pending;
              return [window.lastReply, window.auditCalls];
            } finally {
              clearTimeout(deadline);
            }
          } finally {
            Object.assign(opts(), previous);
            Object.assign(d, {roles, policy});
            delete window.testRestoreCommand;
          }
        }, {apply, option});
        assert.deepEqual(refused, [
          {id: 598, failed: true, output: "Plan changed. Preview again."},
          ["RestorePlan", "Preview"],
        ]);
      }
      restores.push(["restore_selected", apply, ["RestorePlan", "Preview"]]);
    }
    const refusalCases = [
      ...restores,
      ["presets", { ...preset, action: "save" }],
      ["presets", { ...preset, action: "delete" }],
      ["wireless", { action: "forget", addr }],
      ["install_apk", install, ["Probe"]],
      ...["expert", "safe"].map((mode) => ["policy", { serial: target.serial, mode }]),
      ...["manual", "all", "disable", "force", "wipe", "expert", "auto", "legacyClear", "archive"]
        .map((key) => ["settings", { ...target, key, value: true }]),
      ["files", { action: "path" }],
      ["archive_transfer", { ...target, package: pkg, action: "import" }],
      ...["connect", "disconnect", "pair"].map((action) => [
        "wireless",
        { action, addr: "localhost:5555", ...(action === "pair" ? { pin: "652141" } : {}) },
      ]),
      ["backup_apk", batch],
      [
        "archive_transfer",
        { ...target, package: pkg, action: "export", archiveId: "123" },
      ],
      ...["Uninstalled", "Disabled"].map((to) => ["safe_apply", { ...batch, to }]),
      ["emergency_restore", { ...batch, snapshot: "saved.json" }],
      ...[false, true].flatMap((all) => [
        ...[false, true].flatMap((stop) => [false, true].map((clear) =>
          ["apply", { ...batch, to: "Disabled", stop, clear, all }, ["Preview"]])),
        ["apply", { ...batch, to: "Uninstalled", all }, ["Preview"]],
      ]),
      ...["background", "camera", "microphone", "notifications", "contacts"]
        .flatMap((preset) => ["apply", "rollback"].map((action) => [
          "privacy_profile",
          { ...target, package: pkg, preset, action },
          ["PrivacyProfile"],
        ])),
    ];
    const priorSettings = await page.evaluate(() => overview().settings);
    for (const [args, output] of [
      [{key: "expert", value: true}, "Explicit serial required"],
      [{key: "expert", value: true, serial: "OTHER"}, "Device mismatch"],
      [{key: "wipe", value: true, user: 100}, "Profile mismatch"],
    ]) {
      const reply = await page.evaluate(async (args) => {
        await window.clientRequest({payload: {id: 599, name: "settings", args}});
        return window.lastReply;
      }, args);
      assert.deepEqual(reply, {id: 599, failed: true, output});
    }
    for (const [name, args, allowed = []] of refusalCases) {
      await page.evaluate(
        ({ name, args }) => {
          window.auditCalls = [];
          window.remote = window.clientRequest({
            payload: { id: 600, name, args },
          });
        },
        { name, args },
      );
      await page.waitForFunction(() => $("dialog").open || mcpActive === null);
      if (name === "settings" && args.key !== "expert") {
        const prompt = await page.innerText("#confirmText");
        assert(prompt.includes(args.key + " = " + args.value));
        if (args.key === "manual") assert.match(prompt, /Application-wide|Для всего приложения/);
        else assert(prompt.includes(target.serial) && prompt.includes("#" + target.user));
      }
      assert(
        await page.locator("dialog[open]").count(),
        name +
          " " +
          JSON.stringify(await page.evaluate(() => window.lastReply)),
      );
      if (name === "restore_selected")
        assert((await page.innerText("dialog")).includes(args.expectedDigest));
      if (name === "privacy_profile") {
        const text = await page.innerText("#confirmText");
        assert(text.includes("command-" + args.preset + "-" + args.action));
        assert(text.includes("advanced") && text.includes("SHA-256 · profile-1"));
      }
      if (args.pin) assert(!(await page.innerText("dialog")).includes(args.pin));
      assert.match(await page.innerText("dialog"), /External client request/);
      assert(await page.evaluate(() => overview().busy && overview().awaitingConfirmation));
      const stage = {
        install_apk: "installApk",
        restore_selected: "apply",
        apply: args.clear || args.to === "Uninstalled" ? "review" : "apply",
        safe_apply: "guardedApply",
        emergency_restore: "emergencyRestore",
        privacy_profile: args.action === "rollback" ? "privacyRollback" : "privacyApply",
      }[name] || "confirm";
      assert.equal(await page.evaluate(() => overview().confirmationStage), stage, name);
      await page.click("dialog [data-do=no]");
      await page.evaluate(() => window.remote);
      assert.deepEqual(
        await page.evaluate(() => window.lastReply),
        {
          id: 600,
          failed: true,
          output: "cancelled",
        },
        name,
      );
      assert.deepEqual(
        await page.evaluate(() => window.auditCalls),
        allowed,
        name,
      );
    }
    assert.deepEqual(await page.evaluate(() => overview().settings), priorSettings);
    console.log("PASS local refusals", refusalCases.length);
    await page.evaluate(() => { tab = 5; report = ""; render(); });
    await page.click('[data-do="x:presets:list"]');
    const removePreset = '[data-do="x:presets:delete:0"]';
    await page.waitForSelector(removePreset);
    assert.equal(await page.locator("#badPreset").count(), 0);
    assert.deepEqual(await page.evaluate(() => JSON.parse(report).items),
      [{ name: preset.name, generation: 12, packages: [pkg] }]);
    await page.click(removePreset);
    await page.waitForSelector("dialog[open]");
    await page.evaluate(() => { d.meta.profileGenerations[10] = 77; });
    await page.click("dialog [data-do=yes]");
    await page.waitForFunction(() => !busy);
    assert.equal(await page.evaluate(() => stale), true);
    await page.evaluate(() => { stale = false; });
    assert.equal(await page.evaluate(async (preset) => {
      try { await extra("presets", { ...preset, action: "load" }); }
      catch (e) { return String(e); }
    }, preset), "Android profile was replaced");
    await page.evaluate(() => { d.meta.profileGenerations[10] = 12; });
    await page.click('[data-do="x:presets:load:0"]');
    await page.waitForFunction(() => tab === 0 && !busy);
    await page.evaluate(() => { tab = 5; render(); });
    await page.click('[data-do="x:presets:list"]');
    await page.click(removePreset);
    await page.click("dialog [data-do=yes]");
    await page.waitForFunction(() => !busy);
    assert.deepEqual(await page.evaluate(() => JSON.parse(report).items), []);
    assert.deepEqual(await page.evaluate(() => pref.endpoints), [addr]);
    await page.evaluate((preset) => {
      window.presetKey = "presets:" + JSON.stringify([serial, user.id]);
      localStorage[window.presetKey] = JSON.stringify([{ name: preset.name, packages: preset.packages }]);
      window.remote = window.clientRequest({
        payload: { id: 601, name: "presets", args: { ...preset, action: "load" } },
      });
    }, preset);
    await page.waitForSelector("dialog[open]");
    assert.match(await page.innerText("dialog"), /Original profile identity is unverified/);
    await page.evaluate(() => { localStorage[window.presetKey] = "[]"; });
    await page.click("dialog [data-do=yes]");
    assert.deepEqual(await page.evaluate(async () => {
      await window.remote;
      return window.lastReply;
    }), { id: 601, failed: true, output: "Profile or list changed" });
    await page.click('[data-do="x:wireless:list"]');
    await page.waitForFunction(() => report === JSON.stringify(pref.endpoints, null, 2));
    await page.selectOption("#zknown", addr);
    await page.click('[data-do="x:wireless:forget"]');
    await page.click("dialog [data-do=yes]");
    await page.waitForFunction(() => !busy);
    assert.deepEqual(await page.evaluate(() => pref.endpoints), []);
    await page.evaluate(() => { delete pref.endpoints; report = ""; render(); });
    console.log("PASS preset list, escaping, profile replacement, load and confirmed deletion");
    for (const local of [true, false]) for (const [kind, name, args] of [
      ["Reboot", "reboot", {serial:target.serial}],
      ["Policy", "policy", {serial:target.serial, mode:"expert"}],
      ["Probe", "backup_apk", {...target, packages:[pkg, "org.example.app0003"]}],
    ]) {
      await page.evaluate(({kind,name,args}) => {
        window.driftJobs=[];
        window.rejectDrift=kind;
        if (kind === "Policy") d.current = 11;
        window.remote=window.clientRequest({payload:{id:603,name,args}});
      },{kind,name,args});
      await page.waitForSelector("dialog[open]");
      if (kind === "Policy")
        assert.match(await page.innerText("#confirmText"), /(?:Всё устройство|Entire device).*#10/);
      if (local) await page.evaluate(() => { d.meta.profileGenerations[10] = 77; });
      await page.click("dialog [data-do=yes]");
      const drift = await page.evaluate(async () => {
        await window.remote;
        const result = [window.driftJobs.map((job)=>job.context), window.lastReply,stale,access()];
        delete window.rejectDrift;
        d.current = 10;
        d.meta.profileGenerations[10] = 12;
        stale=false;
        return result;
      });
      assert.deepEqual(drift, [
        local ? [] : [{serial:target.serial,current:kind === "Policy" ? 11 : 10,
          sdk:36,fingerprint:"test-build",generations:kind === "Policy" ? {"10":12,"11":15} : {"10":12}}],
        {id:603,failed:true,output:"Android profile was replaced"},true,"advanced",
      ],name);
    }
    console.log("PASS approval identity pinned across reboot, policy and batch backup");
    assert(await page.evaluate(async () => {
      const previous = window.lastReply;
      await window.clientRequest({
        payload: { id: 700, deliveryToken: "expired", name: "settings",
          args: { key: "manual", value: !pref.manual } },
      });
      return !$("dialog").open && window.lastReply === previous;
    }));
    for (const closing of [false, true]) {
      const stopped = await page.evaluate(async (closing) => {
        const previous = !!pref.manual;
        const remote = window.clientRequest({
          payload: { id: 700, deliveryToken: closing ? "702" : "701",
            name: "settings", args: { key: "manual", value: !previous } },
        });
        const dialog = $("dialog");
        for (let i = 0; i < 50 && !dialog.open; i++)
          await new Promise(resolve => setTimeout(resolve, 10));
        if (!dialog.open || !overview().awaitingConfirmation) throw Error("missing settings dialog");
        if (closing) dialog.close("yes");
        const response = await mcpTool("cancel", {});
        await remote;
        return [response.stopRequested, previous === !!pref.manual,
          overview().busy, overview().awaitingConfirmation, window.lastReply];
      }, closing);
      assert.deepEqual(stopped, [true, true, false, false,
        { id: 700, failed: true, output: "cancelled" }]);
    }
    for (const [kind, name, args] of [
      ["Probe", "install_apk", install],
      ["Preview", "apply", { ...batch, to: "Disabled" }],
      [
        "PrivacyProfile",
        "privacy_profile",
        { ...target, package: pkg, action: "apply", preset: "background" },
      ],
    ]) {
      await page.evaluate(
        ({ kind, name, args }) => {
          window.auditCalls = [];
          window.pauseJob = kind;
          window.remote = window.clientRequest({
            payload: { id: 601, name, args },
          });
        },
        { kind, name, args },
      );
      await page.waitForFunction(() => !!window.resumeJob);
      await page.evaluate(async () => {
        await window.clientRequest({ payload: { cancel: 601 } });
        window.resumeJob();
        delete window.resumeJob;
        delete window.pauseJob;
      });
      await page.waitForFunction(() => !busy || $("dialog").open);
      assert.equal(await page.locator("dialog[open]").count(), 0, name);
      await page.evaluate(() => window.remote);
      assert.deepEqual(await page.evaluate(() => window.auditCalls), [
        kind,
        "cancel",
      ]);
      assert.deepEqual(await page.evaluate(() => window.lastReply), {
        id: 601,
        failed: true,
        output: "cancelled",
      });
    }
    await page.evaluate(() => {
      const removed = rows.find((r) => r.p === window.restoreFixture.package);
      removed.s = user.rows[removed.p] = window.oldPackageState;
      delete window.restoreFixture;
    });
    await page.evaluate((batch) => {
      window.auditCalls = [];
      window.decisions = [];
      window.pauseJob = "Guarded";
      window.remote = window.clientRequest({
        payload: {
          id: 602,
          name: "safe_apply",
          args: { ...batch, to: "Uninstalled" },
        },
      });
    }, batch);
    await page.click("dialog [data-do=yes]");
    await page.waitForFunction(() => !!window.resumeJob);
    const guardedId = await page.evaluate((batch) => {
      window.decision = window.safeConfirm({
        payload: { ...batch, id: op, point: "safe-snapshot" },
      });
      return op;
    }, batch);
    assert.match(await page.innerText("dialog"), /safe-snapshot/);
    assert.equal(await page.evaluate(() => overview().confirmationStage), "guardedRemove");
    await page.evaluate(async () => {
      await window.clientRequest({ payload: { cancel: 602 } });
      await window.decision;
      window.resumeJob();
      await window.remote;
      delete window.resumeJob;
      delete window.pauseJob;
      stale = false;
    });
    assert.deepEqual(await page.evaluate(() => window.decisions), [
      { id: guardedId, accept: false },
    ]);
    assert.deepEqual(await page.evaluate(() => window.auditCalls), [
      "Guarded",
      "cancel",
    ]);
    await page.evaluate(() => {
      d.policy = window.savedAccess;
      delete window.auditCalls;
    });
    for (const cancel of ["Escape", "client"]) {
      await page.evaluate(() => {
        window.remote = window.clientRequest({
          payload: { id: 700, name: "reboot", args: { serial: "TEST-A" } },
        });
      });
      await page.waitForSelector("dialog[open]");
      assert.match(await page.innerText("dialog"), /External client request/);
      assert.match(await page.innerText("dialog"), /Reboot .*TEST-A/);
      if (cancel === "Escape") await page.keyboard.press("Escape");
      else
        await page.evaluate(() =>
          window.clientRequest({ payload: { cancel: 700 } }),
        );
      await page.evaluate(() => window.remote);
      assert.deepEqual(await page.evaluate(() => window.lastReply), {
        id: 700,
        output: "cancelled",
        failed: true,
      });
      assert.equal(await page.evaluate(() => window.rebootCalled), undefined);
    }
    await page.evaluate(() => {
      window.pending = mcpTool("apply", {
        serial: "TEST-A",
        user: 10,
        packages: ["org.example.app4999"],
        to: "Disabled",
        clear: true,
      });
    });
    await page.click("dialog [data-do=yes]");
    await page.waitForSelector("dialog[open]");
    assert.match(await page.innerText("dialog"), /Permanently erase/);
    await page.click("dialog [data-do=no]");
    await page.evaluate(() => window.pending);
    assert.equal(await page.evaluate(() => window.applied), undefined);
    await page.evaluate(() => {
      window.pending = mcpTool("apply", {
        serial: "TEST-A",
        user: 10,
        packages: ["org.example.app4999"],
        to: "Disabled",
      });
    });
    await page.click("dialog [data-do=yes]");
    await page.evaluate(() => window.pending);
    assert.equal(await page.evaluate(() => window.applied[0].clear), false);
    await page.evaluate(() => {
      selected.clear();
      selected.add("org.example.app4999");
      window.applied = undefined;
    });
    await page.click("[data-do=tab5]");
    await page.click('[data-do="x:restore_selected:sources"]');
    await page.click('[data-do="x:restore_selected:snapshot:0"]');
    await page.click('[data-do="x:restore_selected:apply"]');
    assert.match(await page.innerText("dialog"), /saved.json/);
    await page.click("dialog [data-do=no]");
    await page.waitForFunction(() => !busy);
    assert.equal(await page.evaluate(() => window.applied), undefined);
    await page.click('[data-do="x:restore_selected:apply"]');
    await page.click("dialog [data-do=yes]");
    await page.waitForFunction(() => !busy);
    const pin = await page.evaluate(() => window.selectionConfirmation);
    assert.equal(pin.digest, "preview-v1");
    assert.equal(pin.request.user, 10);
    assert.deepEqual(pin.request.packages, ["org.example.app4999"]);
    await page.click('[data-do="x:close"]');
    await page.click("[data-do=tab0]");
    const scenarios = await page.evaluate(async () => {
      const current = serial;
      const id = "org.example.app0002";
      const old = user.rows[id];
      const info = {
        id: 10,
        packages: [
          { name: id, state: old },
          { name: "missing.app", state: "Enabled" },
        ],
      };
      window.fixture = {
        device_id: current,
        users: [info, { id: 999, packages: [] }],
      };
      const diff = await restore(true);
      window.fixture.device_id = "wrong";
      let blocked = false;
      try {
        await restore(true);
      } catch {
        blocked = true;
      }
      cats.push({
        format: "UAD",
        data: { [id]: { removal: "Unsafe", description: "x".repeat(9000) } },
      });
      refresh();
      const r = rows.find((x) => x.p === id);
      const skipped = importTxt(id);
      let locked = !can(r, "Disabled");
      const other = "TEST-B";
      opts().auto = true;
      opts().disable = true;
      save();
      changeDevice(other);
      const isolated = opts().disable && !opts().auto;
      changeDevice(current);
      return {
        blocked,
        locked,
        isolated,
        skipped,
        conflict: r.risk,
        unchanged: diff.applicable.length === 0,
        notes: diff.notes,
      };
    });
    assert(
      scenarios.blocked &&
        scenarios.locked &&
        scenarios.isolated &&
        scenarios.unchanged,
    );
    assert.equal(scenarios.conflict, "Conflict");
    assert.equal(scenarios.skipped.length, 1);
    assert(
      scenarios.notes.some((x) => x.includes("missing.app")) &&
        scenarios.notes.some((x) => x.includes("999")),
    );
    await page.reload();
    await page.waitForSelector(".item");
    assert(
      await page.evaluate(
        () =>
          pref.en &&
          pref.light &&
          opts().disable &&
          opts().auto &&
          selected.size === 1 &&
          selected.has("org.example.app0002"),
      ),
    );
    await page.evaluate(() => {
      changeDevice("");
      devices = [];
      adb = "";
      render();
    });
    assert.match(await page.innerText("main"), /ADB missing/);
    for (let [s, msg] of [
      ["offline", "offline"],
      ["unauthorized", "authorize"],
      ["recovery", "recovery"],
    ]) {
      await page.evaluate((s) => {
        adb = "adb";
        devices = [["X", s]];
        changeDevice("X");
        render();
      }, s);
      assert((await page.innerText("main")).includes(msg));
    }
    assert.deepEqual(errors, []);
    for (const [raw, state] of [
      ['{"bad":"PRIVATE-SENTINEL"', "recovered"],
      ['{"bad":"PRIVATE-SENTINEL-2"', "memory"],
    ]) {
      await page.evaluate((value) => { localStorage.settings = value; }, raw);
      await page.reload();
      await page.waitForFunction(() => !!window.clientRequest);
      const data = await page.evaluate(async () => {
        await window.clientRequest({payload:{id:702,name:"status",args:{}}});
        return { result:window.lastReply.output, original:localStorage.settings,
          backup:localStorage["settings.recovery"] };
      });
      assert.equal(data.result.settingsStorage, state);
      assert.equal(data.result.settings.manual, true);
      assert.equal(data.result.settings.disable, true);
      assert(!data.result.settings.wipe && !data.result.settings.all);
      assert(!JSON.stringify(data.result).includes("PRIVATE-SENTINEL"));
      assert.equal(data.backup, '{"bad":"PRIVATE-SENTINEL"');
      if (state === "memory") assert.equal(data.original, raw);
      await page.click('[data-do="tab3"]');
      const warning = await page.innerText("main [role=alert]");
      assert.match(warning, state === "recovered" ? /settings.recovery/ : /до закрытия/);
    }
    assert.deepEqual(errors, []);
    console.log("PASS startup with damaged preferences, preserved backup and MCP status");
    console.log("UI OK");
  } finally {
    await b.close();
  }
})();
