const assert = require("node:assert/strict");

// Use the same application and 5,000-row fixture as the rest of the Edge suite.
module.exports = async function navigation(page) {
  const saved = await page.evaluate(() => ({ en: pref.en, view: opts().view }));
  const key = (name) => page.keyboard.press(name);
  const current = page.locator('nav [aria-current="page"]');
  for (const en of [false, true]) {
    const labels = en
      ? ["Apps", "Snapshots", "Log", "Settings", "About", "Center"]
      : ["Приложения", "Снимки", "Журнал", "Настройки", "О программе", "Центр"];
    await page.evaluate((en) => {
      pref.en = en;
      render();
    }, en);
    const nav = page.getByRole("navigation", {
      name: en ? "Sections" : "Разделы",
    });
    await nav.getByRole("button", { name: labels[0], exact: true }).focus();
    await key("ArrowLeft");
    assert.equal(
      await page.locator("nav :focus").getAttribute("data-do"),
      "tab5",
    );
    await key("ArrowRight");
    await key("End");
    assert.equal(
      await page.locator("nav :focus").getAttribute("data-do"),
      "tab5",
    );
    await key("Home");
    assert.equal(await current.getAttribute("data-do"), "tab0");
    for (const scale of [1, 1.25, 1.5, 1.75, 2, 2.25, 2.5]) {
      await page.setViewportSize({
        width: Math.floor(1280 / scale),
        height: Math.floor(720 / scale),
      });
      for (const [i, label] of labels.entries()) {
        if (i) await key("ArrowRight");
        assert.equal(
          await current.getAttribute("data-do"),
          "tab" + Math.max(0, i - 1),
        );
        await key("Enter");
        await page
          .locator('nav [data-do="tab' + i + '"][aria-current="page"]:focus')
          .waitFor({ timeout: 3000 });
        assert.equal(await page.getByRole("main", { name: label }).count(), 1);
        for (const name of en
          ? ["Device", "Profile"]
          : ["Устройство", "Профиль"])
          assert.equal(
            await page
              .locator("header")
              .getByRole("combobox", { name, exact: true })
              .count(),
            1,
          );
        const overflow = await page.evaluate(() => {
          const button = $('nav [aria-current="page"]');
          const original = button.lastChild.textContent;
          const model = $("header strong");
          const oldModel = model.textContent;
          button.lastChild.textContent = original.repeat(30);
          model.textContent = "LongModelName".repeat(20);
          const problems = [
            ...document.querySelectorAll(
              "html,nav,header,main,.page,.card,footer",
            ),
          ]
            .filter((e) => e.scrollWidth > e.clientWidth + 1)
            .map((e) => e.className || e.tagName);
          button.lastChild.textContent = original;
          model.textContent = oldModel;
          return problems;
        });
        assert.deepEqual(overflow, [], label + " at " + scale);
      }
      await key("Home");
      await key("Enter");
      await page.locator("#scroll").waitFor();
      const failures = await page.evaluate(() => {
        const errors = [];
        for (const width of [0, 24, 1200]) {
          for (const hidden of [0, 1, 2, 3]) {
            opts().view = {
              nameWidth: width,
              riskWidth: width,
              groupWidth: width,
              checkWidth: width,
              width: 240,
              hideRisk: !!(hidden & 1),
              hideCategory: !!(hidden & 2),
            };
            render();
            const head = $(".head"),
              row = $(".item");
            if (
              [
                document.documentElement,
                $(".list"),
                $("#scroll"),
                head,
                row,
              ].some((e) => e.scrollWidth > e.clientWidth + 1) ||
              getComputedStyle(head).gridTemplateColumns !==
                getComputedStyle(row).gridTemplateColumns ||
              row.children[1].clientWidth < 100 ||
              row.children[2].clientWidth < 80
            )
              errors.push({
                width,
                hidden,
                layout: getComputedStyle(row).gridTemplateColumns,
              });
          }
        }
        return errors;
      });
      assert.deepEqual(failures, [], "Column alignment at " + scale);
      await current.focus();
    }
  }
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.evaluate(({ en, view }) => {
    pref.en = en;
    opts().view = view;
    render();
  }, saved);
  console.log(
    "PASS RU/EN keyboard navigation, 84 section layouts, 168 column layouts",
  );
};
