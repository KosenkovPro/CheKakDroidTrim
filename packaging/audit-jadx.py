"""Match classes and notice bytes in JADX against pinned standalone artifacts."""
import argparse
from hashlib import sha256
from io import BytesIO
import json
from pathlib import Path
import re
import runpy
from zipfile import ZipFile

ref = runpy.run_path(str(Path(__file__).with_name("audit-jar-references.py")))
REPORT = Path(__file__).resolve().parents[1] / "docs/DEX-JADX.json"
PINS = (
    ("com.android.tools:r8:9.5.33", 7852,
     "9743e95de295fb6f5490e21da26536e4d0921809511423122ff20328a572e7f5",
     "d53ad84e26c6daf4d8900a9460482be278c77d70bb8f3db8d0bff5ec6dc8ddab"),
    ("com.android.tools.build:bundletool:1.18.3", 7426,
     "ccad18514fd97db010856b2bbed40f481f8ba9349368c97ae54d72e3567d0171",
     "fa674b39b96cae98015f3850f366cfeb00fe6c7aea2d90b20c017b90e0996dae"),
    ("io.reactivex.rxjava3:rxjava:3.1.12", 1757,
     "1808a433ef55dcc2965523e512ab914a5d0d727228a2683ed7559d7cccf44e37",
     "72126bafb80a12c7b558524d091923e69612383c4741acb7e00c35c9b0546b34"),
    ("com.github.akarnokd:rxjava3-swing:3.1.1", 114,
     "d87dd3e57617794c48464d65a6fa7790259a99b7a6f59d067a287eddfabd3f0c",
     "c8bed607a570790a38b260754d35f96cec30fea3d3f85e687145ce339b77310e"),
    ("net.fabricmc:mapping-io:0.9.2", 126,
     "da2195f6c85463c7ece951fffb211c7ffda8d2d29cf2a887fe76bcc4f1a2c5ec",
     "c0f010499293a1f434d58b8078dc8637c8ab2f670a127dc68129f2b44ea33bc8"),
    ("com.formdev:flatlaf:3.8", 369,
     "8d8489dee6b9512a669be7670fd2d010f6a7dcfb23b622329ce3c61f8529e76b",
     "af479367db465c8a8c480ab497791a85b9f8f88ffec6d19bef019578c4867dae"),
    ("com.formdev:flatlaf-extras:3.8", 83,
     "37b86588d190bfcc669b4bf2f038aaf17eb6a31bcb2eb6303ac6637604db5b03",
     "0b5a03476667ea37a73414c0cbb236974c68c34bf92c758e6f885069c063e057"),
    ("com.formdev:flatlaf-intellij-themes:3.8", 50,
     "07c46fa98384acef409dc97713bddc9d3029cb16e20fbd2f1e80a5ca7ced3ea7",
     "25439225bacff807e95b074ef8f1c18b614190ff0d23587e5379d8b705fbe825"),
    ("org.jetbrains.kotlin:kotlin-metadata-jvm:2.4.21", 493,
     "848e8db928d4265c0302ddb95544eb127b52b0be13bd724b31dbee6bc16d8223",
     "d8d69f86ae93f654514c6635a31172ef7b2e70d040f3b8565a77f3755fe997cb"),
    ("org.jetbrains.kotlin:kotlin-stdlib:2.4.21", 994,
     "bd8250210584cb659847dce9cda660f8e9906e5def7fbebcea93dc6dcb6a88a3",
     "b92b23ec9c444b2578b9852447565efc72c24b3ea77b4c3bf4e644f685eeef07"),
    ("org.jetbrains.kotlin:kotlin-reflect:2.4.21", 2401,
     "7c9e8bda3cafa85b65692065acd22578b2843292b4e4baa8361bdc9175746e88",
     "ed535d321580ccad0f8454381126297130f1aa82c53322e11f49f93a18f75b64"),
    ("io.github.oshai:kotlin-logging-jvm:8.0.7", 64,
     "12e83ea244c8a6974f045e0591abf37ce30c735d0f9919f1d24045eedcf8fef4",
     "feda82227990ec0a9975966cfe3e510350e7c95370a2465b4d6b0aaf02f0ac33"),
)


