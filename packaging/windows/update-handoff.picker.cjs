"use strict";
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const { once } = require("node:events");
const { createInterface } = require("node:readline");

async function test() {
  const env = process.env;
  assert.equal(process.platform, "win32");
  assert.equal(env.RUNNER_ENVIRONMENT, "github-hosted");
  assert.equal(env.RUNNER_ARCH, "X64");
  assert.equal(env.GITHUB_WORKFLOW, "Windows update handoff");
  assert.equal(env.GITHUB_REPOSITORY, "KosenkovPro/CheKakDroidTrim");
  assert.equal(env.TRIM_COVERAGE_ID, "store.chekak.droidtrim.transfertest" + env.GITHUB_RUN_ID);
  const { chromium } = require("playwright-core");
  const child = spawn(process.execPath, ["docs/transfer-picker.cjs", "--stress"], {
    stdio: ["ignore", "pipe", "inherit"],
    env: {
      ...env,
      WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS:
        "--remote-debugging-address=127.0.0.1 --remote-debugging-port=19402",
    },
  });
  const done = once(child, "close");
  let browser, count = 0, redacted = false, clean = false;
  const fixture = "picker-test-only";
  try {
    for await (const line of createInterface({ input: child.stdout })) {
      assert(!line.includes(fixture));
      console.log(line);
      if (line.startsWith("PASS picker cancellation")) count++;
      if (line === "PASS redacted history") redacted = true;
      if (line === "PASS session exit after cancellation") clean = true;
      if (line !== "Enter a dummy string and choose Import") continue;
      assert.equal(count, 20);
      assert(!browser);
      browser = await chromium.connectOverCDP("http://127.0.0.1:19402", { timeout: 15000 });
      const pages = browser.contexts().flatMap(c => c.pages())
        .filter(p => /^https?:\/\/tauri\.localhost\//.test(p.url()));
      assert.equal(pages.length, 1);
      const dialog = pages[0].locator("dialog[open]");
      const plan = await dialog.locator("#confirmText").innerText({ timeout: 10000 });
      assert(plan.includes("emulator-5584 · #0 · com.android.egg"));
      assert.match(plan, /Choose file after confirmation|Выбор файла после подтверждения/);
      await dialog.locator('input[type="password"]').fill(fixture);
      await dialog.getByRole("button", { name: /^(Import|Импорт)$/ }).click();
      // Leave the native file chooser untouched. The test cancels via MCP.
    }
    assert.deepEqual(await done, [0, null]);
    assert.equal(count, 21);
    assert(browser && redacted && clean);
  } finally {
    if (browser) await browser.close();
    if (child.exitCode === null) child.kill();
  }
}
test().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
