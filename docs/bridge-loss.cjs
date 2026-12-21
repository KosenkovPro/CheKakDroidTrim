// Kill only the dedicated WebView2 child of this read-only test, once before dispatch.
const { guard } = require("./tasks-lab.cjs");
const { spawn, execFileSync } = require("node:child_process");
const { resolve, dirname, basename } = require("node:path");
const { once } = require("node:events");
const assert = require("node:assert/strict");
async function exercise() {
  guard();
  const exe = resolve(process.env.TRIM_COVERAGE_EXE || "target/lab.exe");
  assert.equal(basename(exe), "lab.exe");
  assert(
    dirname(exe) === resolve("target") ||
      dirname(dirname(exe)) === resolve("target/coverage"),
  );
  const version = require("../tauri.conf.json").version;
  const host = spawn(exe, ["--call", "status", "{}", "--access", "inspect"], {
    env: { ...process.env, TRIM_BRIDGE_TRACE: "1" },
  });
  const done = once(host, "close");
  const timer = setTimeout(() => host.kill(), 90000);
  let trace = "",
    reply = "",
    forced = false;
  host.stdout.on("data", (v) => (reply += v));
  host.stderr.on("data", (v) => {
    trace += v;
    if (
      forced ||
      !trace.includes("trim-bridge Loaded ") ||
      trace.includes("trim-bridge Ready ")
    )
      return;
    forced = true;
    const check = [
      "$ErrorActionPreference='Stop'",
      "$owner=Get-Process -Id " + host.pid,
      "if($owner.Path -ne $env:TRIM_HOST_PATH){throw 'Wrong parent'}",
      "$child=@(Get-CimInstance Win32_Process -Filter \"name='msedgewebview2.exe' AND ParentProcessId=" +
        host.pid +
        "\" |Where-Object {$_.CommandLine.Contains('--webview-exe-name=lab.exe') -and $_.CommandLine.Contains('--webview-exe-version=" +
        version +
        "') -and $_.CommandLine.Contains($env:LOCALAPPDATA+'\\store.chekak.droidtrim.lab\\EBWebView')})",
      "if($child.Count -ne 1){throw 'Unexpected WebView2 child count'}",
      "$p=Get-Process -Id $child[0].ProcessId",
      "if($p.Path -ne $child[0].ExecutablePath -or [math]::Abs(($p.StartTime-$child[0].CreationDate).TotalMilliseconds) -ge 5){throw 'Child changed'}",
      "Stop-Process -InputObject $p",
    ].join(";");
    execFileSync(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-Command", check],
      {
        timeout: 8000,
        windowsHide: true,
        env: { ...process.env, TRIM_HOST_PATH: exe },
      },
    );
  });
  try {
    assert.deepEqual(await done, [0, null], trace);
    assert(forced);
    assert.match(trace, /Recovery [0-9]+ms[\s\S]*Ready [0-9]+ms/);
    assert.equal((trace.match(/trim-bridge Reply /g) || []).length, 1);
    const result = JSON.parse(reply);
    assert.equal(result.serial, "emulator-5584");
    assert.equal(result.policy, "read");
    assert(!result.busy && !result.stale);
    console.log("PASS isolated WebView2 exit, recovery and status");
  } finally {
    clearTimeout(timer);
  }
}
exercise().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
