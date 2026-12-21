"""Independent DEX type_id/class_def comparison on the disposable Api36 AVD."""
import collections
import json
from pathlib import Path
import struct
import subprocess
import tempfile
import zipfile

SERIAL = "emulator-5584"
PACKAGES = ["com.android.egg", "android.auto_generated_characteristics_rro",
            "com.android.vending", "com.android.settings", "com.android.systemui"]


def adb(*args):
    return subprocess.check_output(["adb", "-s", SERIAL, *args], timeout=120).decode().strip()


def symbols(buf):
    def u32(offset):
        return struct.unpack_from("<I", buf, offset)[0]

    def descriptor(i):
        string_id = u32(u32(68) + i * 4)
        start = u32(u32(60) + string_id * 4)
        while buf[start] & 128:
            start += 1
        return buf[start + 1:buf.index(b"\x00", start)].decode("utf-8", "replace")

    types = [descriptor(i) for i in range(u32(64))]
    definitions = {types[u32(u32(100) + 32 * i)] for i in range(u32(96))}
    return definitions, {t.lstrip("[") for t in types}


def main():
    devices = subprocess.check_output(["adb", "devices"]).decode().strip().splitlines()
    assert devices[1:] == [SERIAL + "\tdevice"]
    assert adb("shell", "getprop", "ro.kernel.qemu") == "1"
    assert adb("shell", "getprop", "ro.boot.qemu.avd_name") == "Api36"
    args = {"serial": SERIAL, "user": 0, "packages": PACKAGES}
    report = json.loads(subprocess.check_output(
        ["target/lab.exe", "--call", "profile_dependencies", json.dumps(args)], timeout=240))
    assert not report["issues"], report["issues"]
    owners = collections.defaultdict(set)
    refs = {}
    with tempfile.TemporaryDirectory() as folder:
        path = Path(folder) / "copy.apk"
        for node in report["nodes"]:
            package = node["package"]
            definitions, types = set(), set()
            for remote in adb("shell", "pm", "path", "--user", "0", package).splitlines():
                adb("pull", remote.removeprefix("package:"), str(path))
                with zipfile.ZipFile(path) as apk:
                    for f in apk.namelist():
                        if f.startswith("classes") and f.endswith(".dex") and "/" not in f:
                            local, used = symbols(apk.read(f))
                            definitions.update(local)
                            types.update(used)
            assert len(definitions) == node["classes"], package
            refs[package] = types - definitions
            for name in definitions:
                owners[name].add(package)
    assert set(refs) == set(PACKAGES)
    expected = collections.defaultdict(set)
    for client, names in refs.items():
        for name in names:
            providers = owners.get(name, set())
            for provider in providers:
                expected[client, provider, len(providers) > 1].add(name)
    assert expected
    for link in report["dexLinks"]:
        matches = expected.pop((link["from"], link["to"], link["ambiguous"]))
        assert len(matches) == link["count"]
        assert set(link["examples"]) <= matches
    assert not expected
    print("PASS independent DEX checks", len(refs), "packages", len(report["dexLinks"]), "groups")


if __name__ == "__main__":
    main()
