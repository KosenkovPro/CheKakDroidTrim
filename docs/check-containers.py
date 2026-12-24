"""Windows lab. Select a known archive only in the spawned lab process."""
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
from threading import Timer
import zipfile


def pick(pid, path):
    import ctypes as c
    from ctypes import wintypes as w
    import time

    api = c.WinDLL("user32")
    api.GetDlgItem.restype = w.HWND
    api.FindWindowExW.restype = w.HWND
    api.FindWindowExW.argtypes = [w.HWND, w.HWND, w.LPCWSTR, w.LPCWSTR]
    for _ in range(100):
        time.sleep(0.2)
        window = None
        while window := api.FindWindowExW(None, window, "#32770", None):
            handle = w.HWND(window)
            owner = w.DWORD()
            api.GetWindowThreadProcessId(handle, c.byref(owner))
            if owner.value != pid:
                continue
            field = api.GetDlgItem(handle, 1148) or api.GetDlgItem(handle, 1152)
            button = api.GetDlgItem(handle, 1)
            if field and button and api.IsWindowVisible(handle):
                combo = api.FindWindowExW(field, None, "ComboBox", None)
                edit = api.FindWindowExW(combo or field, None, "Edit", None)
                if not edit:
                    continue
                time.sleep(0.35)
                if not api.SendMessageW(w.HWND(edit), 0xC, 0, c.c_wchar_p(str(path))):
                    raise RuntimeError("Could not fill file name")
                if not api.PostMessageW(handle, 0x111, 1, w.HWND(button)):
                    raise RuntimeError("Could not submit file name")
                return
    raise RuntimeError("Lab file picker missing")


def run(path, mcp, arguments=None, *, reject=False):
    arguments = arguments or {}
    app = os.environ.get("TRIM_COVERAGE_EXE", "target/lab.exe")
    args = ["--mcp"] if mcp else ["--call", "inspect_archive", json.dumps(arguments)]
    proc = subprocess.Popen([app, *args], stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                            text=True, encoding="utf-8")
    timeout = Timer(240 if "--external" in sys.argv else 90, proc.kill)
    timeout.start()

    def send(i, method, params):
        req = dict(jsonrpc="2.0", method=method, params=params)
        if i:
            req["id"] = i
        proc.stdin.write(json.dumps(req) + "\n")
        proc.stdin.flush()

    def read(i):
        reply = json.loads(proc.stdout.readline())
        assert reply["id"] == i
        return reply

    try:
        if mcp:
            send(1, "initialize", dict(protocolVersion="2025-11-25", capabilities={},
                                      clientInfo=dict(name="offline-lab", version="1")))
            read(1)
            send(None, "notifications/initialized", {})
            send(2, "tools/list", {})
            tools = read(2)["result"]["tools"]
            assert tools == json.loads(Path("mcp-tools.json").read_text(encoding="utf-8"))
            send(3, "tools/call", dict(name="inspect_archive", arguments=dict(path="reject")))
            assert read(3)["error"]["code"] == -32602
            send(4, "tools/call", dict(name="inspect_archive", arguments=arguments))
        pick(proc.pid, path)
        if mcp:
            result = read(4)["result"]
            assert result["isError"] == reject, result
            return json.loads(result["content"][0]["text"])
        result = json.loads(proc.stdout.readline())
        assert proc.wait(timeout=10) == int(reject)
        return result
    finally:
        timeout.cancel()
        proc.stdin.close()
        try:
            proc.wait(timeout=5)
        except subprocess.TimeoutExpired:
            proc.kill()
            proc.wait()


