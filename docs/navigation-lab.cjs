// Only the internal sections. External links must never be opened by this test.
const { main, guard, serial } = require("./tasks-lab.cjs");
const { execFileSync } = require("node:child_process");
const assert = require("node:assert/strict");
const sections = [
  "apps",
  "snapshots",
  "history",
  "settings",
  "about",
  "center",
];
const exe = process.env.TRIM_COVERAGE_EXE || "target/lab.exe";

function check(state, tab) {
  assert.equal(state.tab, tab, sections[tab]);
  assert.equal(state.serial, serial);
  assert.equal(state.profile, 0);
  assert.equal(state.stale, false);
  assert.equal(state.awaitingConfirmation, false);
  assert.deepEqual(state.selected, []);
}

async function run() {
  await main({
    names: ["navigate"],
    async session({ rpc, status }) {
      for (const [tab, page] of sections.entries()) {
        guard();
        const reply = await rpc("tools/call", {
          name: "navigate",
          arguments: { page },
        });
        assert.equal(reply.isError, false, page);
        check(JSON.parse(reply.content[0].text), tab);
        check(await status(), tab);
      }
      console.log(
        "PASS MCP navigate and follow-up status for all six sections",
      );
    },
  });
  for (const [tab, page] of sections.entries()) {
    guard();
    const output = execFileSync(
      exe,
      [
        "--call",
        "navigate",
        JSON.stringify({ page }),
        "--allow-tools",
        "navigate",
      ],
      { encoding: "utf8", timeout: 90000 },
    );
    check(JSON.parse(output), tab);
    console.log("PASS CLI", page);
  }
}

run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
