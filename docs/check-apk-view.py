"""Check APK reports against SDK tools on the disposable Api36 emulator."""
from collections import Counter
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import tempfile

SERIAL = "emulator-5584"
APP = os.getenv("TRIM_COVERAGE_EXE", "target/lab.exe")
SDK = Path(os.getenv("ANDROID_HOME") or os.getenv("ANDROID_SDK_ROOT")
           or Path(os.environ["LOCALAPPDATA"]) / "Android/Sdk")
TOOLS = SDK / "build-tools/36.0.0"


def run(*args):
    return subprocess.check_output(args, timeout=300, stderr=subprocess.PIPE).decode("utf-8", "replace")


def shell(*args):
    return run("adb", "-s", SERIAL, "shell", *args).strip()


def guard():
    assert run("adb", "devices").strip().splitlines()[1:] == [SERIAL + "\tdevice"]
    assert shell("getprop", "ro.kernel.qemu") == "1"
    assert shell("getprop", "ro.boot.qemu.avd_name") == "Api36"
    assert shell("getprop", "sys.boot_completed") == "1"


def check(package):
    guard()
    args = json.dumps(dict(serial=SERIAL, user=0, package=package))
    certs = json.loads(run(APP, "--call", "apk_certificates", args))
    table = json.loads(run(APP, "--call", "apk_resources", args))
    assert certs["complete"] and certs["allVerified"] and certs["sameSigners"]
    assert table["complete"] and table["run"] == certs["run"]
    remotes = shell("pm", "path", "--user", "0", package).splitlines()
    assert len(remotes) == len(certs["parts"]) == len(table["parts"])
    counts = Counter()
    with tempfile.TemporaryDirectory() as temp:
        path = Path(temp) / "copy.apk"
        for i, remote in enumerate(remotes):
            run("adb", "-s", SERIAL, "pull", remote.removeprefix("package:"), path)
            part = certs["parts"][i]
            resources = table["parts"][i]
            assert resources["file"] == part["file"]
            assert hashlib.sha256(path.read_bytes()).hexdigest() == part["file"]["sha256"]
            result = run("java", "-jar", TOOLS / "lib/apksigner.jar", "verify", "--verbose", "--print-certs", path)
            for scheme, ok in part["schemes"].items():
                line = next(s for s in result.splitlines() if s.startswith("Verified using " + scheme + " scheme "))
                assert line.endswith(str(ok).lower())
            for key, field in [("certificate", "sha256"), ("public key", "publicKeySha256")]:
                fingerprints = re.findall(r"^Signer #\d+ " + key + r" SHA-256 digest: ([0-9a-f]{64})", result, re.M)
                assert sorted(fingerprints) == sorted(s[field] for s in part["signers"])
            if part["sourceStampVerified"]:
                assert "Source Stamp Signer certificate SHA-256 digest: " + part["sourceStamp"]["sha256"] in result
            if resources["hasTable"]:
                dump = run(TOOLS / "aapt.exe", "dump", "--values", "resources", path)
                entries = re.findall(r"^\s*resource (0x[\da-f]+) [^:\n]+:([^/\n]+)/([^:\n]+):", dump, re.M)
                assert len(entries) == resources["entries"], (i, len(entries), resources["entries"])
                counts.update(t for _, t, _ in entries)
                keys = set(entries)
                for row in table["rows"]:
                    if row["part"] == i:
                        assert (row["id"], row["type"], row["name"]) in keys
    assert counts == table["kinds"]
    assert sum(counts.values()) == table["matches"]
    print("PASS", package, len(remotes), "APK", table["matches"], "entries", len(counts), "types", flush=True)


if __name__ == "__main__":
    for pkg in ["com.android.egg", "com.android.vending"]:
        check(pkg)
