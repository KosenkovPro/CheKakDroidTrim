const assert = require("node:assert/strict");

module.exports = async function dialogs(page) {
  const key = (name) => page.keyboard.press(name);
  const prior = await page.evaluate(() => pref.en);
  const visible = async (selector) => {
    const clipped = await page.locator(selector).evaluateAll((buttons) =>
      buttons
        .filter((button) => {
          const r = button.getBoundingClientRect();
          return (
            r.top < 0 ||
            r.left < 0 ||
            r.right > innerWidth ||
            r.bottom > innerHeight ||
            !r.width ||
            !r.height ||
            !button.contains(
              document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2),
            )
          );
        })
        .map((button) => button.dataset.do),
    );
    assert.deepEqual(clipped, []);
  };
  for (const en of [false, true]) {
    for (const scale of [1, 1.25, 1.5, 1.75, 2, 2.25, 2.5]) {
      await page.setViewportSize({
        width: Math.floor(1280 / scale),
        height: Math.floor(720 / scale),
      });
      await page.evaluate((en) => {
        pref.en = en;
        $("#query").focus();
        window.dialogDecision = confirmPlan(
          "BEGIN\n" + "org.example.long_identifier".repeat(400) + "\nEND",
          en
            ? "Confirm selected package changes"
            : "Подтвердить изменения выбранных пакетов",
        );
      }, en);
      assert.equal(
        await page
          .getByRole("dialog", {
            name: en ? "Confirm action" : "Подтверждение действия",
          })
          .count(),
        1,
      );
      assert.equal(await page.locator(":focus").getAttribute("data-do"), "no");
      assert.equal(await page.locator("#actions button").count(), 2);
      await visible("#actions button");
      await key("Shift+Tab");
      assert(
        await page.evaluate(() => {
          const area = $("#confirmText").parentElement;
          return (
            document.activeElement === area &&
            area.scrollTop === 0 &&
            area.scrollHeight > area.clientHeight &&
            area.clientHeight >= 80 &&
            area.scrollWidth <= area.clientWidth
          );
        }),
      );
      await key("End");
      await page.waitForFunction(
        () => {
          const area = $("#confirmText").parentElement;
          return area.scrollTop + area.clientHeight >= area.scrollHeight - 1;
        },
        null,
        { timeout: 3000 },
      );
      await visible("#actions button");
      await key("Escape");
      assert.equal(await page.evaluate(() => window.dialogDecision), false);
      assert.equal(await page.locator(":focus").getAttribute("id"), "query");
    }

    await page.evaluate(() => {
      for (let i = 0; i < 10; i++) {
        const t = sessionTasks.create("system_health", 60000, false);
        sessionTasks.finish(t, "completed", {
          checks: "long-result".repeat(600),
        });
      }
      showSessionTasks();
    });
    const modal = page.getByRole("dialog", {
      name: en ? "Session tasks" : "Задачи сеанса",
    });
    assert.equal(await modal.count(), 1);
    assert.equal(
      await modal.getByRole("group", { name: /system_health/ }).count(),
      10,
    );
    await modal.locator("#taskPanel button").first().click();
    await key("End");
    await page.waitForFunction(
      () => {
        const el = $("#taskOutput");
        return (
          el.scrollTop > 0 &&
          el.scrollTop + el.clientHeight >= el.scrollHeight - 1
        );
      },
      null,
      { timeout: 3000 },
    );
    const checks = await page.evaluate(() => {
      const output = $("#taskOutput");
      const scroll = output.scrollTop;
      const button = $("#taskPanel button");
      const id = button.dataset.do;
      const completed = sessionTasks.create("privacy_report", 60000, false);
      sessionTasks.finish(completed, "completed", {});
      updateSessionPanel();
      const retained =
        output === document.activeElement && output.scrollTop === scroll;
      document.querySelectorAll("#taskPanel button")[1].focus();
      updateSessionPanel();
      const restored = document.activeElement.dataset.do === id;
      output.focus();
      sessionTasks.get(output.dataset.task, false).expires = 0;
      updateSessionPanel();
      return [
        retained,
        restored,
        output.hidden,
        output.textContent,
        document.activeElement.dataset.do,
      ];
    });
    assert.deepEqual(checks, [true, true, true, "", "sessionClose"]);
    await visible("[data-do=sessionClose]");
    await key("Escape");
    await page.waitForFunction(() => !$("#taskOutput"));
    await page.evaluate(() => sessionTasks.entries.clear());
  }
  await page.evaluate((en) => {
    pref.en = en;
    delete window.dialogDecision;
  }, prior);
  await page.setViewportSize({ width: 1280, height: 720 });
  console.log(
    "PASS 14 long plan layouts, keyboard cancellation, task focus and expiry",
  );
};
