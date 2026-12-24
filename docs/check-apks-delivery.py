"""Compare read-only Api36 delivery previews with bundletool on generated APKS only."""
from hashlib import sha256
import json
import os
from pathlib import Path
import runpy
import shutil
import subprocess
import tempfile
from zipfile import ZipFile

ROOT = Path(__file__).resolve().parents[1]
SERIAL = "emulator-5584"
FIXTURES = ("features", "hardware", "texture")


def run(*args, cwd=ROOT, timeout=90):
    return subprocess.check_output(args, cwd=cwd, timeout=timeout, text=True, encoding="utf-8")


def guard(adb):
    rows = [line.split() for line in run(adb, "devices").splitlines()[1:] if line.strip()]
    if rows != [[SERIAL, "device"]]:
        raise RuntimeError("Only emulator-5584 may be present")
    for key, value in (("ro.kernel.qemu", "1"), ("ro.boot.qemu.avd_name", "Api36"),
                       ("ro.build.version.sdk", "36"), ("sys.boot_completed", "1")):
        if run(adb, "-s", SERIAL, "shell", "getprop", key).strip() != value:
            raise RuntimeError("Expected disposable Api36")


def compare(paths, archive, folder):
    with ZipFile(archive) as source:
        expected = {Path(p).name: sha256(source.read(p)).digest() for p in paths}
    actual = {f.name: sha256(f.read_bytes()).digest() for f in folder.glob("*.apk")}
    if not expected or len(expected) != len(paths) or expected != actual:
        raise RuntimeError(f"{archive.name}: check selected names and bytes: {sorted(expected)} / {sorted(actual)}")
    print(archive.name, len(actual), "identical APKs", *sorted(actual))


def main():
    if os.environ.get("TRIM_SAFE_AVD") != SERIAL:
        raise RuntimeError("Set TRIM_SAFE_AVD=emulator-5584 for the disposable lab")
    adb = shutil.which("adb")
    if not adb:
        raise RuntimeError("Missing adb")
    guard(adb)
    corpus = runpy.run_path(str(ROOT / "docs/build-bundle-corpus.py"))
    jar = ROOT / "target" / corpus["JAR"]
    if sha256(jar.read_bytes()).hexdigest() != corpus["SHA"]:
        raise RuntimeError("Unexpected bundletool digest")
    case = "containers::selection::tests::preview_on_api36"
    log = run("cargo", "test", "--release", "--locked", "--bin", "CheKakDroidTrim",
              case, "--", "--ignored", "--exact", "--nocapture", timeout=900)
    if "test result: ok. 1 passed" not in log:
        raise RuntimeError("Missing preview results")
    guard(adb)
    with tempfile.TemporaryDirectory() as work:
        root = Path(work)
        run("java", "-jar", jar, "get-device-spec", "--device-id=" + SERIAL,
            "--adb=" + adb, "--output=device.json", cwd=root)
        spec = json.loads((root / "device.json").read_text(encoding="utf-8"))
        for name in FIXTURES:
            line, = [s for s in log.splitlines() if s.startswith(name + ": ")]
            report = json.loads(line.split(": ", 1)[1])
            if (report["serial"] != SERIAL or report["sdk"] != spec["sdkVersion"]
                    or report["deviceAbis"] != spec["supportedAbis"]):
                raise RuntimeError("Device spec changed")
            selection = report
            if report["densityDpi"] != spec["screenDensity"]:
                selection = report["physicalDisplay"]
                if selection["densityDpi"] != spec["screenDensity"]:
                    raise RuntimeError("Display density changed")
                print("Using physical display density", selection["densityDpi"])
            archive = corpus["OUT"] / (name + ".apks")
            run("java", "-jar", jar, "extract-apks", "--apks=" + str(archive),
                "--device-spec=device.json", "--output-dir=" + name, cwd=root)
            compare(selection["paths"], archive, root / name)


if __name__ == "__main__":
    main()
