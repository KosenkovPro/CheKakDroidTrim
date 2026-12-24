"""Verify the two missing Maven source archives using pinned, non-executed inputs."""
import argparse
from hashlib import sha256
from io import BytesIO
import json
from pathlib import Path
import runpy
import tarfile
import urllib.request
from zipfile import ZipFile

ROOT = Path(__file__).resolve().parents[1]
ANTLR = "antlr:antlr:2.7.7"
EMPTY = "com.google.guava:listenablefuture:9999.0-empty-to-avoid-conflict-with-guava"
URL = "https://www.antlr2.org/download/antlr-2.7.7.tar.gz"
SOURCE = "853aeb021aef7586bda29e74a6b03006bcb565a755c86b66032d8ec31b67dbb9"
LICENSE = "4834272e0b3ffbbd49b9a51d7f2e5deeb94872f3e6e4edf80ec0451ba7f06941"
EXPORT = "antlr_antlr_2.7.7/upstream.txt"


def fetch(url, digest):
    with urllib.request.urlopen(url, timeout=30) as response:
        if response.url != url:
            raise ValueError("Unexpected redirect")
        data = response.read(3 << 20)
    if sha256(data).hexdigest() != digest:
        raise ValueError("Unexpected SHA-256 for " + url)
    return data


def compare_dates(name, source, maven):
    # Compare class bytes in memory, allowing only two exact CONSTANT_Utf8 entries.
    def utf8(text):
        return b"\x01" + len(text).to_bytes(2, "big") + text

    allowed = {
        "antlr/Version.class": b"2006-11-01",
        "antlr/Tool.class": b"ANTLR Parser Generator   Version 2.7.7 (2006-11-01)   1989-2005",
    }
    for text in [b"2.7.7 (2006-11-01)", allowed[name]]:
        if source.count(utf8(text)) != 1:
            raise ValueError("Unexpected date constant")
        source = source.replace(utf8(text), utf8(text.replace(b"2006-11-01", b"20060906")))
    if source != maven:
        raise ValueError("Unexpected class differences: " + name)


def classes(data):
    with ZipFile(BytesIO(data)) as jar:
        if len(jar.infolist()) != len(jar.NameToInfo):
            raise ValueError("Duplicate entries")
        return {p: jar.read(p) for p in jar.namelist() if p.endswith(".class")}


def check_empty(data, item):
    with ZipFile(BytesIO(data)) as jar:
        entries = [p for p in jar.namelist() if not p.endswith("/")]
        if (len(entries) != 3 or set(entries) != {"META-INF/MANIFEST.MF", *item["resources"]}
                or any(not p.startswith("META-INF/maven/com.google.guava/listenablefuture/")
                       or sha256(jar.read(p)).hexdigest() != digest
                       for p, digest in item["resources"].items())):
            raise ValueError("Unexpected empty artifact payload")


def verify(export):
    parents = runpy.run_path(str(ROOT / "packaging/audit-parents.py"))
    sources = json.loads((ROOT / "docs/DEX-JADX-SOURCES.json").read_text(encoding="utf-8"))
    missing = {r["coordinate"] for r in sources["artifacts"] if r.get("sources", {}).get("status") == 404}
    if missing != {ANTLR, EMPTY}:
        raise ValueError("Recheck missing source artifacts")
    rows = json.loads((ROOT / "docs/DEX-JADX.json").read_text(encoding="utf-8"))
    items = {a["coordinate"]: a for a in rows["artifacts"]}

    def binary(name):
        return fetch(parents["url_for"](name).removesuffix(".pom") + ".jar", items[name]["jarSha256"])

    check_empty(binary(EMPTY), items[EMPTY])
    print("PASS listenablefuture: only manifest and Maven metadata")
    maven = classes(binary(ANTLR))
    with tarfile.open(fileobj=BytesIO(fetch(URL, SOURCE)), mode="r:gz") as archive:
        upstream = classes(archive.extractfile("antlr-2.7.7/antlr.jar").read())
        notice = archive.extractfile("antlr-2.7.7/LICENSE.txt").read()
    if upstream.keys() != maven.keys() or len(maven) != 224 or sha256(notice).hexdigest() != LICENSE:
        raise ValueError("Unexpected ANTLR distribution")
    changed = {p for p in maven if maven[p] != upstream[p]}
    if changed != {"antlr/Tool.class", "antlr/Version.class"}:
        raise ValueError("Unexpected ANTLR changes")
    for path in changed:
        compare_dates(path, upstream[path], maven[path])
    print("PASS ANTLR: 222 identical classes, 2 differing only in version dates, LICENSE.txt", LICENSE)
    if export:
        path = export / EXPORT
        path.parent.mkdir(exist_ok=True)
        with path.open("xb") as file:
            file.write(notice)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--export", type=Path)
    verify(parser.parse_args().export)
