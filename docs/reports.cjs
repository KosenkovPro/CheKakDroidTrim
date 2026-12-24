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
          cfr: { status: "parsed", source },
          vineflower: { status: "stub", source },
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
    ];
    tab = 5;
    return saved;
  });
  const count = await page.evaluate(() => window.reportFixtures.length);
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
          JSON.stringify({ index, en, scale, failures }),
        );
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