def notices(data):
    def fingerprint(content):
        digest = sha256(content).hexdigest()
        try:
            text = content.decode("utf-8-sig")
        except UnicodeDecodeError:
            return digest, None
        normalized = " ".join(text.split())
        return digest, sha256(normalized.encode()).hexdigest() if normalized else None

    with ZipFile(BytesIO(data)) as archive:
        return {name: fingerprint(archive.read(name)) for name in sorted(archive.namelist())
                if not name.endswith(("/", ".class")) and re.search(
                    r"(?:^|[._ -])(?:license|licence|notice|copyright|copying)(?:[._ -]|$)",
                    name.rsplit("/", 1)[-1], re.I)}


def match(data, installed, expected, known):
    classes = ref["classes"](data)
    if not classes or len(classes) != expected or not classes.items() <= installed.items():
        raise ValueError("Unexpected class count or different class bytes")
    checks = [{"path": name, "sha256": digest,
               "matches": [p for p, (d, _) in known.items() if d == digest],
               "formatOnly": [p for p, (d, t) in known.items() if text and t == text and d != digest]}
              for name, (digest, text) in notices(data).items()]
    return set(classes), checks


def export_notices(directory, coordinate, data, checks):
    folder = directory / coordinate.replace(":", "_")
    folder.mkdir()
    with ZipFile(BytesIO(data)) as archive:
        for index, check in enumerate(checks, 1):
            content = ref["pinned"](archive.read(check["path"]), check["sha256"])
            (folder / f"{index:02}.txt").write_bytes(content)
    (folder / "index.json").write_text(json.dumps(checks, indent=2) + "\n", encoding="utf-8")


def scan(root, export=None):
    name = "jadx-1.5.7-all.jar"
    path = root / name
    if path.is_symlink() or path.stat().st_size > 256 << 20:
        raise ValueError("Unexpected JADX archive")
    digest = dict(ref["audit"]["pins"]())[name]
    data = ref["pinned"](path.read_bytes(), digest)
    installed = ref["classes"](data)
    known = notices(data)
    seen = set()
    rows = []
    for coordinate, count, jar_sha, pom_sha in PINS:
        group, artifact, version = coordinate.split(":")
        repo = ("https://dl.google.com/dl/android/maven2/" if group.startswith("com.android")
                else "https://repo.maven.apache.org/maven2/")
        url = repo + group.replace(".", "/") + f"/{artifact}/{version}/{artifact}-{version}"
        jar = ref["fetch"](url + ".jar", jar_sha, limit=32 << 20)
        pom = ref["fetch"](url + ".pom", pom_sha)
        names, checks = match(jar, installed, count, known)
        if export is not None and checks:
            export_notices(export, coordinate, jar, checks)
        seen.update(names)
        rows.append(dict(coordinate=coordinate, classes=count, jarSha256=jar_sha,
                         pomSha256=pom_sha, notices=checks,
                         licenses=ref["audit"]["pom_metadata"](pom)["directLicenses"]))
        print(coordinate, count, "classes,", sum(bool(x["matches"]) for x in checks),
              "of", len(checks), "notice files identical")
    print(len(seen), "of", len(installed), "distinct base classes matched")
    return dict(archive=name, sha256=digest, classes=len(installed), matched=len(seen), artifacts=rows)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", required=True, type=Path)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--write", action="store_true")
    mode.add_argument("--export", type=Path, help="New directory for original notice bytes")
    args = parser.parse_args()
    if args.export:
        args.export.mkdir()
    report = scan(args.root, args.export)
    if args.write:
        REPORT.write_text(json.dumps(report, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    elif report != json.loads(REPORT.read_text(encoding="utf-8")):
        raise SystemExit("Unexpected JADX inventory")
    elif args.export:
        (args.export / REPORT.name).write_bytes(REPORT.read_bytes())