if "--device-preview" in sys.argv:
    import hashlib
    import shutil
    from zipfile import ZipFile
    def guard():
        subprocess.run(["node", "-e", "require('./docs/tasks-lab.cjs').guard()"], check=True)
    guard()
    serial = "emulator-5584"
    jar = Path("target/bundletool-all-1.18.3.jar")
    assert hashlib.sha256(jar.read_bytes()).hexdigest() == "a099cfa1543f55593bc2ed16a70a7c67fe54b1747bb7301f37fdfd6d91028e29"
    fixture = "texture.apks" if "--texture" in sys.argv else "hardware.apks" if "--hardware" in sys.argv else "features.apks"
    bundle = Path("target/apk-corpus", fixture).resolve()
    with tempfile.TemporaryDirectory() as work:
        if "--split-rules" in sys.argv:
            indexes = [Path(work)/name for name in ("full.pb", "filtered.pb")]
            subprocess.run(["java", "-cp", jar, "docs/SplitRulesScenario.java", *indexes],
                           check=True, timeout=60)
            for i, index in enumerate(indexes):
                sample = Path(work)/f"delivery-{i}.apks"
                with ZipFile(sample, "x") as archive:
                    archive.write(index, "toc.pb")
                    for part in ["typed-base.apk", "typed-abi.apk", "typed-density.apk"]:
                        archive.write(bundle.with_name(part), part)
                guard()
                report = run(sample, False, dict(serial=serial))
                guard()
                assert report == run(sample, True, dict(serial=serial))
                result = report["selection"]
                assert len(report["verification"]["splitRules"]) == 3
                assert "fr" not in result["languages"]
                if i:
                    assert result["status"] == "unknown" and result["reason"] == "incomplete-split-set", result
                    assert "paths" not in result
                else:
                    assert result["status"] == "preview" and len(result["paths"]) == 3, result
                print("PASS typed delivery CLI/MCP", result["status"], result.get("reason", ""), flush=True)
            sys.exit(0)
        if "--scenario" in sys.argv:
            assert fixture == "features.apks"
            toc = Path(work)/"toc.pb"
            sample = Path(work)/"simulated.apks"
            subprocess.run(["java", "-cp", jar, "docs/DeliveryScenario.java", bundle, toc],
                           check=True, timeout=60)
            with ZipFile(bundle) as original, ZipFile(sample, "x") as target:
                for name in original.namelist():
                    target.writestr(name, toc.read_bytes() if name == "toc.pb" else original.read(name))
            for args, expected in [
                ({}, None),
                (dict(country="de", deviceGroups=["phone","watch"]), ["base","photos"]),
                (dict(country="AT", deviceGroups=[]), ["base"]),
                (dict(country="FR", deviceGroups=["tablet"]), ["base"]),
                (dict(country="DE"), None),
            ]:
                guard()
                report = run(sample, False, dict(serial=serial, **args))
                guard()
                assert report == run(sample, True, dict(serial=serial, **args))
                result = report["selection"]
                if args:
                    assert result["scenario"]["country"] == args["country"].upper()
                    assert result["scenario"]["deviceGroups"] == args.get("deviceGroups")
                else:
                    assert "scenario" not in result
                if expected is None:
                    assert result["status"] == "unknown" and result["reason"] == "country-or-device-group", result
                else:
                    assert result["status"] == "preview" and result["modules"] == expected, result
                    assert any("photos" in path for path in result["paths"]) == ("photos" in expected)
                print("PASS simulated delivery CLI/MCP", args, expected, flush=True)
            sys.exit(0)
        spec = Path(work)/"device.json"
        out = Path(work)/"selected"
        subprocess.run(["java", "-jar", jar, "get-device-spec", "--device-id="+serial,
                        "--adb="+shutil.which("adb"), "--output="+str(spec)], check=True, timeout=60)
        subprocess.run(["java","-jar",jar,"extract-apks","--apks="+str(bundle),
                        "--device-spec="+str(spec),"--output-dir="+str(out)], check=True,timeout=60)
        guard()
        report = run(bundle, False, dict(serial=serial))
        guard()
        assert report == run(bundle, True, dict(serial=serial))
        preview = report["selection"]
        print(preview, flush=True)
        assert preview["status"] == "preview" and preview["modules"] == ["base","photos"]
        if fixture == "texture.apks":
            assert len(report["files"]) == 24
            assert preview["textureFormats"][0] == "astc" and "etc2" in preview["textureFormats"]
            assert "splits/base-astc_3.apk" in preview["paths"]
        if fixture == "hardware.apks":
            actual = json.loads(spec.read_text(encoding="utf-8"))
            if "--override" in sys.argv:
                # The disposable Api36 has a 320 dpi override on a 420 dpi display.
                config = subprocess.check_output(["adb","-s",serial,"shell","am","get-config"],text=True)
                assert "-xhdpi-" in config and preview["densityDpi"] == 320
                physical = preview["physicalDisplay"]
                assert physical["densityDpi"] == actual["screenDensity"] == 420
                assert physical["status"] == "preview" and physical["paths"] != preview["paths"]
                with ZipFile(bundle) as z:
                    assert {Path(p).name: z.read(p) for p in physical["paths"]} == {p.name:p.read_bytes() for p in out.glob("*.apk")}
                actual["screenDensity"] = 320
                spec.write_text(json.dumps(actual),encoding="utf-8")
                out = Path(work)/"effective"
                subprocess.run(["java","-jar",jar,"extract-apks","--apks="+str(bundle),
                                "--device-spec="+str(spec),"--output-dir="+str(out)], check=True,timeout=60)
            else:
                assert preview["densityDpi"] == actual["screenDensity"]
            assert preview["deviceAbis"] == actual["supportedAbis"]
            assert len(report["files"]) == 45 and len(preview["paths"]) >= 4
        with ZipFile(bundle) as z:
            assert {Path(p).name: z.read(p) for p in preview["paths"]} == {p.name:p.read_bytes() for p in out.glob("*.apk")}
        print("PASS matching bundletool extraction, CLI and MCP")
    sys.exit(0)

if subprocess.check_output(["adb", "devices"]).decode().strip().splitlines()[1:]:
    sys.exit("Offline lab only")
