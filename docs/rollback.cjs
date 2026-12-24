const assert = require("node:assert/strict");

// The only accepted plan in this test uses the simulated transport in test.cjs.
module.exports = async function rollback(page) {
  const history = await page.evaluate(async () => {
    window.batchRows = [];
    for (let batch = 5000; batch > 0; batch--) {
      const goal = {
        user: batch % 2,
        package: "org.example.app0002",
        to: "Enabled",
      };
      window.batchRows.push(
        {
          entry: {
            batch,
            goal,
            result: batch === 5000 ? { Ok: "Disabled" } : { Ok: "Enabled" },
          },
        },
        { entry: { batch, point: batch + ".json" } },
      );
    }
    const scoped = await batches(0);
    const full = await batches();
    delete window.batchRows;
    return [scoped.length, scoped[0].batch, full.length, full[0].batch];
  });
  assert.deepEqual(history, [2499, "4998", 4999, "4999"]);
  const saved = await page.evaluate(() => {
    const saved = { tab, report, en: pref.en };
    pref.en = true;
    window.batchRows = [
      { entry: { batch: 42, point: "42-test.json" } },
      ...[10, 11].map((user) => ({
        entry: {
          batch: 42,
          result: { Ok: "Enabled" },
          goal: {
            user,
            package: "org.example.app0002",
            from: "Disabled",
            to: "Enabled",
          },
        },
      })),
    ];
    tab = 5;
    render();
    return saved;
  });
  for (const identity of ["replaced", "unknown"]) {
    const report = await page.evaluate(async (identity) => {
      window.testIdentities = {11: identity};
      window.auditCalls = [];
      try {
        const args = {serial:"TEST-A", batch:"42", action:"preview"};
        const preview = await mcpTool("rollback", args);
        await window.clientRequest({
          payload: {id: 702, name: "rollback", args: {...args, action:"apply"}},
        });
        return [preview.blocked, preview.applicable, preview.summary, window.lastReply,
          window.auditCalls.includes("Apply"), $("dialog").open];
      } finally {
        delete window.testIdentities;
      }
    }, identity);
    assert.deepEqual(report.slice(0, 2), [true, []]);
    assert.match(report[2].join("\n"), identity === "replaced" ? /Profile replaced/ : /serial could not be verified/);
    assert.equal(report[3].failed, true);
    assert.match(report[3].output, /targets blocked/);
    assert.deepEqual(report.slice(4), [false, false]);
  }
  const preview = async (all) => {
    await page.locator("#zrollbackAll").setChecked(all);
    await page.click('[data-do="x:rollback:preview"]');
    await page.waitForFunction(
      () => !busy && $("#zbatch")?.value === "42",
      null,
      { timeout: 3000 },
    );
    assert.equal(await page.isChecked("#zrollbackAll"), all);
    assert.deepEqual(
      await page.evaluate(() =>
        JSON.parse(report).applicable.map((g) => g.user),
      ),
      all ? [10, 11] : [10],
    );
  };
  await preview(false);
  await preview(true);
  await page.evaluate(() => {
    window.auditCalls = [];
  });
  await page.click('[data-do="x:rollback:apply"]');
  await page.waitForSelector("dialog[open]");
  assert.match(await page.innerText("dialog"), /All profiles in batch/);
  await page.keyboard.press("Escape");
  await page.waitForFunction(() => !busy);
  assert(!(await page.evaluate(() => window.auditCalls)).includes("Apply"));
  for (const all of [false, true]) {
    await page.evaluate((all) => {
      const args = { serial: "TEST-A", batch: "42", action: "apply" };
      if (!all) args.user = 10;
      window.remote = window.clientRequest({
        payload: { id: 703, name: "rollback", args },
      });
    }, all);
    await page.waitForSelector("dialog[open]");
    const text = await page.innerText("dialog");
    assert(text.includes("#10 · org.example.app0002"));
    assert.equal(text.includes("#11 · org.example.app0002"), all);
    await page.click(all ? "dialog [data-do=yes]" : "dialog [data-do=no]");
    await page.evaluate(() => window.remote);
    if (!all) {
      assert.deepEqual(await page.evaluate(() => window.lastReply), {
        id: 703,
        failed: true,
        output: "cancelled",
      });
      assert(!(await page.evaluate(() => window.auditCalls)).includes("Apply"));
    } else {
      assert.deepEqual(
        await page.evaluate(() => window.applied.map((g) => g.user)),
        [10, 11],
      );
      assert.deepEqual(
        await page.evaluate(() =>
          window.selectionConfirmation.profiles.map((p) => [
            p.request.batch,
            p.request.user,
            p.digest,
          ]),
        ),
        [
          ["42", 10, "digest-10"],
          ["42", 11, "digest-11"],
        ],
      );
    }
  }
  const revoked = await page.evaluate(async () => {
    d.policy = "safe";
    stale = true;
    window.auditCalls = [];
    const request = async (id, mode) => {
      await window.clientRequest({
        payload: { id, name: "policy", args: { serial, mode } },
      });
      return window.lastReply;
    };
    const revoked = await request(704, "read");
    const denied = await request(705, "safe");
    return [revoked.output.mode, stale, denied.failed, denied.output, window.auditCalls];
  });
  assert.deepEqual(revoked, ["read", true, true, "Sync first", ["Policy"]]);
  await page.evaluate(async (saved) => {
    for (const key of [
      "auditCalls",
      "batchRows",
      "applied",
      "selectionConfirmation",
      "remote",
    ])
      delete window[key];
    tab = saved.tab;
    report = saved.report;
    pref.en = saved.en;
    await task(sync);
  }, saved);
  console.log("PASS rollback scope, refusal and per-profile confirmation");
};
