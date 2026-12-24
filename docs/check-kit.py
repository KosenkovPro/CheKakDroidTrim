"""Standalone recovery on disposable Api36 only. Removes EasterEgg for user 0 and restores it."""
from pathlib import Path
import hashlib
import json
import os
import shutil
import tempfile
import subprocess
import argparse

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("--enable-only", action="store_true",
                    help="Test disable and enable only, allowing a secondary profile on Api36")
enable_only = parser.parse_args().enable_only


def run(*args):
    return subprocess.check_output(args, timeout=180).decode().strip()


serial = "emulator-5584"
package = "com.android.egg"


def guard():
    if (run("adb", "devices").splitlines()[1:] != [serial + "\tdevice"] or
            run("adb", "-s", serial, "emu", "avd", "name").splitlines()[0] != "Api36" or
            run("adb", "-s", serial, "shell", "getprop", "ro.kernel.qemu") != "1" or
            run("adb", "-s", serial, "shell", "getprop", "ro.build.version.sdk") != "36" or
            run("adb", "-s", serial, "shell", "am", "get-current-user") != "0" or
            run("adb", "-s", serial, "shell", "getprop", "sys.boot_completed") != "1"):
        raise SystemExit("Expected only the disposable Api36 AVD")


def call(name, **args):
    guard()
    target = dict(serial=serial, **args)
    exe = os.environ.get("TRIM_COVERAGE_EXE", "target/lab.exe")
    return json.loads(run(exe, "--call", name, json.dumps(target)))


def shell(*args):
    guard()
    return run("adb", "-s", serial, "shell", *args)


def enabled():
    return shell("pm", "list", "packages", "-e", "--user", "0", package) == "package:" + package



if not enabled() or (not enable_only and shell("pm","list","users").count("UserInfo{")!=1):
    raise SystemExit("Expected EasterEgg enabled and a single profile for uninstall tests")
snapshot = Path(call("snapshot", action="save")).name
args = dict(user=0, snapshot=snapshot, packages=[package])
kit = call("recovery_kit", **args)
assert kit["manifest"]["packages"] == [package]
assert kit["manifest"]["sdk"] == 36
assert kit["manifest"]["serial"] == serial and kit["manifest"]["profile"] == 0
assert kit["manifest"]["fingerprint"] == shell("getprop","ro.build.fingerprint")
folder = Path(kit["folder"])
assert set(kit["sha256"]) == {"manifest.json", "restore.ps1", "restore.sh", "README.md"}
for name, sha in kit["sha256"].items():
    assert hashlib.sha256((folder/name).read_bytes()).hexdigest() == sha
assert json.loads((folder/"manifest.json").read_bytes()) == kit["manifest"]
print("Verified CLI kit", snapshot, flush=True)
assert kit["kitId"] == folder.name
def verify(names):
    guard()
    request = dict(args, serial=serial, verifyKit=kit["kitId"], packages=names)
    exe = os.environ.get("TRIM_COVERAGE_EXE", "target/lab.exe")
    return json.loads(run(exe, "--call", "recovery_kit", json.dumps(request),
                          "--access", "inspect", "--allow-tools", "recovery_kit"))


checked = verify([package])
assert checked["verification"] == dict(matchesCurrent=True, mismatches=[])
assert checked["expectedSha256"] == kit["sha256"]
assert checked["manifest"] == kit["manifest"]
assert "folder" not in checked
print("PASS CLI inspect verified five kit files", flush=True)
if enable_only:
    subprocess.run(["node", Path(__file__).with_name("profile-kit-lab.cjs"), "--compare-owner"],
                   input=json.dumps(kit).encode(), timeout=120, check=True)
if os.name == "nt":
    sh = Path(shutil.which("git")).resolve().parents[1]/"bin"/"sh.exe"
else:
    sh = Path("/bin/sh")
assert sh.exists()
confirm = "RESTORE " + serial + " #0\n"


def exercise(cmd, apply, script):
    def invoke(write=False, answer="", error=None):
        guard()
        proc = subprocess.run(cmd + ([apply] if write else []), input=answer.encode(),
                              cwd=stage, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, timeout=100)
        out = proc.stdout.decode(errors="replace")
        if error:
            assert proc.returncode != 0 and error in out, out
        else:
            assert proc.returncode == 0, out
        return out

    source = (folder/script).read_text(encoding="utf-8")
    (stage/script).write_text(source.replace(kit["manifest"]["fingerprint"], "wrong-build"),
                              encoding="utf-8", newline="\n")
    invoke(True, confirm, "Build mismatch")
    shutil.copyfile(folder/script,stage/script)
    shell("pm","disable-user","--user","0",package)
    assert "Disabled -> Enabled" in invoke()
    invoke(True, "NO\n", "Cancelled")
    assert not enabled()
    assert "Batch verified" in invoke(True,confirm) and enabled()
    assert "Enabled -> Enabled" in invoke()
    if enable_only:
        print("PASS", script, "mismatch preview cancel enable idempotence", flush=True)
        return
    assert shell("pm","uninstall","-k","--user","0",package) == "Success"
    assert "Uninstalled -> Enabled" in invoke()
    assert "Verified Enabled" in invoke(True,confirm) and enabled()
    print("PASS", script, "mismatch preview cancel enable idempotence install-existing", flush=True)


with tempfile.TemporaryDirectory(prefix="recovery kit ") as temp:
    stage = Path(temp)
    try:
        exercise(["pwsh","-NoProfile","-File","./restore.ps1"],"-Apply","restore.ps1")
        exercise([str(sh),"restore.sh"],"--apply","restore.sh")
    finally:
        if not enabled():
            if not enable_only:
                shell("pm","install-existing","--user","0",package)
            shell("pm","enable","--user","0",package)
        if not enabled():
            raise SystemExit("Emergency cleanup failed")
