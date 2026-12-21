"""Read-only CLI smoke checks for the three disposable AVDs, one at a time."""
import json
import subprocess
import sys

serial = sys.argv[1]
avd, api = {"emulator-5584": ("Api36", "36"),
            "emulator-5586": ("Medium_Phone", "26"),
            "emulator-5590": ("Pixel_7", "37")}[serial]


def adb(*args):
    return subprocess.check_output(["adb", "-s", serial, *args], encoding="utf-8", timeout=30).strip()


def guard():
    if (subprocess.check_output(["adb", "devices"], encoding="utf-8").strip().splitlines()[1:] !=
            [serial + "\tdevice"] or adb("emu", "avd", "name").splitlines()[0] != avd or
            adb("shell", "getprop", "ro.kernel.qemu") != "1" or
            adb("shell", "getprop", "ro.build.version.sdk") != api or
            adb("shell", "getprop", "sys.boot_completed") != "1"):
        raise SystemExit("Expected only the specified fully booted disposable AVD")


def call(tool, **args):
    guard()
    result = subprocess.run(["target/lab.exe", "--call", tool, json.dumps(dict(serial=serial, **args))],
                            stdout=subprocess.PIPE, timeout=100)
    if result.returncode:
        raise RuntimeError(f"{tool} exited {result.returncode}: {result.stdout[:180]!r}")
    return json.loads(result.stdout)


print(avd, api, flush=True)
call("reactivation_history")
watch = call("reactivation_history")
print("Watch", watch["watch"], flush=True)
series = call("performance", action="record", samples=2, intervalMs=1000)
print("Metrics", sorted(series["summary"]), "missing", [s["missing"] for s in series["samples"]], flush=True)
assert len(series["samples"]) == 2 and len(series["summary"]) == 10
assert all(not row["missing"] and len(row["topRss"]) == 12 for row in series["samples"])
assert 0 in watch["watch"]["compared"]
assert watch["watch"]["added"] == 0
package = "com.android.egg"
app = call("performance", action="record", samples=2, intervalMs=1000, package=package, user=0)
assert app["target"]["package"] == package and app["target"]["user"] == 0
print("Package", package, "missing", [s["missing"] for s in app["samples"]], flush=True)
assert len(app["summary"]) == 14 and all(not row["missing"] for row in app["samples"])
print("PASS", flush=True)
