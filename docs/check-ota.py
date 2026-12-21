"""Exercise a real state transition on disposable Api36, then replay an artificial build change."""
from pathlib import Path
import json
import subprocess
import tempfile

SERIAL = "emulator-5584"
PKG = "com.android.egg"


def run(*args):
    return subprocess.check_output(args, timeout=180).decode().strip()


def shell(*args):
    return run("adb", "-s", SERIAL, "shell", *args)


def guard():
    if (run("adb", "devices").splitlines()[1:] != [SERIAL + "\tdevice"] or
            run("adb", "-s", SERIAL, "emu", "avd", "name").splitlines()[0] != "Api36" or
            shell("getprop", "ro.kernel.qemu") != "1" or
            shell("getprop", "ro.build.version.sdk") != "36" or
            shell("getprop", "sys.boot_completed") != "1"):
        raise SystemExit("Expected only the disposable Api36 AVD")


def call(tool, **args):
    guard()
    return json.loads(run("target/lab.exe", "--call", tool, json.dumps(dict(serial=SERIAL, **args))))


def save():
    return Path(call("snapshot", action="save"))


def state(flag):
    return "package:" + PKG in shell("pm", "list", "packages", flag, "--user", "0", PKG).splitlines()


guard()
if not state("-e"):
    raise SystemExit("Test package must start enabled")
try:
    shell("pm", "disable-user", "--user", "0", PKG)
    assert state("-d")
    before = save()
finally:
    guard()
    shell("pm", "enable", "--user", "0", PKG)
    if not state("-e"):
        raise SystemExit("Failed to re-enable package")
after = save()
for extra in ({}, {"other": after.name}):
    report = call("ota_report", id=before.name, user=0, **extra)
    assert report["firmwareChanged"] is False
    assert report["reactivated"] == [{"package": PKG, "before": "Disabled", "after": "Enabled"}]
    assert report["target"]["firmware"]["properties"]["ro.vendor.build.fingerprint"] == shell("getprop", "ro.vendor.build.fingerprint")
    assert report["compatibility"]["matched"] > 0
    print("live" if not extra else "saved", report["reactivated"], "PASS", flush=True)

# Work only on a temporary copy in the lab app's snapshot directory.
fixture = json.loads(before.read_text(encoding="utf8"))
fixture["props"]["ro.build.fingerprint"] = "lab/synthetic"
fixture["meta"]["firmware"] = {"basis": "marker", "candidates": ["LineageOS"],
                                "properties": {"ro.lineage.version": "lab"}, "unreadable": []}
with tempfile.NamedTemporaryFile(dir=before.parent, prefix="000-lab-", suffix=".json", delete=False) as f:
    synthetic = Path(f.name)
try:
    synthetic.write_text(json.dumps(fixture), encoding="utf8")
    report = call("ota_report", user=0, id=after.name, other=synthetic.name)
    assert report["firmwareChanged"] is True
    assert report["target"]["firmware"]["candidates"] == ["LineageOS"]
    assert report["compatibility"]["matched"] == 0
    assert report["compatibility"]["untestedChanges"] == [PKG]
    assert "order" in report["notices"]
    del fixture["props"]["ro.build.fingerprint"], fixture["meta"]["firmware"]
    synthetic.write_text(json.dumps(fixture), encoding="utf8")
    report = call("ota_report", user=0, id=synthetic.name, other=after.name)
    assert report["firmwareChanged"] is None
    assert {"fingerprint", "partial"}.issubset(report["notices"])
    print("simulated firmware and legacy snapshot PASS")
finally:
    synthetic.unlink()
