"""Build synthetic, signed Android fixtures locally. Never invokes adb."""
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
from zipfile import ZipFile, ZIP_STORED
from concurrent.futures import ThreadPoolExecutor

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "target" / "apk-corpus"
SDK = Path(os.getenv("ANDROID_HOME") or os.getenv("ANDROID_SDK_ROOT")
           or Path(os.environ["LOCALAPPDATA"]) / "Android/Sdk")
TOOLS = SDK / "build-tools" / os.getenv("TRIM_BUILD_TOOLS", "36.0.0")
ANDROID = SDK / "platforms" / "android-36" / "android.jar"
AAPT = TOOLS / ("aapt2.exe" if os.name == "nt" else "aapt2")
PASSWORD = "fixture-only"


def run(*args):
    subprocess.run(args, check=True, stdout=subprocess.DEVNULL, timeout=120)


def build(tmp):
    dex = tmp / "dex"
    dex.mkdir()
    sources = []
    for i in range(50):
        src = tmp / f"Sample{i}.java"
        src.write_text(
            f"package org.trim.lab{i}; public final class Sample{i} {{"
            f" public int value(int x) {{ return x < 0 ? -x : x + {i}; }}"
            f' public String label() {{ return "sample {i}"; }} }}', encoding="utf-8")
        sources.append(src)
    run("javac", "--release", "8", "-d", tmp, *sources)
    run("java", "-cp", TOOLS/"lib/d8.jar", "com.android.tools.r8.D8",
        "--min-api", "26", "--file-per-class", "--output", dex,
        *sorted(tmp.rglob("*.class")))
    for name in ("normal", "other"):
        run("keytool", "-genkeypair", "-alias", "fixture", "-keyalg", "RSA",
            "-keystore", tmp/name, "-storepass", PASSWORD, "-keypass", PASSWORD,
            "-dname", "CN=Disposable Trim Fixture", "-validity", "30")

    def make(spec):
        filename, i, split, version, signer = spec
        folder = tmp / filename
        folder.mkdir()
        package = f"org.trim.lab{i}"
        attr = f' split="{split}"' if split else ""
        attr += {
            "required-base": ' android:isSplitRequired="true"',
            "typed-base": ' android:requiredSplitTypes="base__abi,base__density"',
            "typed-abi": ' android:splitTypes="base__abi"',
            "typed-density": ' android:splitTypes="base__density"',
        }.get(filename, "")
        permission = ["INTERNET", "CAMERA", "ACCESS_FINE_LOCATION", "POST_NOTIFICATIONS", "RECORD_AUDIO"][i % 5]
        kind = ["activity", "service", "receiver", "provider", "activity"][i % 5]
        extra = f' android:authorities="{package}.items"' if kind == "provider" else ""
        declaration = f'<uses-permission android:name="android.permission.{permission}"/>'
        component = f'<{kind} android:name=".Sample{i}" android:exported="false"{extra}/>'
        reference = '<uses-split android:name="feature.missing"/>' if filename=="missing-feature" else ""
        if filename in ("cycle-a", "cycle-b"):
            dependency = "b" if filename == "cycle-a" else "a"
            reference = f'<uses-split android:name="{dependency}"/>'
        manifest = folder / "AndroidManifest.xml"
        manifest.write_text(
            '<manifest xmlns:android="http://schemas.android.com/apk/res/android" '
            f'package="{package}" android:versionCode="{version}"{attr}>'
            f'<uses-sdk android:minSdkVersion="{26 + i % 8}" android:targetSdkVersion="35"/>'
            f'{reference}{"" if split else declaration}<application android:hasCode="{"false" if split else "true"}" '
            f'android:label="Fixture {i}">{"" if split else component}</application></manifest>',
            encoding="utf-8")
        unsigned = folder / "unsigned.apk"
        run(AAPT, "link", "-I", ANDROID, "--manifest", manifest, "-o", unsigned)
        with ZipFile(unsigned, "a", compression=ZIP_STORED) as apk:
            if not split:
                apk.write(dex / f"org/trim/lab{i}/Sample{i}.dex", "classes.dex")
            else:
                apk.writestr(f"assets/{split}.txt", split)
        signed = folder / "fixture.apk"
        arguments = ["--ks", tmp/signer, "--ks-pass", "pass:"+PASSWORD]
        if filename.startswith("multi-"):
            arguments.extend(["--v1-signer-name", "A", "--next-signer",
                              "--ks", tmp/"other", "--ks-pass", "pass:"+PASSWORD,
                              "--v1-signer-name", "B", "--v3-signing-enabled", "false"])
        run("java", "-jar", TOOLS/"lib/apksigner.jar", "sign", *arguments,
            "--v4-signing-enabled", "false", "--out", signed, unsigned)
        return signed, filename

    specs = [(f"sample{i}", i, "", 100+i, "normal") for i in range(50)]
    specs.extend([
        ("multi-base", 0, "", 100, "normal"),
        ("multi-split", 0, "config.fr", 100, "normal"),
        ("split1", 0, "config.en", 100, "normal"),
        ("split2", 0, "config.fr", 100, "normal"),
        ("missing-feature", 0, "dependent", 100, "normal"),
        ("required-base", 0, "", 100, "normal"),
        ("typed-base", 0, "", 100, "normal"),
        ("typed-abi", 0, "config.x86", 100, "normal"),
        ("typed-density", 0, "config.hdpi", 100, "normal"),
        ("cycle-a", 0, "a", 100, "normal"),
        ("cycle-b", 0, "b", 100, "normal"),
        ("new-base", 0, "", 101, "normal"),
        ("different-version", 0, "config.en", 101, "normal"),
        ("different-signer", 0, "config.en", 100, "other"),
        ("different-package", 1, "config.en", 100, "normal"),
    ])
    with ThreadPoolExecutor(max_workers=3) as pool:
        artifacts = list(pool.map(make, specs))
    OUT.mkdir(exist_ok=True)
    for signed, filename in artifacts:
        shutil.copyfile(signed, OUT / (filename + ".apk"))
    print(f"Built {len(artifacts)} signed APK files in {OUT}")


if __name__ == "__main__":
    OUT.parent.mkdir(exist_ok=True, parents=True)
    with tempfile.TemporaryDirectory(dir=OUT.parent) as temp:
        build(Path(temp))
