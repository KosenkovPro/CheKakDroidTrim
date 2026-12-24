const assert = require("node:assert/strict");

// Only run inside test.cjs with the simulated Tauri transport.
module.exports = async function applyPlan(page, batch) {
  const args = { ...batch, all: true, to: "Uninstalled" };
  const plan = await page.evaluate(async (args) => {
    const pkg = args.packages[0];
    window.oldPlanData = { roles: d.roles, users: d.users, cats };
    d.users = [...d.users.filter(u => u.id !== 11),
      { id: 11, rows: { [pkg]: "Enabled", "org.client": "Enabled" },
        issues: [], counts: [2,2,2,0], name: "Second" }];
    d.roles = { 11: { [pkg]: "second-role" } };
    cats = [{ format: "test", data: { [pkg]: { removal: "Recommended", neededBy: ["org.client"] } } }];
    window.auditCalls = [];
    return mcpTool("preview", args);
  }, args);
  assert.match(plan.digest, /^[0-9a-f]{64}$/);
  assert.equal(plan.summary.length, 2);
  assert.doesNotMatch(plan.summary[0], /second-role|dependencies/);
  assert.match(plan.summary[1], /second-role · dependencies/);
  const pinned = { ...args, expectedDigest: plan.digest };
  for (const change of ["scope", "package", "role", "dependency", "generation", "archive"]) {
    const result = await page.evaluate(async ({ pinned, change }) => {
      const pkg = pinned.packages[0];
      const original = opts().archive;
      const secondary = d.users.find(u => u.id === 11);
      if (change === "scope") pinned.all = false;
      if (change === "package") pinned.packages.push("org.example.app4999");
      if (change === "role") d.roles[11][pkg] = "changed";
      if (change === "dependency") secondary.rows["org.client"] = "Disabled";
      if (change === "generation") d.meta.profileGenerations[11] += 100;
      if (change === "archive") opts().archive = !original;
      try {
        await window.clientRequest({payload: { id: 707, name: "apply", args: pinned }});
        return [window.lastReply, $("dialog").open];
      } finally {
        d.roles[11][pkg] = "second-role";
        secondary.rows["org.client"] = "Enabled";
        if (change === "generation") d.meta.profileGenerations[11] -= 100;
        opts().archive = original;
      }
    }, { pinned, change });
    assert.deepEqual(result, [{ id: 707, failed: true, output: "Plan changed. Preview again." }, false], change);
  }
  await page.evaluate((args) => {
    window.remote = window.clientRequest({ payload: { id: 708, name: "apply", args } });
  }, pinned);
  await page.waitForSelector("dialog[open]");
  assert.equal(await page.evaluate(() => overview().confirmationStage), "review");
  assert.equal(await page.innerText("dialog [data-do=yes]"), "Next");
  assert((await page.innerText("dialog")).includes(plan.digest));
  await page.click("dialog [data-do=yes]");
  await page.waitForFunction(() => document.querySelector("dialog[open]")?.innerText.includes("Remove apps"));
  const warning = await page.innerText("dialog");
  assert.equal(await page.evaluate(() => overview().confirmationStage), "remove");
  for (const id of [10, 11]) assert(warning.includes("#" + id + " " + args.packages[0]));
  await page.click("dialog [data-do=no]");
  const outcome = await page.evaluate(async () => {
    await window.remote;
    d.roles = window.oldPlanData.roles;
    d.users = window.oldPlanData.users;
    cats = window.oldPlanData.cats;
    delete window.oldPlanData;
    return [window.lastReply, window.auditCalls];
  });
  assert.deepEqual(outcome, [{ id: 708, failed: true, output: "cancelled" }, Array(8).fill("Preview")]);
  assert.equal(await page.evaluate(() => overview().confirmationStage), null);
  console.log("PASS profile roles, dependencies, six plan mismatches and separate removal refusal");
};
