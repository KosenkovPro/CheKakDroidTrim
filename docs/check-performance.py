"""Before/after CLI comparison. Only for the disposable, offline Api36 AVD."""
import json
import re
import statistics
import subprocess

SERIAL = "emulator-5584"
PACKAGE = "com.android.egg"


def adb(*args):
    return subprocess.check_output(["adb", "-s", SERIAL, "shell", *args],
                                   encoding="utf-8", timeout=20).strip()


def guard():
    devices = subprocess.check_output(["adb", "devices"], encoding="utf-8")
    if (devices.strip().splitlines()[1:] != [SERIAL + "\tdevice"]
            or adb("getprop", "ro.kernel.qemu") != "1"
            or adb("getprop", "ro.boot.qemu.avd_name") != "Api36"
            or adb("getprop", "ro.build.version.sdk") != "36"
            or adb("getprop", "sys.boot_completed") != "1"
            or adb("pm", "list", "users").count("UserInfo{") != 1):
        raise SystemExit("Expected only the disposable Api36 AVD with a single user")


def state():
    section = adb("dumpsys", "package", PACKAGE).split("\nPackages:")[1]
    return re.search(r"User 0:.*\benabled=(\d+)", section)[1]


def call(action, **args):
    guard()
    payload = dict(serial=SERIAL, action=action, **args)
    result = subprocess.check_output(["target/lab.exe", "--call", "performance",
                                      json.dumps(payload)], timeout=90)
    return json.loads(result)


guard()
if state() != "0":
    raise SystemExit("Expected default package state")
settings = dict(samples=5, intervalMs=1500)
before = call("record", **settings)
guard()
try:
    adb("pm", "disable-user", "--user", "0", PACKAGE)
    assert state() == "3"
    after = call("record", **settings)
    assert state() == "3"
finally:
    guard()
    adb("pm", "default-state", "--user", "0", PACKAGE)
    assert state() == "0"
    print("PASS restored original package state", flush=True)

delta = call("compare", before=before["id"], id=after["id"])
assert delta["sameBoot"] and len(delta["delta"]) == 10
for name, row in delta["delta"].items():
    values = [statistics.median(s["metrics"][name] for s in run["samples"])
              for run in (before, after)]
    assert abs(values[1] - values[0] - row["change"]) < 1e-6
print("PASS 10 independently checked median differences", before["id"], after["id"])
