"""Compare the CLI with raw class_data_item counts on disposable Api36."""
import json
from pathlib import Path
import struct
import subprocess
import tempfile
import zipfile

SERIAL = "emulator-5584"
PACKAGE = "com.android.egg"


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
            bodies += read() != 0
    return word(96), methods, bodies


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
    expected = []
    with tempfile.TemporaryDirectory() as folder:
        path = Path(folder) / "copy.apk"
        for remote in adb("shell", "pm", "path", "--user", "0", PACKAGE).splitlines():
            adb("pull", remote.removeprefix("package:"), str(path))
            with zipfile.ZipFile(path) as apk:
                for f in apk.namelist():
                    if f.startswith("classes") and f.endswith(".dex") and "/" not in f:
                        expected.append(counts(apk.read(f)))
    first = call("dex_classes")
    totals = tuple(map(sum, zip(*expected)))
    assert totals == (first["classes"], first["methods"], first["bodies"])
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
