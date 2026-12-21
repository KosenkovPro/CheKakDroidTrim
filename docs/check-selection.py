"""Exercise CLI previews against disposable Api36 with the policy set to read-only."""
from pathlib import Path
import json
import subprocess


def run(*args):
    return subprocess.check_output(args, timeout=180).decode().strip()


serial = "emulator-5584"
package = "com.android.egg"


def guard():
    if (run("adb", "devices").splitlines()[1:] != [serial + "\tdevice"] or
            run("adb", "-s", serial, "emu", "avd", "name").splitlines()[0] != "Api36" or
            run("adb", "-s", serial, "shell", "getprop", "ro.kernel.qemu") != "1" or
            run("adb", "-s", serial, "shell", "getprop", "sys.boot_completed") != "1"):
        raise SystemExit("Expected only the disposable Api36 AVD")


def call(name, **args):
    guard()
    target = dict(serial=serial, **args)
    return json.loads(run("target/lab.exe", "--call", name, json.dumps(target)))


def shell(*args):
    guard()
    return run("adb", "-s", serial, "shell", *args)


def enabled():
    return shell("pm", "list", "packages", "-e", "--user", "0", package) == "package:" + package


if not enabled():
    raise SystemExit("Expected enabled EasterEgg")
snapshot = Path(call("snapshot", action="save")).name
args = dict(action="preview", user=0, snapshot=snapshot, packages=[package])
initial = call("restore_selected", **args)
assert initial["unchanged"] == [package] and not initial["goals"]
try:
    shell("pm", "disable-user", "--user", "0", package)
    result = call("restore_selected", **args)
    assert result["blocked"] and not result["applicable"]
    assert result["goals"] == [dict(user=0, package=package, to="Enabled",
                                    clear=False, stop=False, **{"from": "Disabled"})]
    assert not enabled()
    assert result["digest"] != initial["digest"]
finally:
    shell("pm", "enable", "--user", "0", package)
    if not enabled():
        raise SystemExit("Failed to re-enable package")
print("PASS CLI unchanged, read-only block, digest change, cleanup")
