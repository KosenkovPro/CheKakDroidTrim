// Terminate only verified WebView2 children of our isolated read-only lab process.
const { guard } = require("./tasks-lab.cjs");
const { spawn, execFileSync } = require("node:child_process");
const { resolve, dirname, basename } = require("node:path");
const { once } = require("node:events");
const assert = require("node:assert/strict");
async function exercise() {
  const picker = process.argv.includes("--picker");
  const coveragePicker = picker && process.argv.includes("--avd");
  if (picker && !coveragePicker) {
    assert.equal(execFileSync("adb", ["devices"], {encoding:"utf8"}).trim(), "List of devices attached");
  } else guard();
  const exe = resolve(process.env.TRIM_COVERAGE_EXE || "target/lab.exe");
  assert.equal(basename(exe), "lab.exe");
  assert(
    dirname(exe) === resolve("target") ||
      dirname(exe) === resolve(require("node:os").tmpdir(), "CheKakDroidTrim-cargo-2") ||
      dirname(dirname(exe)) === resolve("target/coverage"),
  );
  const version = require("../tauri.conf.json").version;
  const id = process.env.TRIM_COVERAGE_ID || "store.chekak.droidtrim.lab";
  assert.match(id, /^store\.chekak\.droidtrim\.(lab|coveragetest\d+|archivetest\d+|kittest\d+|preferences\d+|transfertest\d+)$/);
  if (/\.(kittest|preferences|transfertest)\d+$/.test(id)) {
    assert.equal(dirname(exe), resolve("target/coverage", id));
    assert(require("node:fs").readFileSync(exe).includes(Buffer.from(id)));
  }
  if (coveragePicker) {
    assert(id.includes(".coveragetest"));
    assert.equal(dirname(dirname(exe)), resolve("target/coverage"));
    assert(require("node:fs").readFileSync(exe).includes(Buffer.from(id)));
  } else if (picker) assert(id.includes(".transfertest"));
  const ready = process.argv.includes("--ready");
  const count = process.argv.includes("--exhaust") ? 3 : process.argv.includes("--twice") ? 2 : 1;
  const triggers = picker ? ["Dispatch"] : ready ? ["Reply"] : ["Loaded","RecoveryLoaded","FinalLoaded"].slice(0,count);
  const host = spawn(exe, picker ? ["--call","inspect_archive","{}","--allow-tools","inspect_archive"] : ready ? ["--mcp","--access","inspect"] : ["--call", "status", "{}", "--access", "inspect"], {
    env: { ...process.env, TRIM_BRIDGE_TRACE: "1" },
  });
  const done = once(host, "close");
  if (ready) host.stdin.write(JSON.stringify({
    jsonrpc: "2.0", id: 1, method: "tools/call", params: {name: "status", arguments: {}},
  }) + "\n");
  const marker = resolve(process.env.LOCALAPPDATA, id, "webview-early-exit");
  const timer = setTimeout(() => host.kill(), 90000);
  let killTime = 0, trace = "",
    reply = "",
    forced = 0;
  host.stdout.on("data", (v) => (reply += v));
  host.stderr.on("data", (v) => {
    trace += v;
    if (
      forced >= triggers.length ||
      !trace.includes("trim-bridge " + triggers[forced] + " ") ||
      (!picker && !ready && trace.includes("trim-bridge Ready "))
    )
      return;
    forced++;
    const check = [
      "$ErrorActionPreference='Stop'",
      "$owner=Get-Process -Id " + host.pid,
      ...(picker ? [
        "Start-Sleep -Milliseconds 1400",
        "Add-Type -AssemblyName UIAutomationClient",
        "$ui=[System.Windows.Automation.AutomationElement]",
        "$cond=New-Object System.Windows.Automation.PropertyCondition($ui::ProcessIdProperty,$owner.Id)",
        "$dialogs=@($ui::RootElement.FindAll([System.Windows.Automation.TreeScope]::Children,$cond) | Where-Object {$_.Current.ClassName -eq '#32770'})",
        "if($dialogs.Count -ne 1){throw 'Expected one native file picker'}",
      ] : []),
      "if($owner.Path -ne $env:TRIM_HOST_PATH){throw 'Wrong parent'}",
      "$child=@(Get-CimInstance Win32_Process -Filter \"name='msedgewebview2.exe' AND ParentProcessId=" +
        host.pid +
        "\" |Where-Object {$_.CommandLine.Contains('--webview-exe-name=lab.exe') -and $_.CommandLine.Contains('--webview-exe-version=" +
        version +
        "') -and $_.CommandLine.Contains($env:LOCALAPPDATA+'\\" + id + "\\EBWebView')})",
      "if($child.Count -ne 1){throw 'Unexpected WebView2 child count'}",
      "$p=Get-Process -Id $child[0].ProcessId",
      "if($p.Path -ne $child[0].ExecutablePath -or [math]::Abs(($p.StartTime-$child[0].CreationDate).TotalMilliseconds) -ge 5){throw 'Child changed'}",
      "Stop-Process -InputObject $p",
    ].join(";");
    execFileSync(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-Command", check],
      {
        // Allow for cold PowerShell and CIM startup on hosted runners.
        // The separate eight-second deadline after browser loss is unchanged.
        timeout: 20000,
        windowsHide: true,
        env: { ...process.env, TRIM_HOST_PATH: exe },
      },
    );
    if (picker) {
      killTime = Date.now();
      setTimeout(() => { if (host.exitCode === null) host.kill(); }, 8000).unref();
    }
  });
  try {
    const outcome=await done;
    assert.equal(forced,triggers.length,trace);
    assert.equal(require("node:fs").statSync(marker).size, 0);
    if (picker) {
      assert.deepEqual(outcome,[6,null],trace);
      assert.equal(reply,"");
      assert(!trace.slice(trace.indexOf("trim-bridge Dispatch ")).includes("Recovery"),trace);
      console.log("PASS browser loss with native picker, exit without replay in",Date.now()-killTime,"ms");
      return;
    }
    if (ready || count===3) {
      assert.deepEqual(outcome,[6,null],trace);
      if (ready) {
        const response = JSON.parse(reply);
        assert.equal(response.id, 1);
        assert(response.result && !response.result.isError);
        assert(!trace.slice(trace.indexOf("trim-bridge Ready ")).includes("Recovery"),trace);
      } else {
        assert.equal(reply,"");
        assert(!trace.includes("trim-bridge Dispatch "),trace);
        assert(!trace.includes("trim-bridge Ready "),trace);
      }
      console.log("PASS stopped without replay",triggers);
      return;
    }
    assert.deepEqual(outcome, [0, null], trace);
    if (count===2) assert.match(trace,/FinalRecovery .*ms[\s\S]*FinalLoaded /);
    assert.match(trace, /Recovery [0-9]+ms[\s\S]*Ready [0-9]+ms/);
    const readyMs = Number(trace.match(/trim-bridge Ready (\d+)ms/)[1]);
    const recoveryMs = Number([...trace.matchAll(/trim-bridge (?:Final)?Recovery (\d+)ms/g)].at(-1)[1]);
    assert(readyMs - recoveryMs >= 5000, trace);
    assert.equal((trace.match(/trim-bridge Dispatch /g) || []).length, 1);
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
