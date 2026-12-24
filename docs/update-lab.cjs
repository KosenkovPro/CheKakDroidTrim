// Read GitHub metadata only. Never approve or launch an installer.
const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const { main, guard } = require("./tasks-lab.cjs");
async function run() {
  let previous;
  await main({
    names: ["update"],
    async session({ rpc }) {
      const call = async (args, failed = false) => {
        guard();
        const reply = await rpc("tools/call", {
          name: "update",
          arguments: args,
        });
        assert.equal(reply.isError, failed, reply.content[0].text);
        return failed
          ? reply.content[0].text
          : JSON.parse(reply.content[0].text);
      };
      for (const channel of ["stable", "preview", "rollback"]) {
        const r = await call({ target: "check", channel });
        console.log(channel, r.latest || "none");
        if (channel === "rollback") previous = r.release;
        if (r.release) {
          assert.equal(r.latest, r.release.tag);
          assert.match(r.release.commit, /^[a-f0-9]{40}$/);
          assert.equal(r.release.channel, channel);
          for (const field of ["sha256", "digest"])
            assert.match(r.release[field], /^[a-f0-9]{64}$/);
          assert.equal(
            r.release.url,
            "https://github.com/KosenkovPro/CheKakDroidTrim/releases/download/" +
              r.latest +
              "/" +
              r.release.name,
          );
        }
      }
      assert(previous);
      assert.match(
        await call({ target: "install", channel: "rollback" }, true),
        /Expected digest required/,
      );
      const wrong =
        (previous.digest[0] === "0" ? "1" : "0") + previous.digest.slice(1);
      assert.match(
        await call(
          { target: "install", channel: "rollback", expectedDigest: wrong },
          true,
        ),
        /Release changed/,
      );
    },
  });
  guard();
  const cli = JSON.parse(
    execFileSync(
      process.env.TRIM_COVERAGE_EXE || "target/lab.exe",
      [
        "--call",
        "update",
        JSON.stringify({ target: "check", channel: "rollback" }),
        "--allow-tools",
        "update",
      ],
      { encoding: "utf8", timeout: 120000 },
    ),
  );
  assert.deepEqual(cli.release, previous);
  console.log("PASS MCP and CLI", JSON.stringify(previous));
}
run().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
