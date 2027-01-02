// Run against the disposable Api36 only, with the offline Java tools installed.
const { main, guard, serial } = require("./tasks-lab.cjs");
const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const { writeFileSync } = require("node:fs");
const registry = require("../mcp-tools.json")
  .filter((t) => t.execution?.taskSupport === "optional")
  .map((t) => t.name);
const pkg = "com.android.egg",
  overlay = "android.auto_generated_characteristics_rro",
  split = "com.android.vending";
const base = { serial, user: 0 },
  target = { ...base, package: pkg };
const adb = (...a) =>
  execFileSync("adb", ["-s", serial, "shell", ...a], {
    encoding: "utf8",
    timeout: 30000,
  }).trim();
function inventory() {
  guard();
  return ["-e", "-d", "-u"].map((f) =>
    adb("pm", "list", "packages", "-s", f, "--user", "0").split(/\r?\n/).sort(),
  );
}
const results = [];
async function run() {
  const before = inventory();
  const groups = [
    {
      names: [
        "system_health",
        "oem_audit",
        "performance",
        "package_links",
        "graph",
        "dependency_tree",
        "dependency_paths",
        "predict_impact",
        "simulate_removal",
        "validate_plan",
      ],
      async run(check) {
        await check("system_health", base, (v) => {
          assert(v.checks.length > 0);
          return { checks: v.checks.length, verdict: v.verdict };
        });
        await check("oem_audit", { serial }, (v) => {
          const key = "ro.build.version.security_patch";
          assert.equal(v.firmware.properties[key], adb("getprop", key));
          return { family: v.family, patch: v.firmware.properties[key] };
        });
        await check(
          "performance",
          { ...target, action: "record", samples: 2, intervalMs: 1000 },
          (v) => {
            assert.equal(v.target.package, pkg);
            assert.equal(v.samples.length, 2);
            assert(v.samples.every((s) => !s.missing.length));
            assert.equal(Object.keys(v.summary).length, 14);
            return { metrics: 14 };
          },
        );
        await check("package_links", base, (v) => {
          assert(
            v.items.some(
              (e) =>
                e.from === overlay &&
                e.to === "android" &&
                e.kind === "overlay",
            ),
          );
          return { scanned: v.scanned };
        });
        await check("graph", target, (v) => {
          assert.equal(v.root, pkg);
          assert(v.nodes.some((n) => n.id === pkg && n.state === "Enabled"));
          return { nodes: v.nodes.length };
        });
        for (const [name, root, node] of [
          ["dependency_tree", overlay, "android"],
          ["dependency_paths", "android", overlay],
        ])
          await check(
            name,
            { ...base, package: root, node, declaredOnly: true },
            (v) => {
              assert.deepEqual(v.explorer.path, [overlay, "android"]);
              return { nodes: v.nodes.length };
            },
          );
        for (const name of [
          "predict_impact",
          "simulate_removal",
          "validate_plan",
        ]) {
          const args =
            name === "predict_impact"
              ? { package: "com.android.systemui" }
              : {
                  packages: [pkg, "com.android.settings"],
                  ...(name === "validate_plan" ? { to: "Disabled" } : {}),
                };
          await check(name, { ...base, ...args }, (v) => {
            assert(v.readOnly);
            assert.equal(v.mode, name);
            assert.equal(v.verdict, "blocked");
            assert(v.targets.some((t) => t.blocks.includes("protected")));
            assert(
              v.targets.every(
                (t) => t.parts.length && t.to === (args.to || "Uninstalled"),
              ),
            );
            return { targets: v.targets.length, verdict: v.verdict };
          });
        }
      },
    },
    {
      names: [
        "apk_manifest",
        "apk_components",
        "compare_packages",
        "privacy_report",
        "privacy_watch",
        "profile_dependencies",
        "apk_certificates",
        "apk_resources",
      ],
      async run(check) {
        await check("privacy_watch",{...target,seconds:5,scenario:"idle"},v=>{
          assert.equal(v.package,pkg);
          assert.equal(v.payloadInspected,false);
          assert(v.timeline.at(-1).sampleMs>=5000);
          return {samples:v.timeline.length,seconds:v.seconds};
        });
        const splitTarget = { ...base, package: split };
        const paths = adb("pm", "path", "--user", "0", split)
          .split(/\r?\n/)
          .filter((s) => s.startsWith("package:"));
        assert(paths.length > 1);
        let hashes;
        await check("apk_manifest", splitTarget, (v) => {
          assert.equal(v.parts.length, paths.length);
          assert(v.parts.every((p) => p.manifest.attrs.package === split));
          hashes = v.parts.map((p) => p.file.sha256);
          return { parts: hashes.length };
        });
        await check("apk_components", splitTarget, (v) => {
          assert.deepEqual(
            v.parts.map((p) => p.file.sha256),
            hashes,
          );
          const components = v.parts.flatMap((p) => p.components);
          assert(components.some((c) => c.kind === "provider"));
          return { components: components.length };
        });
        await check(
          "compare_packages",
          { ...base, packages: [pkg, split] },
          (v) => {
            assert(!v.partial);
            assert.deepEqual(
              v.packages[1].files.map((p) => p.sha256),
              hashes,
            );
            return { rows: v.rows.length };
          },
        );
        await check("privacy_report", splitTarget, (v) => {
          assert.equal(v.profile, 0);
          assert.equal(v.parts.length, paths.length);
          assert(v.android.appOps.modes.length > 0);
          assert.deepEqual(v.issues, []);
          return { modes: v.android.appOps.modes.length };
        });
        const packages = [pkg, overlay, split];
        await check("profile_dependencies", { ...base, packages }, (v) => {
          assert.equal(v.inspected, packages.length);
          assert(v.nodes.every((n) => n.versionChecked));
          assert(
            v.manifestLinks.some(
              (e) => e.kind === "overlay" && e.to === "android",
            ),
          );
          return { inspected: v.inspected, issues: v.issues.length };
        });
        await check("apk_certificates", target, (v) => {
          assert(v.complete && v.allVerified && v.sameSigners);
          assert.match(v.parts[0].signers[0].sha256, /^[a-f0-9]{64}$/);
          return { signers: v.parts[0].signers.length };
        });
        await check("apk_resources", { ...target, kind: "string" }, (v) => {
          assert(v.complete);
          assert.equal(v.matches, v.kinds.string);
          assert.equal(v.next, 80);
          return { strings: v.matches };
        });
      },
    },
    {
      names: [
        "dex_scan",
        "dex_classes",
        "dex_methods",
        "dex_compare",
        "dex_references",
        "decompile_dex",
      ],
      async run(check) {
        let c, sel, dexCount;
        await check("dex_scan", target, (v) => {
          const dex = v.analysis.flatMap((a) => a.dex);
          dexCount = dex.length;
          assert(dex[0].classes > 0);
          return { dex: dexCount, classes: dex[0].classes };
        });
        const owner = "Landroidx/core/app/RemoteActionCompatParcelizer;";
        await check("dex_classes", { ...target, query: owner }, (v) => {
          assert.equal(v.matches, 1);
          c = { ...v.rows[0], run: v.run };
          assert.equal(c.owner, owner);
          return { methods: c.methods };
        });
        await check(
          "dex_methods",
          { ...target, owner, run: c.run, dex: c.dex },
          (v) => {
            assert.equal(v.matches, c.methods);
            const descriptor = v.rows.find((r) =>
              r.descriptor.startsWith(owner + "->read("),
            ).descriptor;
            sel = { ...target, run: c.run, dex: c.dex, descriptor };
            return { descriptor };
          },
        );
        await check("dex_compare", sel, (v) => {
          assert.match(v.java, /RemoteActionCompat read\(/);
          assert.match(v.smali, /\.method public static read\(/);
          return { java: v.java.length, smali: v.smali.length };
        });
        await check("dex_references", sel, (v) => {
          assert(
            v.rows.some(
              (r) =>
                r.caller === sel.descriptor &&
                r.target.includes("->readField(I)Z"),
            ),
          );
          return { references: v.rows.length };
        });
        await check("decompile_dex", { ...target, mode: "auto" }, (v) => {
          assert.equal(v.mode, "auto");
          assert.equal(v.dexInputs.length, dexCount);
          assert(v.javaFiles > 50);
          return {
            javaFiles: v.javaFiles,
            partial: v.partial,
            issueFiles: v.issueFiles,
          };
        });
      },
    },
  ];
  assert.deepEqual(groups.flatMap((g) => g.names).sort(), [...registry].sort());
  for (const g of groups) {
    await main({
      names: g.names,
      run: async (call) =>
        g.run(async (name, args, verify) => {
          const { value, ms } = await call(name, args);
          const evidence = verify(value);
          results.push({ name, ms, evidence });
          console.log("PASS", name, ms, JSON.stringify(evidence));
        }),
    });
  }
  assert.deepEqual(inventory(), before);
  assert.deepEqual(results.map((r) => r.name).sort(), [...registry].sort());
  console.log(
    "PASS",
    results.length,
    "async tools, unchanged system package states",
  );
  writeFileSync(
    "target/task-matrix.json",
    JSON.stringify({ serial, api: 36, results }, null, 2),
  );
}
run().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
