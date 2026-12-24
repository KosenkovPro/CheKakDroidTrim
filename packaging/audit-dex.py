"""Reproduce the inventory of optional Java engines without executing their code."""
import argparse
from collections import Counter
from hashlib import sha256
from io import BytesIO
import json
import os
from pathlib import Path
import re
import xml.etree.ElementTree as ET
from zipfile import ZipFile

ROOT = Path(__file__).resolve().parents[1]
REPORT = ROOT / "docs/DEX-DEPENDENCIES.json"


def pins():
    source = (ROOT / "src/decompile/engines.rs").read_text(encoding="utf8")
    values = []
    for key, count in (("LIBS", 9), ("ENGINES", 2)):
        table = source.split(f"const {key}:", 1)[1].split("];", 1)[0]
        pairs = re.findall(r'"([\w.-]+\.jar)",\s*"([a-f0-9]{64})"', table)
        if len(pairs) != count or len(re.findall(r"^\s*\($", table, re.M)) != count:
            raise ValueError(f"review changed {key} table")
        values.extend(("engines/" + name, digest) for name, digest in pairs)
    jadx = (ROOT / "src/decompile.rs").read_text(encoding="utf8")
    name, = re.findall(r'const JAR: &str = "([\w.-]+\.jar)";', jadx)
    digest, = re.findall(r'const DIGEST: &str = "([a-f0-9]{64})";', jadx)
    return values + [(name, digest)]


def pom_metadata(data):
    tree = ET.fromstring(data)
    if tree.tag.split("}")[-1] != "project":
        raise ValueError("Expected a Maven project")
    result = {"pomSha256": sha256(data).hexdigest(), "directLicenses": []}
    for item in tree.findall("{*}licenses/{*}license"):
        result["directLicenses"].append({
            key: item.findtext("{*}" + key, "").strip() for key in ("name", "url")
        })
    parent = tree.find("{*}parent")
    if parent is not None:
        result["parent"] = ":".join(parent.findtext("{*}" + key, "").strip()
                                    for key in ("groupId", "artifactId", "version"))
    return result


def component(archive, path):
    # These pinned Maven descriptors use simple, unescaped property values.
    props = archive.read(path).decode("ascii")
    result = {}
    for key in ("groupId", "artifactId", "version"):
        value, = re.findall(rf"^{key}=([\w.+-]+)\r?$", props, re.M)
        result[key] = value
    pom = path.removesuffix("properties") + "xml"
    result["directLicenses"] = []
    if pom in archive.NameToInfo:
        result.update(pom_metadata(archive.read(pom)))
    return result


def inspect(data, name, seen, overlaps, nested=False):
    item = dict(path=name, sha256=sha256(data).hexdigest(), bytes=len(data),
                maven=[], notices={}, native={}, plugins=[])
    packages = Counter()
    with ZipFile(BytesIO(data)) as archive:
        if len(archive.infolist()) != len(archive.NameToInfo):
            raise ValueError(f"duplicate entry in {name}")
        for path in sorted(archive.namelist()):
            if path.endswith("/"):
                continue
            lower = path.lower()
            if lower == "meta-inf/manifest.mf":
                manifest = re.sub(rb"\r?\n ", b"", archive.read(path))
                refs = re.findall(rb"^Class-Path:(.*)", manifest, re.I | re.M)
                if refs and not nested:
                    raise ValueError(f"review external Class-Path in {name}")
                if refs:
                    item["manifestReferences"] = [s for row in refs for s in row.decode().split()]
            elif lower.endswith(".jar"):
                item["plugins"].append(inspect(archive.read(path), path, {}, [], nested=True))
            elif lower.endswith((".dll", ".so", ".dylib", ".jnilib")):
                item["native"][path] = sha256(archive.read(path)).hexdigest()
            elif path.startswith("META-INF/maven/") and path.endswith("/pom.properties"):
                item["maven"].append(component(archive, path))
            elif path.endswith(".class"):
                if path.startswith("META-INF/") or path == "module-info.class":
                    continue
                packages["/".join(path.split("/")[:-1][:2]) or "(default)"] += 1
                digest = sha256(archive.read(path)).hexdigest()
                first, previous = seen.setdefault(path, (name, digest))
                if first != name:
                    overlaps.append(dict(entry=path, first=first, later=name,
                                         identical=previous == digest))
            elif re.search("license|licence|notice|copyright|copying", lower):
                item["notices"][path] = sha256(archive.read(path)).hexdigest()
    item["baseClassPrefixes"] = dict(sorted(packages.items()))
    return item


def inventory(root, classpath=None):
    expected = pins()
    if classpath is not None and classpath != [root / name for name, _ in expected]:
        raise ValueError("unexpected loader classpath or order")
    verified = {}
    for name, digest in expected:
        path = root / name
        if path.is_symlink() or not path.is_file() or path.stat().st_size > 256 << 20:
            raise ValueError(f"missing or invalid {name}")
        data = path.read_bytes()
        if sha256(data).hexdigest() != digest:
            raise ValueError(f"SHA-256 mismatch for {name}")
        verified[name] = data
    seen, overlaps = {}, []
    jars = [inspect(data, name, seen, overlaps) for name, data in verified.items()]
    return dict(classpath=jars, baseClassOverlaps=overlaps)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    source = parser.add_mutually_exclusive_group(required=True)
    source.add_argument("--root", type=Path)
    source.add_argument("--from-loader", action="store_true")
    parser.add_argument("--write", action="store_true")
    args = parser.parse_args()
    cp = None
    if args.from_loader:
        cp = list(map(Path, os.environ["TRIM_CHECKED_CLASSPATH"].split(os.pathsep)))
        args.root = cp[-1].parent
    report = inventory(args.root, cp)
    if args.write:
        REPORT.write_text(json.dumps(report, indent=2, ensure_ascii=False) + "\n",
                          encoding="utf8", newline="\n")
    elif report != json.loads(REPORT.read_text(encoding="utf8")):
        raise SystemExit("DEX dependency inventory changed. Review before --write.")
    print("Verified DEX artifacts:", len(report["classpath"]))
