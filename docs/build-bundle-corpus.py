"""Generate signed bundletool fixture sets. No ADB or device access."""
import hashlib
import json
import os
from pathlib import Path
import runpy
import subprocess
import tempfile
import urllib.request
from zipfile import ZipFile

helpers = runpy.run_path(str(Path(__file__).with_name("build-apk-corpus.py")))
OUT, ANDROID, AAPT, PASSWORD = (helpers[k] for k in ("OUT", "ANDROID", "AAPT", "PASSWORD"))
JAR = "bundletool-all-1.18.3.jar"
SHA = "a099cfa1543f55593bc2ed16a70a7c67fe54b1747bb7301f37fdfd6d91028e29"


def build(tmp):
    jar = OUT.parent/JAR
    if not jar.exists():
        url = "https://github.com/google/bundletool/releases/download/1.18.3/" + JAR
        local = tmp/JAR
        urllib.request.urlretrieve(url, local)
        jar = local
    if hashlib.sha256(jar.read_bytes()).hexdigest() != SHA:
        raise ValueError("Invalid bundletool SHA-256")
    with (OUT/"multi-abi.txt").open("wb") as cases:
        subprocess.run(["java", "-cp", jar, Path(__file__).with_name("MultiAbiCases.java")],
                       stdout=cases, check=True, timeout=60)

    def run(*cmd):
        subprocess.run(cmd, check=True, cwd=tmp, timeout=120)

    def bundle(*cmd):
        run("java", "-jar", jar, *cmd)

    run("keytool", "-genkeypair", "-alias", "fixture", "-keyalg", "RSA",
        "-keystore", "normal", "-storepass", PASSWORD, "-keypass", PASSWORD,
        "-dname", "CN=Disposable Trim Fixture", "-validity", "30")
    for lang in ("", "-fr", "-ru"):
        folder = tmp/"res"/("values"+lang)
        folder.mkdir(parents=True)
        (folder/"strings.xml").write_text(
            f'<resources><string name="app_name">Test{lang}</string></resources>', encoding="utf-8")
    run(AAPT, "compile", "--dir", "res", "-o", "compiled.zip")
    for api in (19, 26):
        (tmp/"AndroidManifest.xml").write_text(
            '<manifest xmlns:android="http://schemas.android.com/apk/res/android" '
            'package="org.trim.lab0" android:versionCode="100">'
            f'<uses-sdk android:minSdkVersion="{api}" android:targetSdkVersion="35"/>'
            '<application android:hasCode="true" android:label="@string/app_name"/></manifest>',
            encoding="utf-8")
        run(AAPT, "link", "-I", ANDROID, "--manifest", "AndroidManifest.xml",
            "--proto-format", "-o", "base.apk", "compiled.zip")
        with ZipFile(tmp/"base.zip", "w") as out, ZipFile(tmp/"base.apk") as proto:
            for name in proto.namelist():
                dest = "manifest/" + name if name == "AndroidManifest.xml" else name
                out.writestr(dest, proto.read(name))
            with ZipFile(OUT/"sample0.apk") as apk:
                out.writestr("dex/classes.dex", apk.read("classes.dex"))
        bundle("build-bundle", "--modules=base.zip", f"--output=lab{api}.aab")
        for mode in (["default", "universal"] if api == 19 else ["default"]):
            name = f"lab{api}-{mode}.apks"
            bundle("build-apks", f"--bundle=lab{api}.aab", f"--mode={mode}",
                   "--ks=normal", "--ks-key-alias=fixture", "--ks-pass=pass:"+PASSWORD,
                   "--key-pass=pass:"+PASSWORD, "--output="+name)
            with ZipFile(tmp/name) as result:
                print(name, result.namelist())
            os.replace(tmp/name, OUT/name)
    base_manifest = (tmp/"AndroidManifest.xml").read_bytes()
    run(AAPT, "link", "-I", ANDROID, "--manifest", "AndroidManifest.xml", "-o", "refs.apk", "compiled.zip")
    modules = ["base.zip"]
    for feature, delivery in (("photos", '<dist:install-time><dist:conditions>'
                               '<dist:min-sdk dist:value="30"/></dist:conditions></dist:install-time>'),
                              ("bonus", "<dist:on-demand/>")):
        (tmp/"AndroidManifest.xml").write_text(
            '<manifest xmlns:android="http://schemas.android.com/apk/res/android" '
            'xmlns:dist="http://schemas.android.com/apk/distribution" '
            f'package="org.trim.lab0" split="{feature}" android:versionCode="100" android:isFeatureSplit="true">'
            '<uses-sdk android:minSdkVersion="26" android:targetSdkVersion="35"/>'
            f'<dist:module dist:title="@string/app_name"><dist:delivery>{delivery}</dist:delivery>'
            '<dist:fusing dist:include="true"/></dist:module>'
            '<application android:hasCode="false"/></manifest>', encoding="utf-8")
        run(AAPT, "link", "-I", ANDROID, "-I", "refs.apk", "--manifest", "AndroidManifest.xml",
            "--proto-format", "-o", "feature.apk")
        with ZipFile(tmp/(feature+".zip"), "w") as out, ZipFile(tmp/"feature.apk") as proto:
            out.writestr("manifest/AndroidManifest.xml", proto.read("AndroidManifest.xml"))
        modules.append(feature+".zip")
    bundle("build-bundle", "--modules="+",".join(modules), "--output=features.aab")
    bundle("build-apks", "--bundle=features.aab", "--ks=normal", "--ks-key-alias=fixture",
           "--ks-pass=pass:"+PASSWORD, "--key-pass=pass:"+PASSWORD, "--output=features.apks")
    os.replace(tmp/"features.apks", OUT/"features.apks")
    with ZipFile(tmp/"base.zip", "a") as out:
        for suffix in ("", "#tcf_astc", "#tcf_etc2"):
            out.writestr(f"assets/tiles{suffix}/marker.txt", suffix or "fallback")
    (tmp/"texture.json").write_text(
        '{"optimizations":{"splitsConfig":{"splitDimension":['
        '{"value":"TEXTURE_COMPRESSION_FORMAT","negate":false,'
        '"suffixStripping":{"enabled":true,"defaultSuffix":""}}]}}}',encoding="ascii")
    bundle("build-bundle", "--modules="+",".join(modules), "--config=texture.json", "--output=texture.aab")
    bundle("build-apks", "--bundle=texture.aab", "--ks=normal", "--ks-key-alias=fixture",
           "--ks-pass=pass:"+PASSWORD, "--key-pass=pass:"+PASSWORD, "--output=texture.apks")
    os.replace(tmp/"texture.apks", OUT/"texture.apks")
    # Cross-check the signed_texture_delivery expectations with the pinned CLI.
    for level in ("0x30000", "0x20000"):
        spec = dict(supportedAbis=["x86_64"], supportedLocales=["en-US"], sdkVersion=36,
                    screenDensity=420, glExtensions=["GL_OES_compressed_ETC1_RGB8_texture"],
                    deviceFeatures=["reqGlEsVersion="+level])
        (tmp/"gles.json").write_text(json.dumps(spec), encoding="utf-8")
        result = subprocess.run(["java", "-jar", jar, "extract-apks",
                                 "--apks="+str(OUT/"texture.apks"), "--device-spec=gles.json",
                                 "--output-dir="+level], cwd=tmp, capture_output=True, timeout=60)
        if level == "0x30000":
            result.check_returncode()
            if {p.name for p in (tmp/level).glob("*.apk")} != {
                "base-master_3.apk", "base-etc2_3.apk", "photos-master_3.apk"
            }:
                raise ValueError("Unexpected ETC2 selection")
        elif not result.returncode or b"doesn't support texture compression formats" not in result.stderr+result.stdout:
            raise ValueError("Expected bundletool texture mismatch on ETC1-only profile")
    (tmp/"AndroidManifest.xml").write_bytes(base_manifest)
    for density in ("hdpi", "xhdpi", "xxhdpi"):
        folder = tmp/"res"/("xml-"+density)
        folder.mkdir()
        (folder/"marker.xml").write_text(f"<{density}/>", encoding="ascii")
    run(AAPT, "compile", "--dir", "res", "-o", "hardware.zip")
    run(AAPT, "link", "-I", ANDROID, "--manifest", "AndroidManifest.xml",
        "--proto-format", "-o", "hardware.apk", "hardware.zip")
    with ZipFile(tmp/"base.zip", "w") as out, ZipFile(tmp/"hardware.apk") as proto:
        for name in proto.namelist():
            dest = "manifest/" + name if name == "AndroidManifest.xml" else name
            out.writestr(dest, proto.read(name))
        with ZipFile(OUT/"sample0.apk") as apk:
            out.writestr("dex/classes.dex", apk.read("classes.dex"))
        for abi in ("arm64-v8a", "x86_64", "x86"):
            # Inert markers for split generation. Never installed or loaded.
            out.writestr(f"lib/{abi}/libmarker.so", abi.encode("ascii"))
    bundle("build-bundle", "--modules="+",".join(modules), "--output=hardware.aab")
    bundle("build-apks", "--bundle=hardware.aab", "--ks=normal", "--ks-key-alias=fixture",
           "--ks-pass=pass:"+PASSWORD, "--key-pass=pass:"+PASSWORD, "--output=hardware.apks")
    os.replace(tmp/"hardware.apks", OUT/"hardware.apks")


if __name__ == "__main__":
    with tempfile.TemporaryDirectory(dir=OUT.parent) as temp:
        build(Path(temp))
