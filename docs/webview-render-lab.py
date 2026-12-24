"""Compare read-only CLI startup with two requested WebView2 settings, Windows lab only."""
import json
import os
from pathlib import Path
import re
import subprocess
import time

env = os.environ
app = Path(env["TRIM_COVERAGE_EXE"])
identifier = json.loads(env["TAURI_CONFIG"])["identifier"]
if (os.name != "nt" or not re.fullmatch(r"store\.chekak\.droidtrim\.catalogtest[0-9]+", identifier)
        or identifier.encode() not in app.read_bytes() or env.get("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS")):
    raise SystemExit("Expected a dedicated Windows catalog lab with default browser settings")
root = Path(env["LOCALAPPDATA"]) / identifier


def guard():
    def adb(*args):
        return subprocess.check_output(["adb", *args], timeout=10).decode().strip()
    if adb("devices").splitlines()[1:] != ["emulator-5584\tdevice"]:
        raise SystemExit("Only emulator-5584 may be present")
    for key, value in [("ro.kernel.qemu", "1"), ("ro.boot.qemu.avd_name", "Api36"),
                       ("ro.build.version.sdk", "36"), ("sys.boot_completed", "1")]:
        if adb("-s", "emulator-5584", "shell", "getprop", key) != value:
            raise SystemExit("Api36 not ready")


def sample(software):
    guard()
    child = dict(env)
    if software:
        child["WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS"] = "--disable-gpu"
    start = time.monotonic()
    run = subprocess.run([app, "--call", "knowledge_update", '{"action":"status"}',
                          "--access", "inspect", "--allow-tools", "knowledge_update"],
                         env=child, timeout=75, capture_output=True)
    elapsed = round((time.monotonic() - start) * 1000)
    if run.returncode == 0:
        result = json.loads(run.stdout)
        if result["mode"] != "knowledge_update" or result["current"] != result["builtin"]:
            raise RuntimeError("Unexpected catalog status")
    elif run.returncode != 6 or b"WebView2 browser exited" not in run.stderr:
        raise RuntimeError(f"Unexpected exit {run.returncode}")
    return elapsed, run.returncode


seen = set(root.rglob("*.dmp"))
print("round,mode,elapsed_ms,exit_code,new_dumps", flush=True)
for index in range(12):
    for software in (False, True) if index % 2 == 0 else (True, False):
        elapsed, code = sample(software)
        files = set(root.rglob("*.dmp"))
        print(index+1, "disable-gpu-requested" if software else "default", elapsed, code,
              len(files-seen), sep=",", flush=True)
        seen |= files
