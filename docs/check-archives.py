"""Read-only CLI check against at least two lab copies of EasterEgg on disposable Api36."""
import json
import subprocess


def run(*args):
    return subprocess.check_output(args, timeout=180).decode().strip()


serial = "emulator-5584"
package = "com.android.egg"


def call(name, **args):
    if (run("adb", "devices").splitlines()[1:] != [serial + "\tdevice"] or
            run("adb", "-s", serial, "emu", "avd", "name").splitlines()[0] != "Api36" or
            run("adb", "-s", serial, "shell", "getprop", "ro.kernel.qemu") != "1" or
            run("adb", "-s", serial, "shell", "getprop", "sys.boot_completed") != "1"):
        raise SystemExit("Expected only the disposable Api36 AVD")
    target = dict(serial=serial, user=0, package=package, **args)
    return json.loads(run("target/lab.exe", "--call", name, json.dumps(target)))


versions = call("archive_versions")["versions"]
assert len(versions) >= 2
ids = [int(x["archiveId"]) for x in versions]
assert ids == sorted(set(ids), reverse=True)
current = call("verify_apk")
assert current["archiveId"] == versions[0]["archiveId"]
earlier = next(x for x in versions[1:] if x["sameBuild"] and x["status"] == "unchecked")
selected = call("verify_apk", archiveId=earlier["archiveId"])
assert selected["archiveId"] == earlier["archiveId"]
assert selected["verifiedFiles"] == earlier["files"]
assert selected["approvalDigest"] != current["approvalDigest"]
assert selected["signers"] and selected["versionCode"] == earlier["versionCode"]
print("PASS", len(ids), current["archiveId"], selected["archiveId"], "legacy", earlier["legacy"])
