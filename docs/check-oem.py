"""Read-only CLI comparison against one disposable emulator."""
import json
import os
import subprocess
import sys


def run(*args):
    return subprocess.check_output(args, timeout=180).decode().strip()


def call(name, **args):
    return json.loads(run(os.getenv("TRIM_COVERAGE_EXE", "target/lab.exe"), "--call", name, json.dumps(args)))


serial = "emulator-" + sys.argv[1]
avd, api = {"emulator-5584": ("Api36", "36"), "emulator-5586": ("Medium_Phone", "26"),
            "emulator-5590": ("Pixel_7", "37")}[serial]


def prop(key):
    return run("adb", "-s", serial, "shell", "getprop", key)


if (run("adb", "devices").splitlines()[1:] != [serial + "\tdevice"] or
        run("adb", "-s", serial, "emu", "avd", "name").splitlines()[0] != avd or
        prop("ro.kernel.qemu") != "1" or prop("sys.boot_completed") != "1" or
        prop("ro.build.version.sdk") != api):
    raise SystemExit("Expected only the disposable AVD")

catalog = call("oem_catalog")
assert len({r["family"] for r in catalog["families"]}) == catalog["count"] == 36
keys = catalog["identityKeys"]
assert len(set(keys)) == 8
values = {k: prop(k).split("/")[0].strip() for k in keys}
profile = call("oem_profile", serial=serial, user=0)
audit = call("oem_audit", serial=serial)
for field in ("signals", "basis", "conflict", "family", "families", "missing", "unreadable"):
    assert audit[field] == profile[field], field
assert {s["key"]: s["value"] for s in audit["signals"]} == {
    k: v for k, v in values.items() if v and v != "?"}
assert set(audit["missing"]) == {k for k, v in values.items() if v in ("", "?")}
print(api, avd, audit["family"], audit["basis"], len(audit["signals"]), "PASS")
