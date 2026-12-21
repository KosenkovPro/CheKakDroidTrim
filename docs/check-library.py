"""Verify every ZIP entry against a cached quality run of the disposable Api36 AVD."""
import hashlib
import json
import os
from pathlib import Path
import subprocess
import zipfile

SERIAL = "emulator-5584"
PACKAGE = "com.android.egg"
ROOT = Path(os.environ["LOCALAPPDATA"]) / "store.chekak.droidtrim.lab"


def digest(data):
    return hashlib.sha256(data).hexdigest()


def run(*args):
    return subprocess.check_output(args, timeout=300).decode().strip()


def call(action, **args):
    request = dict(serial=SERIAL, user=0, package=PACKAGE, **args)
    return json.loads(run("target/lab.exe", "--call", action, json.dumps(request)))


def main():
    assert run("adb", "devices").splitlines()[1:] == [SERIAL + "\tdevice"]
    for key, expected in [("ro.kernel.qemu", "1"), ("ro.boot.qemu.avd_name", "Api36"), ("sys.boot_completed", "1")]:
        assert run("adb", "-s", SERIAL, "shell", "getprop", key) == expected
    key = digest(json.dumps([SERIAL, 0, PACKAGE], separators=(",", ":")).encode())
    base = ROOT / "sources" / key
    pin = (base / "latest").read_text()
    assert len(pin) == 64 and pin.isalnum()
    folder = base / pin
    paths = json.loads((folder / "index.json").read_bytes())
    summary = json.loads((folder / "summary.json").read_bytes())
    assert summary["mode"] == "quality"
    issues = {r["index"]: r for r in json.loads((folder / "issues.json").read_bytes())}
    report = call("dex_quality_report", run=pin)
    assert report["initialIssues"] == len(issues)
    assert report["total"] == sum(x["bestMarkers"] > 0 for x in issues.values())
    for variant in ["original", "best", "all"]:
        result = call("dex_export", run=pin, variant=variant)
        path = Path(result["path"])
        assert path.parent.resolve() == (ROOT / "exports").resolve()
        assert digest(path.read_bytes()) == result["sha256"]
        with zipfile.ZipFile(path) as archive:
            manifest = json.loads(archive.read("manifest.json"))
            quality = json.loads(archive.read("quality.json"))
            assert quality["quality"] == summary["quality"]
            assert manifest["run"] == pin and manifest["apkFiles"] == summary["files"]
            assert len(archive.namelist()) == len(set(archive.namelist())) == result["entries"] + 2
            expected = set()
            for i, name in enumerate(paths):
                row = issues.get(i, {})
                mode = row.get("best", "auto") if variant == "best" else "auto"
                expected.add((i, "original" if mode == "auto" else mode))
                if variant == "all":
                    expected.update((i, alt["mode"]) for alt in row.get("alternatives", []))
            for item in manifest["sources"]:
                i, actual = item["index"], item["variant"]
                expected.remove((i, actual))
                assert item["entry"] == f"sources/{actual}/{i:06}.java"
                assert paths[i] == item["path"]
                src = folder / ("java" if actual == "original" else actual) / paths[i]
                assert src.resolve().is_relative_to(folder.resolve())
                data = archive.read(item["entry"])
                assert data == src.read_bytes()
                assert digest(data) == item["sha256"] and len(data) == item["bytes"]
            assert not expected
            print("PASS", variant, result["entries"], result["bytes"], flush=True)
    for variant in ["original", "best"]:
        query = "Method not decompiled:"
        hits = call("dex_search", run=pin, query=query, variant=variant)
        expected = set()
        for i, name in enumerate(paths):
            mode = issues.get(i, {}).get("best", "auto") if variant == "best" else "auto"
            data = (folder / ("java" if mode == "auto" else mode) / name).read_bytes()
            offset = data.find(query.encode())
            if offset >= 0:
                expected.add((i, offset, 1 + data[:offset].count(b"\n")))
        actual = {(h["index"], h["offset"], h["line"]) for h in hits["hits"]}
        while hits["next"] is not None:
            hits = call("dex_search", run=pin, query=query, variant=variant, offset=hits["next"])
            actual.update((h["index"], h["offset"], h["line"]) for h in hits["hits"])
        assert expected == actual
        print("PASS search", variant, len(actual), flush=True)


if __name__ == "__main__":
    main()
