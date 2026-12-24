const assert = require("node:assert/strict");

// Edge with the simulated Tauri transport from test.cjs. Exercise the real
// report renderer with long identifiers, independently of Android limits.
module.exports = async function reports(page) {
  const saved = await page.evaluate(async () => {
    const saved = { tab, report, en: pref.en };
    const root = "org." + "a".repeat(220);
    const child = root + "2";
    const graph = await mcpTool("dependency_tree", {
      package: "org.example.app0002",
      user: 10,
    });
    const renamed = JSON.parse(
      JSON.stringify(graph, (key, value) =>
        value === graph.root
          ? root
          : value === graph.explorer.items[0].id
            ? child
            : value,
      ),
    );
    const ids = [root, child, child + "x", child + "y"];
    const source = "<script>" + root.repeat(30);
    const title = "<script>" + root;
    const series = {
      id: root,
      target: { package: title, user: 0 },
      build: child,
      startedAt: 1,
      intervalMs: 1000,
      count: 3,
    };
    const kit = {
      folder: title,
      manifest: {
        serial: root,
        profile: 0,
        profileGeneration: 123,
        packages: ids,
      },
    };
    const element = {
      tag: "provider",
      attrs: { "android:name": title, "android:authorities": child },
    };
    const file = { name: root };
    const dexList = {
      package: title,
      parts: [{ name: child, part: 0 }],
      classes: 1,
      methods: 2,
      bodies: 2,
      matches: 3,
      offset: 1,
      next: 2,
      query: root,
    };
    const build = {
      props: { "ro.build.fingerprint": title },
      meta: { profileGenerations: { 10: 12 } },
      utc_ms: 1,
    };
    const translation = { name: title, impact: child };
    const firmware = {
      properties: { "ro.product.device": title },
      unreadable: [],
      candidates: [],
      basis: "unknown",
    };
    window.reportFixtures = [
      {
        mode: "compare_packages",
        serial: root,
        profile: 0,
        packages: ids.map((id) => ({ package: id, error: null })),
        rows: Array.from({ length: 90 }, (_, i) => ({
          key: root + i,
          group: "permissions",
          values: [true, false, true, true],
          comparison: "different",
        })),
      },
      {
        mode: "dex_compare",
        package: root,
        parts: [{ name: root, part: 0 }],
        dex: 0,
        descriptor: root + "->" + child,
        java: source,
        smali: source,
        alternatives: {
          versions: { cfr: "0.152", vineflower: "1.12.0" },
          cfr: {
            status: "parsed",
            source,
            catchOrderRestored: true,
            originalSource: source,
          },
          vineflower: { status: "stub", source },
          vineflowerRetry: {
            status: "pseudocode",
            source,
            explicitCatchAll: 1,
          },
        },
      },
      renamed,
      {
        mode: "performance_history",
        series: [series, { ...series, id: child }],
      },
      {
        mode: "performance_series",
        ...series,
        summary: { cpuPct: { min: 0, max: 100, median: 50, count: 2 } },
        samples: Array.from({ length: 3 }, (_, i) => ({
          at: 1,
          elapsedMs: 1000,
          metrics: i === 1 ? {} : { cpuPct: 50 * i },
          counterIssues: i === 1 ? { cpuPct: "counterReset" } : {},
          topRss: [{ name: title, pid: 1, rssKiB: 1024 }],
        })),
      },
      { mode: "performance_comparison", target: series.target, delta: {} },
      {
        mode: "privacy_profile",
        package: title,
        profile: 10,
        setting: child,
        from: "allow",
        to: "deny",
        preset: "background",
      },
      { mode: "restore_sources", snapshots: [title], batches: [child] },
      {
        mode: "rollback",
        batch: "42",
        action: "preview",
        notes: [title],
        summary: [title, child],
        applicable: ids,
        allProfiles: true,
      },
      {
        mode: "restore_selected",
        profile: 10,
        action: "preview",
        notes: [title],
        applicable: ids,
      },
      {
        mode: "archive_transfer",
        action: "export",
        package: root,
        archiveId: child,
        files: [file],
        path: title,
        transferId: child,
      },
      {
        mode: "oem_catalog",
        count: 1,
        families: [
          { family: title, brands: ids, properties: ids, prefixes: ids },
        ],
      },
      {
        mode: "system_health",
        profile: 0,
        verdict: "unknown",
        checks: [{ key: "systemUi", state: "unknown", detail: title }],
      },
      {
        mode: "apk_manifest",
        package: root,
        parts: [
          { file, manifest: { attrs: { package: root }, children: [element] } },
        ],
      },
      {
        mode: "apk_components",
        package: root,
        parts: [
          {
            file,
            components: [
              {
                kind: "provider",
                name: title,
                attrs: element.attrs,
                filters: [],
              },
            ],
            declarations: [element],
          },
        ],
      },
      { mode: "recovery_kit", ...kit },
      { mode: "safe_apply", profile: 0, snapshot: child, kit, error: title },
      {
        mode: "emergency_restore",
        profile: 0,
        snapshot: child,
        recovery: {
          items: [{ package: root, error: title }],
          health: { Err: title },
        },
      },
      {
        mode: "privacy_report",
        package: root,
        profile: 10,
        observedAt: 1,
        issues: [],
        android: {
          permissions: { runtime: { [title]: true }, install: {} },
          appOps: { events: [], modes: [{ op: title, mode: "deny" }] },
        },
        parts: [
          { startup: [{ receiver: title, action: child }], domains: [root] },
        ],
      },
      {
        mode: "inspect_archive",
        format: "xapk",
        package: root,
        verification: { versionCode: 1 },
        skipped: 0,
        files: [{ name: title, sha256: child }],
        xapk: {
          expansions: [
            { name: title, target: root, bytes: 1024, sha256: child },
          ],
        },
      },
      {
        mode: "archive_versions",
        package: root,
        versions: [{ archiveId: "12345", status: "invalid", error: title }],
      },
      {
        mode: "reactivation_history",
        unread: 1,
        events: [
          {
            at: 2,
            fromAt: 1,
            from: title,
            to: child,
            profile: 10,
            changes: [{ package: root, before: "Disabled" }],
          },
        ],
      },
      otaComparison(
        build,
        { ...build, props: { "ro.build.fingerprint": child }, utc_ms: 2 },
        10,
        { [root]: "Disabled" },
        { [root]: "Enabled" },
        [],
      ),
      {
        mode: "apk_resources",
        package: root,
        query: child,
        kind: "string",
        kinds: { string: 3 },
        matches: 3,
        offset: 1,
        next: 2,
        parts: [{ split: root, entries: 3 }],
        rows: [
          { part: 0, id: "0x7f", type: "string", name: root, value: title },
        ],
      },
      {
        mode: "apk_certificates",
        package: root,
        parts: [
          {
            split: root,
            verified: true,
            signers: [{ subject: title, sha256: child }],
          },
        ],
      },
      {
        mode: "dex_classes",
        ...dexList,
        rows: [{ dex: 0, owner: root, methods: 2 }],
      },
      { mode: "dex_methods", ...dexList, rows: [{ dex: 0, descriptor: root }] },
      {
        mode: "dex_references",
        ...dexList,
        rows: [
          {
            dex: 0,
            caller: root,
            target: child,
            pc: 1,
            opcode: "invoke-static",
          },
        ],
      },
      {
        mode: "profile_dependencies",
        profile: 10,
        inspected: 1,
        issues: [{ package: root, reason: title }],
        dexLinks: [{ from: root, to: child, count: 1, examples: [title] }],
        manifestLinks: [],
        pmLinks: [],
        nodes: [{ package: root, parts: [file], components: 1, filters: 1 }],
      },
      ...["predict_impact", "simulate_removal", "validate_plan"].map(
        (mode) => ({
          mode,
          profile: 10,
          verdict: "review",
          issues: [title],
          targets: [
            {
              package: root,
              from: "Enabled",
              to: "Disabled",
              blocks: [],
              reasons: [title],
              features: {},
              evidence: [],
              dependents: [
                { id: child, distance: 1, state: "Enabled", after: "Enabled" },
              ],
            },
          ],
        }),
      ),
      {
        mode: "dex_search",
        package: root,
        query: child,
        variant: "auto",
        hits: [{ path: title, line: 1, variant: "auto", snippet: source }],
      },
      {
        mode: "dex_export",
        package: root,
        path: title,
        selection: "all",
        entries: 1,
        bytes: 100,
        sha256: child,
      },
      {
        mode: "dex_quality_report",
        package: root,
        engine: "JADX",
        primary: "auto",
        javaFiles: 1,
        initialIssues: 1,
        total: 1,
        alternatives: [],
        unresolved: [{ path: title, best: "auto", markers: 1 }],
      },
      {
        mode: "quality",
        engine: "JADX",
        package: root,
        javaFiles: 1,
        dexInputs: [file],
        folder: title,
        partial: true,
        diagnostics: source,
        source,
        path: child,
        offset: 0,
        bytes: source.length,
        sources: [{ index: 0, path: title }],
      },
      {
        scope: "OEM audit",
        family: root,
        firmware,
        signals: [{ key: child, value: title }],
        profiles: [
          {
            user: 10,
            complete: true,
            protected: [{ package: root, reason: title, state: "Enabled" }],
          },
        ],
      },
      {
        family: root,
        components: {},
        firmware,
        evidence: [title],
        packages: [{ package: root, role: child }],
      },
      {
        mode: "knowledge",
        total: 1,
        version: "1",
        evidence: "editorial",
        query: root,
        entries: [
          {
            package: root,
            ru: translation,
            en: translation,
            source: title,
            evidence: "editorial",
          },
        ],
      },
      {
        mode: "graph",
        nodes: [{ id: root, state: "Enabled" }],
        edges: [],
        androidIssue: title,
      },
      {
        ...JSON.parse(
          JSON.stringify(renamed, (_, value) =>
            value === root ? title : value,
          ),
        ),
        mode: "dependency_paths",
      },
      {
        mode: "reference",
        chosen: "package-review",
        prompts: [
          {
            name: "package-review",
            arguments: [{ name: "package", required: true }],
          },
        ],
        resources: [{ name: title }],
        args: { package: root },
        tools: [root],
        tool: root,
        output: source,
      },
      {
        mode: "clientAccess",
        active: { mode: "inspect", tools: [title] },
        preview: { mode: "inspect", allowList: true, tools: [title] },
        names: root,
      },
      {
        mode: "knowledge_update",
        state: "builtin",
        current: "1",
        builtin: "1",
        source: title,
      },
      {
        package: root,
        analysis: [
          {
            sdkHints: [title],
            dex: [
              {
                name: title,
                classes: 1,
                methodIds: 1,
                fieldIds: 1,
                definedNamespaces: [[root, 1]],
                externalMemberOwners: [[child, 1]],
                inheritanceAndInterfaces: [[title, 1]],
              },
            ],
          },
        ],
      },
      {
        edges: [{ from: root, to: child, kind: "library", evidence: title }],
        related: [],
      },
      {
        items: [{ from: root, to: child, kind: "overlay", evidence: title }],
        scanned: 1,
      },
      ...[true, false].map((installed) => ({
        package: root,
        archiveId: "123",
        approvalDigest: child,
        targetUser: 0, otherProfiles: {10:"Disabled"}, installContextAvailable: true, profileIdentity: "matched", sourceGeneration: 12, targetGeneration: 12,
        versionCode: "42",
        verifiedFiles: 2,
        splitNames: [title],
        signers: [child],
        packageMatches: true,
        abiSupported: true,
        sdkSupported: true,
        sameBuild: true,
        ...(installed
          ? { verifiedInstalledFiles: 2, pathsRechecked: true, installedState:"Enabled", enabledSetting:1, stopped:false }
          : {}),
      })),
      ...["unknown", "replaced", "empty", "diff"].map((kind) => ({
        mode: "changes",
        versionChanges:
          kind === "diff"
            ? {
                higher: [{ package: root, before: "9", after: "10" }],
                lower: [
                  {
                    package: child,
                    before: "18446744073709551615",
                    after: "18446744073709551614",
                  },
                ],
                added: [{ package: root, before: null, after: "1" }],
                missing: [{ package: child, before: "1", after: null }],
                unknown: [{ package: root, before: "?", after: "5" }],
              }
            : null,
        id: title,
        other: child,
        profile: 10,
        notices: ["unknown", "replaced"].includes(kind) ? [kind] : [],
        changes:
          kind === "empty"
            ? []
            : kind === "diff"
              ? [
                  { package: root, before: "Enabled", after: null },
                  {
                    package: "org.example.app0002",
                    before: "Disabled",
                    after: "Enabled",
                  },
                ]
              : null,
      })),
    ];
    tab = 5;
    return {
      ...saved,
      modes: window.reportFixtures.map((f) => f.mode || f.scope || "other"),
    };
  });
  const count = await page.evaluate(() => window.reportFixtures.length);
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Accessibility.enable");
  let axChecks = 0;
  for (const en of [false, true]) {
    for (const scale of [1, 1.25, 1.5, 1.75, 2, 2.25, 2.5]) {
      await page.setViewportSize({
        width: Math.floor(1280 / scale),
        height: Math.floor(720 / scale),
      });
      for (let index = 0; index < count; index++) {
        const failures = await page.evaluate(
          ({ index, en }) => {
            pref.en = en;
            report = JSON.stringify(window.reportFixtures[index]);
            render();
            const panel = $("#centerReport");
            for (const detail of panel.querySelectorAll("details"))
              detail.open = true;
            const failures = [];
            const data = window.reportFixtures[index];
            if (data.mode === "changes") {
              const empty = panel.textContent.includes(
                en
                  ? "Package states are unchanged"
                  : "Состояния пакетов не изменились",
              );
              if (empty !== (data.changes?.length === 0))
                failures.push("ambiguous empty state");
              if (
                !data.changes &&
                !panel
                  .querySelector(".warn")
                  ?.textContent.includes(
                    en
                      ? "Cannot compare packages"
                      : "Сравнение пакетов недоступно",
                  )
              )
                failures.push("missing identity warning");
              if (
                data.changes?.length &&
                (!panel
                  .querySelector("details[open] code")
                  ?.textContent.startsWith("org.") ||
                  !panel.querySelector(
                    'button[data-do="x:open:org.example.app0002"]',
                  ))
              )
                failures.push("missing change or package link");
            }
            for (const el of document.querySelectorAll(
              'main select, #centerReport input:not([type="hidden"])',
            )) {
              const label =
                el.getAttribute("aria-label") ||
                el.labels?.[0]?.textContent.trim();
              if (!label || label === el.id)
                failures.push("missing name " + el.id);
            }
            for (const el of document.querySelectorAll(
              "html,main,.page,.card,#centerReport,#centerReport :is(h3,h4,pre,button,.reportList,.depNode,.row,.perfGrid,.perfGraph,summary)",
            ))
              if (el.scrollWidth > el.clientWidth + 1)
                failures.push([
                  el.id || el.tagName,
                  el.scrollWidth - el.clientWidth,
                ]);
            if (panel.querySelector("script")) failures.push("unescaped");
            if (window.reportFixtures[index].mode === "performance_series") {
              const values = [
                ...panel.querySelectorAll(".perfReadings tbody td:last-child"),
              ];
              if (
                values.length !== 3 ||
                values[0].textContent !== "0" ||
                values[1].textContent !==
                  (en ? "Counter decreased" : "Счётчик уменьшился")
              )
                failures.push("reading table");
            }
            if (index >= 3) {
              const copy = panel.cloneNode(true);
              copy
                .querySelectorAll("pre[aria-label=JSON]")
                .forEach((el) => el.remove());
              if (!copy.textContent.includes("<script>"))
                failures.push("missing literal label");
            }
            if (index === 0) {
              const scroller = $(".cmpScroll");
              if (scroller.clientHeight - $("thead").offsetHeight < 80)
                failures.push("header covers body");
              const legend = [...panel.querySelectorAll(".cmpLegend li")];
              const buttons = [...panel.querySelectorAll("thead button")];
              if (legend.length !== 4 || buttons.length !== 4)
                failures.push("missing columns");
              for (const [
                i,
                p,
              ] of window.reportFixtures[0].packages.entries()) {
                const b = buttons[i];
                if (
                  legend[i]?.textContent !== p.package ||
                  b?.dataset.do !== "x:open:" + encodeURIComponent(p.package) ||
                  !b?.getAttribute("aria-label")?.endsWith(p.package)
                )
                  failures.push("wrong package " + i);
              }
            }
            if (index === 1) {
              for (const name of [
                "JADX",
                "CFR",
                "Vineflower",
                "Baksmali",
                "JSON",
                en ? "Original CFR output" : "Исходный вывод CFR",
                en ? "Vineflower retry" : "Повторный анализ Vineflower",
              ]) {
                const code = panel.querySelector(
                  'pre[role="region"][aria-label="' + name + '"]',
                );
                if (
                  !code ||
                  code.tabIndex !== 0 ||
                  code.scrollHeight <= code.clientHeight ||
                  !code.textContent.includes("<script>")
                )
                  failures.push(name);
              }
            }
            if (index === 2 && !$(".depNode details[open]"))
              failures.push("missing edge");
            return failures;
          },
          { index, en },
        );
        assert.deepEqual(
          failures,
          [],
          JSON.stringify({
            index,
            mode: saved.modes[index],
            en,
            scale,
            failures,
          }),
        );
        if (scale === 2.5) {
          const mode = saved.modes[index];
          const panel = page.locator("#centerReport");
          let tree;
          const named = async (role, name) => {
            assert.equal(
              await panel.getByRole(role, { name, exact: true }).count(),
              1,
              name,
            );
            tree ??= (await cdp.send("Accessibility.getFullAXTree")).nodes;
            assert(
              tree.some(
                (n) =>
                  !n.ignored &&
                  n.role?.value === role &&
                  n.name?.value === name,
              ),
              "Edge AX: " + name,
            );
            axChecks++;
          };
          if (mode === "dex_methods" || mode === "apk_resources") {
            if (mode === "dex_methods")
              await named("textbox", en ? "Search DEX" : "Поиск по DEX");
            else await named("combobox", en ? "Resource type" : "Тип ресурса");
            for (const name of en
              ? ["Previous page", "Next page"]
              : ["Предыдущая страница", "Следующая страница"])
              assert(
                (await panel
                  .getByRole("button", { name, exact: true })
                  .count()) > 0,
                name,
              );
          }
          if (mode === "graph")
            await named(
              "combobox",
              en ? "Starting package" : "Начальный пакет",
            );
          if (mode === "reference") {
            await named("combobox", en ? "Scenario" : "Сценарий");
            await named("region", en ? "MCP reference" : "Справка MCP");
          }
          if (mode === "clientAccess") {
            await named("combobox", en ? "Mode" : "Режим");
            await named(
              "region",
              en ? "Validated args" : "Проверенные параметры args",
            );
          }
          if (mode === "dex_compare") {
            await named(
              "region",
              en ? "Original CFR output" : "Исходный вывод CFR",
            );
            await named(
              "region",
              en ? "Vineflower retry" : "Повторный анализ Vineflower",
            );
          }
          if (mode === "quality") {
            await named("region", en ? "JADX diagnostics" : "Диагностика JADX");
            await named("region", en ? "Java source" : "Исходный код Java");
          }
        }
        if (scale === 2.5 && index === 0) {
          await page.locator(".cmpScroll").focus();
          for (const i of [0, 1, 2, 3, 2, 1, 0]) {
            const step = await page.evaluate(() =>
              [...document.querySelectorAll(".cmpScroll thead button")].indexOf(
                document.activeElement,
              ),
            );
            await page.keyboard.press(step > i ? "Shift+Tab" : "Tab");
            assert.equal(
              await page
                .locator(".cmpScroll thead button")
                .nth(i)
                .evaluate((b) => b === document.activeElement),
              true,
            );
            assert(
              await page.evaluate(() => {
                const button = document.activeElement;
                const r = button.getBoundingClientRect();
                return (
                  button.matches(".cmpScroll thead button") &&
                  button.contains(
                    document.elementFromPoint(
                      r.x + r.width / 2,
                      r.y + r.height / 2,
                    ),
                  )
                );
              }),
              "Obscured column " + i,
            );
          }
        }
        if (scale === 2.5 && index === 1) {
          await page.getByRole("region", { name: "JADX", exact: true }).focus();
          await page.keyboard.press("End");
          await page.waitForFunction(
            () => {
              const el = document.activeElement;
              return (
                el.scrollTop > 0 &&
                el.scrollTop + el.clientHeight >= el.scrollHeight - 1
              );
            },
            null,
            { timeout: 3000 },
          );
        }
      }
    }
  }
  await cdp.detach();
  assert.equal(axChecks, 22);
  assert.equal(count, 53);
  console.log("PASS", axChecks, "Edge accessibility tree checks");
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.evaluate((saved) => {
    tab = saved.tab;
    report = saved.report;
    pref.en = saved.en;
    delete window.reportFixtures;
    render();
  }, saved);
  console.log(
    "PASS " +
      count * 14 +
      " RU/EN report layouts, comparison focus and DEX scrolling",
  );
};
