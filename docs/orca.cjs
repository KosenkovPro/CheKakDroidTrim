// Same synthetic transport as test.cjs. No ADB connection, no approvals.
const assert = require("node:assert/strict");
module.exports = async function reader(page,scale) {
  const wait = () => page.waitForTimeout(2300);
  await page.bringToFront();
  await wait();
  assert.equal(await page.evaluate(()=>devicePixelRatio),scale);
  await page.keyboard.press("Tab");
  await wait();
  await page.click("#query");
  await wait();
  await page.click("[data-do=tab5]");
  await page.evaluate(()=>{
    d.policy = "advanced";
    report = JSON.stringify({mode:"privacy_report",package:"org.example.app0002",
      profile:10,observedAt:1000,parts:[],issues:[],android:{}});
    selected = new Set(["org.example.app0002","org.example.app0004"]);
    render();
  });
  const preview = '[data-do="x:privacy_profile:preview:group"]';
  await page.focus(preview);
  await wait();
  await page.keyboard.press("Enter");
  await page.focus("#privacyGroupHeading");
  await wait();
  await page.focus('[data-do="x:privacy_profile:apply:group"]');
  await page.keyboard.press("Enter");
  await page.waitForSelector("dialog[open]");
  assert(await page.evaluate(()=>document.activeElement.dataset.do==="no"));
  await wait();
  await page.keyboard.press("Escape");
  await page.waitForFunction(()=>!busy && !document.querySelector("dialog[open]"));
  assert.equal(await page.evaluate(()=>window.privacyWrite),undefined);
  console.log("PASS keyboard walkthrough at",scale);
};