if "--split-rules" in sys.argv:
    corpus = Path("target/apk-corpus")
    with tempfile.TemporaryDirectory() as work:
        for i, (names, error) in enumerate([
            (["typed-density", "typed-base", "typed-abi"], None),
            (["typed-base", "typed-abi"], "Missing required split type: base__density"),
            (["required-base"], "Missing required split: base APK cannot stand alone"),
            (["sample0", "cycle-a", "cycle-b"], "Cyclic split dependency"),
        ]):
            path = Path(work) / f"split-{i}.apks"
            with zipfile.ZipFile(path, "w") as archive:
                for name in names:
                    archive.write(corpus / (name + ".apk"), name + ".apk")
            cli = run(path, False, reject=bool(error))
            assert run(path, True, reject=bool(error)) == cli
            if error:
                assert cli == error, cli
            else:
                rules = cli["verification"]["splitRules"]
                assert [r["split"] for r in rules] == [f["split"] for f in cli["files"]]
                assert rules[0]["requiredTypes"] == ["base__abi", "base__density"]
                assert sorted(t for r in rules for t in r["providedTypes"]) == rules[0]["requiredTypes"]
            print("PASS CLI/MCP", error or "typed split set", flush=True)
    sys.exit(0)
if "--external" in sys.argv:
    import hashlib
    cases = json.loads(Path(__file__).with_name("external-containers.json").read_text())
    for case in cases:
        path = (Path("target") / case["file"]).resolve()
        assert path.stat().st_size == case["bytes"]
        with path.open("rb") as source:
            assert hashlib.file_digest(source, "sha256").hexdigest() == case["sha256"]
        print("Checking", path.name, flush=True)
        report = run(path, False)
        assert report["package"] == case["package"] and report["skipped"] == case["skipped"]
        assert report["verification"]["versionCode"] == case["versionCode"]
        assert report["verification"]["signers"]
        assert len(report["files"]) == case["count"]
        assert len(report["verification"]["splitNames"]) == case["count"] - 1
        with zipfile.ZipFile(path) as zip_file:
            index = zip_file.read("info.json" if path.suffix == ".apkm" else "manifest.json")
            digest = hashlib.sha256(index).hexdigest()
        if path.suffix == ".apkm":
            assert report["apkm"] == dict(version=5, minSdk=case["sdk"], packageMatched=True,
                                          versionCodeMatched=True, containerSignatureVerified=False, indexSha256=digest)
        else:
            assert report["xapk"]["declaredSplits"] == case["count"]
            assert report["xapk"]["version"] == 2
            assert report["xapk"]["minSdk"] == case["sdk"]
            assert report["xapk"]["targetSdk"] == case["targetSdk"]
            assert report["xapk"]["indexSha256"] == digest
        with zipfile.ZipFile(path) as archive:
            for entry in report["files"]:
                with archive.open(entry["name"]) as apk:
                    assert hashlib.file_digest(apk, "sha256").hexdigest() == entry["sha256"]
        assert report == run(path, True)
        print("PASS CLI/MCP", case["package"], case["count"], "APK hashes", flush=True)
    sys.exit(0)
bundle = Path("target/apk-corpus/lab19-default.apks").resolve()
report = run(bundle, False)
assert report == run(bundle, True)
assert len(report["variants"]) == 4 and len(report["files"]) == 10 and report["skipped"] == 0
assert [v["count"] for v in report["variants"]] == [1,3,3,3]
for variant in report["variants"]:
    module, = variant["modules"]
    assert module["name"] == "base" and module["delivery"] == "install-time"
    assert not module["conditional"] and module["dependencies"] == []
assert all(f["module"] == "base" for f in report["files"])
print("PASS bundletool CLI and MCP", flush=True)
if "--bundle-only" in sys.argv:
    sys.exit(0)
from hashlib import sha256
xapk = bundle.with_name("lab.xapk")
report = run(xapk, False)
assert report == run(xapk, True)
assert report["skipped"] == 1 and report["xapk"]["declaredSplits"] == 3
obb, = report["xapk"]["expansions"]
assert obb["sha256"] == sha256(b"droidtrim expansion fixture").hexdigest()
assert not report["xapk"]["expansionsAuthenticated"]
print("PASS XAPK index and OBB via CLI and MCP", flush=True)
root = Path(os.environ["LOCALAPPDATA"]) / "store.chekak.droidtrim.lab" / "apk"
source, = root.glob("*/*/*/1797801667672")
manifest = json.loads((source / "manifest.json").read_text(encoding="utf-8"))
with tempfile.TemporaryDirectory() as work:
    package = Path(work) / "lab split.apks"
    with zipfile.ZipFile(package, "w", zipfile.ZIP_DEFLATED, compresslevel=1) as archive:
        for i in reversed(range(7)):
            archive.write(source / f"{i}.apk", f"splits/file{i}.apk")
        archive.writestr("note.txt", b"fixture")
    cli = run(package, False)
    assert cli["mode"] == "inspect_archive" and cli["package"] == "com.android.vending", cli
    assert sorted(f["sha256"] for f in cli["files"]) == sorted(f["sha256"] for f in manifest["files"])
    print("PASS CLI", cli["format"], cli["bytes"], flush=True)
    assert run(package, True) == cli
    print("PASS MCP identical report and rejected caller path")
