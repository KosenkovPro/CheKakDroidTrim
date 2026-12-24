const assert = require("node:assert/strict");

// Edge with simulated native transport only.
module.exports = async function snapshot(page) {
  const saved = await page.evaluate(() => {
    const saved = { tab, en: pref.en };
    pref.en = true;
    window.batchRows = [];
    window.auditCalls = [];
    window.fixture = {
      device_id: serial,
      meta: { profileGenerations: { 10: 12, 11: 15 } },
      users: [10, 11].map((id) => ({
        id,
        issues: [],
        packages: [{ name: "org.example.app0002", state: "Disabled" }],
      })),
    };
    tab = 1;
    render();
    return saved;
  });
  const preview = await page.evaluate(() =>
    mcpTool("snapshot", { serial, action: "compare", id: "saved.json" }),
  );
  assert.deepEqual(
    preview.applicable.map((g) => g.user),
    [10, 11],
  );
  assert.match(preview.digest, /^[0-9a-f]{64}$/);
  for (const generation of [16, undefined]) {
    const result = await page.evaluate(async (n) => {
      window.fixture.meta.profileGenerations[11] = n;
      const args = { serial, id: "saved.json" };
      const preview = await mcpTool("snapshot", { ...args, action: "compare" });
      await window.clientRequest({
        payload: {
          id: 713,
          name: "snapshot",
          args: { ...args, action: "restore" },
        },
      });
      return [preview, window.lastReply, window.auditCalls, $("dialog").open];
    }, generation);
    const [plan, reply, calls, opened] = result;
    assert.equal(
      plan.profileIdentities[11],
      generation ? "replaced" : "unknown",
    );
    assert.equal(plan.blocked, true);
    assert.deepEqual(plan.applicable, []);
    assert.equal(reply.failed, true);
    assert.match(reply.output, /targets blocked/);
    assert(!opened && !calls.includes("Apply") && !calls.includes("Probe"));
  }
  const stale = await page.evaluate(async (expectedDigest) => {
    window.fixture.meta.profileGenerations[11] = 15;
    window.fixture.utc_ms = 42;
    await window.clientRequest({
      payload: {
        id: 714,
        name: "snapshot",
        args: { serial, action: "restore", id: "saved.json", expectedDigest },
      },
    });
    delete window.fixture.utc_ms;
    return window.lastReply;
  }, preview.digest);
  assert.equal(stale.failed, true);
  assert.match(stale.output, /Restore plan changed/);
  await page.click('[data-do="snapshot"]');
  await page.waitForSelector("dialog[open]");
  assert.match(await page.innerText("dialog"), /#11 · org.example.app0002/);
  await page.keyboard.press("Escape");
  await page.waitForFunction(() => !busy);
  assert(!(await page.evaluate(() => window.auditCalls)).includes("Apply"));
  await page.evaluate((expectedDigest) => {
    window.snapshotRequest = window.clientRequest({
      payload: {
        id: 715,
        name: "snapshot",
        args: { serial, action: "restore", id: "saved.json", expectedDigest },
      },
    });
  }, preview.digest);
  await page.waitForSelector("dialog[open]");
  await page.click("dialog [data-do=yes]");
  await page.evaluate(() => window.snapshotRequest);
  const [reply, selection] = await page.evaluate(() => [
    window.lastReply,
    window.selectionConfirmation,
  ]);
  assert.equal(reply.failed, false);
  assert.equal(reply.output.counts.verified, 2);
  assert.equal(selection.full.id, "saved.json");
  assert.equal(selection.full.external, undefined);
  await page.evaluate(async (saved) => {
    for (const k of [
      "batchRows",
      "fixture",
      "auditCalls",
      "snapshotRequest",
      "selectionConfirmation",
      "applied",
      "appliedContext",
    ])
      delete window[k];
    tab = saved.tab;
    pref.en = saved.en;
    await task(sync);
  }, saved);
  console.log(
    "PASS full snapshot identity, digest, cancellation and scoped confirmation",
  );
};
