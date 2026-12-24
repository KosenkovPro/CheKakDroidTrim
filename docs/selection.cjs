const assert = require("node:assert/strict");

module.exports = async function selection(page) {
  const check = page.locator("#check");
  const state = () => check.evaluate((el) => [el.checked, el.indeterminate, el.disabled]);
  const selectedIds = () => page.evaluate(() => [...selected].sort());
  const ids = await page.evaluate(() => {
    const ids = rows.map((r) => r.p);
    d.roles = { [user.id]: { [ids[0]]: "home" } };
    d.oem.components[ids[1]] = "launcher";
    d.critical = [ids[2]];
    rows[3].unsafe = true;
    render();
    return ids;
  });
  assert.equal(ids.length, 5000);
  assert.deepEqual(await state(), [false, false, false]);
  await check.click();
  assert.deepEqual(await selectedIds(), ids.slice(4).sort());
  assert.deepEqual(await state(), [true, false, false]);
  await check.press("Space");
  assert.deepEqual(await selectedIds(), []);
  await page.fill("#query", ids[0]);
  assert.deepEqual(await state(), [false, false, true]);
  await page.click(".item input");
  assert.deepEqual(await state(), [true, false, false]);
  await page.fill("#query", "");
  assert.deepEqual(await state(), [false, true, false]);
  const result = await page.evaluate(async () => {
    const first = await mcpTool("packages", { limit: 5 });
    await mcpTool("select", { mode: "allFiltered" });
    const last = await mcpTool("packages", { offset: 4999 });
    return [first.items.map((r) => [r.bulkEligible, r.selected]), last.items[0].selected];
  });
  assert.deepEqual(result, [[
    [false, true], [false, false], [false, false], [false, false], [true, false],
  ], true]);
  assert.deepEqual(await state(), [true, false, false]);
  await page.fill("#query", ids[0]);
  await check.click();
  assert.deepEqual(await selectedIds(), ids.slice(4).sort());
  await page.fill("#query", "");
  await check.click();
  assert.deepEqual(await selectedIds(), []);
  await page.evaluate(() => {
    delete d.roles;
    delete d.critical;
    d.oem.components = {};
    refresh();
    reset();
    render();
  });
  console.log("PASS mixed bulk eligibility, protected-only filter, keyboard clear and offscreen selection");
  await page.click("[data-do=tab5]");
  const widths = { nameWidth: 250, width: 140, groupWidth: 111, riskWidth: 120, checkWidth: 35 };
  for (const [k,v] of Object.entries(widths)) await page.fill("#z" + k, String(v));
  const columns = ["p", "s", "cat", "risk", "name"];
  for (const [i, sort] of columns.entries()) {
    const secondary = columns[(i+1) % columns.length];
    await page.selectOption("#zsort", sort);
    await page.selectOption("#zsecondary", secondary);
    await page.click('[data-do="x:view"]');
    await page.waitForFunction(([a,b]) => !busy && opts().view?.sort === a &&
      opts().view.secondary === b, [sort, secondary]);
    for (const [k,v] of Object.entries(widths))
      assert.equal(await page.inputValue("#z" + k), String(v));
    const ordered = await page.evaluate(([a,b]) => {
      const collator = new Intl.Collator();
      return rows.every((r,i) => i === 0 || (
        collator.compare(rows[i-1][a], r[a]) ||
        collator.compare(rows[i-1][b], r[b]) ||
        collator.compare(rows[i-1].p, r.p)
      ) < 0);
    }, [sort, secondary]);
    assert(ordered);
  }
  await page.evaluate(() => {
    delete opts().view;
    save();
    refresh();
    reset();
    render();
  });
  await page.click("[data-do=tab0]");
  console.log("PASS five primary and secondary sort options, column widths retained");
};
