"""Verify a return from Uninstalled in a disposable secondary profile."""
import json
import subprocess

SERIAL = "emulator-5584"
PACKAGE = "com.android.egg"


def shell(*args):
    return subprocess.check_output(["adb", "-s", SERIAL, "shell", *args],
                                   encoding="utf-8", timeout=30).strip()


def guard():
    if (subprocess.check_output(["adb", "devices"], encoding="utf-8").strip().splitlines()[1:] !=
            [SERIAL + "\tdevice"] or shell("getprop", "ro.kernel.qemu") != "1" or
            shell("getprop", "ro.boot.qemu.avd_name") != "Api36" or
            shell("getprop", "ro.build.version.sdk") != "36" or
            shell("getprop", "sys.boot_completed") != "1" or
            "UserInfo{10:TrimWatch:" not in shell("pm", "list", "users")):
        raise SystemExit("Expected the disposable Api36 AVD and its TrimWatch profile")


def history(**args):
    guard()
    return json.loads(subprocess.check_output([
        "target/lab.exe", "--call", "reactivation_history",
        json.dumps(dict(serial=SERIAL, **args))], timeout=120))


def enabled(profile):
    return shell("pm", "list", "packages", "-s", "-e", "--user", profile, PACKAGE) == "package:" + PACKAGE


guard()
if not enabled("10") or not enabled("0"):
    raise SystemExit("Expected enabled lab package in both profiles")
before = history()
guard()
try:
    if shell("pm", "uninstall", "-k", "--user", "10", PACKAGE) != "Success":
        raise RuntimeError("Lab removal failed")
    assert not enabled("10") and enabled("0")
    assert shell("pm", "list", "packages", "-s", "-u", "--user", "10", PACKAGE) == "package:" + PACKAGE
    off = history()
    assert 10 in off["watch"]["compared"] and off["unread"] == before["unread"]
finally:
    guard()
    if not enabled("10"):
        shell("cmd", "package", "install-existing", "--user", "10", PACKAGE)
    if not enabled("10") or not enabled("0"):
        raise SystemExit("Could not verify restoration")
after = history()
assert after["unread"] == before["unread"] + 1
event = after["events"][0]
assert event["profile"] == 10 and event["from"] == event["to"]
assert event["changes"] == [dict(package=PACKAGE, before="Uninstalled")]
marked = history(acknowledge=event["id"])
assert marked["events"][0]["acknowledged"] and marked["unread"] == before["unread"]
print("PASS secondary profile uninstall/restore, durable replay and acknowledgement")
