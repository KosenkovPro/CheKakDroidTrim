const fs = require("node:fs");
const path = require("node:path");
const assert = require("node:assert/strict");
const id = JSON.parse(process.env.TAURI_CONFIG).identifier;
assert.match(id, /^store\.chekak\.droidtrim\.preferences\d+$/);
const dir = path.resolve("target", id);
const pkg = "com.android.egg";
const name = "Переход 1.6.1";
const note = "Заметка при обновлении";
const view = {
  sort: "name",
  secondary: "risk",
  compact: true,
  favorite: pkg,
  favorites: true,
  hideCategory: true,
  hideRisk: false,
  width: 130,
  nameWidth: 250,
  groupWidth: 116,
  riskWidth: 121,
  checkWidth: 38,
};
const expected = { ...view, star: [pkg] };
delete expected.favorite;
const legacy = { name, packages: [pkg] };
const current = { name: name + " (2)", packages: [pkg], generation: 0 };
async function session(version, step) {
  const exe = path.join(dir, version + ".exe");
  assert(fs.readFileSync(exe).includes(Buffer.from(id)));
  process.env.TRIM_COVERAGE_EXE = exe;
  delete require.cache[require.resolve("./tasks-lab.cjs")];
  const { main, serial } = require("./tasks-lab.cjs");
  const target = { serial, user: 0 };
  await main({
    names: ["settings", "details", "view", "presets"],
    async session({ status, rpc, lastId, notifyCancel, pause }) {
      const call = async (name, args) => {
        const reply = await rpc("tools/call", { name, arguments: args });
        assert.equal(reply.isError, false, name + " rejected");
        return JSON.parse(reply.content[0].text);
      };
      const presets = (action, fields = {}) =>
        call("presets", { ...target, action, ...fields });
      const initial = await status();
      assert.equal(initial.serial, serial);
      assert.equal(initial.profile, 0);
      assert.equal(initial.policy, "read");
      assert.equal(initial.settingsStorage, undefined);
      if (step === 0) {
        assert.deepEqual(await presets("list"), []);
        await call("settings", { key: "en", value: true });
        await call("settings", { key: "light", value: true });
        await call("view", { ...target, ...view });
        await call("details", { package: pkg, note });
        assert.deepEqual(await presets("save", legacy), [legacy]);
      } else {
        assert.equal(initial.settings.en, true);
        assert.equal(initial.settings.light, step === 1);
        assert.equal((await call("details", { package: pkg })).note, note);
        assert.deepEqual(initial.settings.view, expected);
        assert.deepEqual(
          await presets("list"),
          step === 1 ? [legacy] : [legacy, current],
        );
        if (step === 1) {
          const pending = rpc("tools/call", {
            name: "presets",
            arguments: { ...target, action: "load", name },
          });
          const request = lastId();
          for (let i = 0; i < 60 && !(await status()).awaitingConfirmation; i++)
            await pause(100);
          assert((await status()).awaitingConfirmation);
          notifyCancel(request);
          const denied = await pending;
          assert(denied.isError);
          assert.equal(JSON.parse(denied.content[0].text), "cancelled");
          assert.deepEqual((await status()).selected, []);
          await call("settings", { key: "light", value: false });
          await presets("save", {
            name: current.name,
            packages: current.packages,
          });
        }
      }
      assert.deepEqual((await status()).settings.view, expected);
      console.log("PASS", step, version);
    },
  });
}
(async () => {
  for (const [step, version] of [
    "previous",
    "current",
    "previous",
    "current",
  ].entries())
    await session(version, step);
})().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
