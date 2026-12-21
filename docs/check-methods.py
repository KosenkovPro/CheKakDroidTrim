"""Compare the CLI with raw class_data_item counts on disposable Api36."""
import hashlib
import sys
import json
from pathlib import Path
import struct
import subprocess
import tempfile
import zipfile

SERIAL = "emulator-5584"
FEATURE = "--feature" in sys.argv
SPLIT = "--split" in sys.argv or FEATURE
PACKAGE = "com.google.android.gms" if FEATURE else ("com.android.vending" if SPLIT else "com.android.egg")


def adb(*args):
    return subprocess.check_output(["adb", "-s", SERIAL, *args], timeout=120).decode().strip()


def counts(data):
    def word(offset):
        return struct.unpack_from("<I", data, offset)[0]

    def read():
        nonlocal cursor
        n = 0
        for shift in range(0, 35, 7):
            byte = data[cursor]
            cursor += 1
            n |= (byte & 127) << shift
            if byte < 128:
                return n
        raise ValueError("uleb128")

    methods = bodies = 0
    sample = None
    for i in range(word(96)):
        cursor = word(word(100) + 32 * i + 24)
        if not cursor:
            continue
        fields = read() + read()
        size = read() + read()
        methods += size
        for _ in range(fields * 2):
            read()
        for _ in range(size):
            read()
            read()
            if read():
                bodies += 1
                if sample is None:
                    sample = i
    return (word(96), methods, bodies), sample


def call(tool, **kwargs):
    args = dict(serial=SERIAL, user=0, package=PACKAGE, **kwargs)
    return json.loads(subprocess.check_output(
        ["target/lab.exe", "--call", tool, json.dumps(args)], timeout=240))


def main():
    devices = subprocess.check_output(["adb", "devices"]).decode().strip().splitlines()
    assert devices[1:] == [SERIAL + "\tdevice"]
    assert adb("shell", "getprop", "ro.kernel.qemu") == "1"
    assert adb("shell", "getprop", "ro.boot.qemu.avd_name") == "Api36"
    assert adb("shell", "getprop", "sys.boot_completed") == "1"
    expected, hashes, parts, samples = [], [], [], []
    with tempfile.TemporaryDirectory() as folder:
        path = Path(folder) / "copy.apk"
        for remote in adb("shell", "pm", "path", "--user", "0", PACKAGE).splitlines():
            adb("pull", remote.removeprefix("package:"), str(path))
            hashes.append(hashlib.sha256(path.read_bytes()).hexdigest())
            with zipfile.ZipFile(path) as apk:
                for f in apk.namelist():
                    if f.startswith("classes") and f.endswith(".dex") and "/" not in f:
                        data = apk.read(f)
                        summary, sample = counts(data)
                        parts.append((hashes[-1], f, len(data)))
                        expected.append(summary)
                        if summary[2]:
                            def u(offset):
                                return struct.unpack_from("<I", data, offset)[0]

                            entry = u(100) + 32 * sample
                            start = u(u(60) + u(u(68) + u(entry) * 4) * 4)
                            while data[start] & 128:
                                start += 1
                            name = data[start + 1:data.index(0, start + 1)]
                            if name.isascii():
                                samples.append((hashes[-1], f, name.decode()))
    print("Read", len(hashes), "APKs", len(parts), "DEX", len(set(h for h, _, _ in parts)), "code APKs", flush=True)
    first = call("dex_classes")
    totals = tuple(map(sum, zip(*expected)))
    assert totals == (first["classes"], first["methods"], first["bodies"])
    assert sorted(hashes) == sorted(x["sha256"] for x in first["files"])
    reported = [(first["files"][x["part"]]["sha256"], x["name"], x["bytes"]) for x in first["parts"]]
    assert sorted(reported) == sorted(parts)
    if SPLIT:
        assert len(hashes) > 1 and len(parts) > 1
        assert any(f == "classes2.dex" for _, f, _ in parts)
        candidates = [s for s in samples if s[0] != hashes[0]]
        if FEATURE:
            assert candidates, "No split DEX found"
        h, f, owner = (candidates or samples)[-1]
        dex = next(i for i, x in enumerate(reported) if x[:2] == (h, f))
        methods = call("dex_methods", run=first["run"], owner=owner, dex=dex)
        assert methods["matches"] and all(r["dex"] == dex and r["descriptor"].startswith(owner + "->") for r in methods["rows"])
        row = next(r for r in methods["rows"] if r["body"])
        args = dict(run=first["run"], dex=dex, descriptor=row["descriptor"])
        exact = call("dex_methods", run=first["run"], descriptor=row["descriptor"])
        assert row in exact["rows"]
        view = call("dex_compare", variant="simple", **args)
        assert view["variant"] == "simple" and row["descriptor"].split("->")[1] in view["smali"]
        print("PASS split", totals, "DEX", dex, "part", first["parts"][dex]["part"], row["descriptor"], view["quality"])
        return
    second = call("dex_classes", run=first["run"], offset=first["next"])
    assert second["offset"] == 80
    assert len({(r["owner"], r["dex"]) for r in first["rows"] + second["rows"]}) == 160
    methods = call("dex_methods", run=first["run"], query="RemoteActionCompatParcelizer;->read(")
    assert methods["matches"] >= 2
    row = methods["rows"][0]
    selection = dict(run=first["run"], dex=row["dex"], descriptor=row["descriptor"])
    view = call("dex_compare", **selection)
    assert " read(" in view["java"] and " read(" in view["smali"]
    refs = call("dex_references", **selection)
    assert any(r["caller"] == row["descriptor"] for r in refs["rows"])
    print("PASS", totals, "references", refs["matches"])


if __name__ == "__main__":
    main()
