"""Review Maven license declarations and source availability for pinned JADX artifacts."""
import argparse
from concurrent.futures import ThreadPoolExecutor
from hashlib import sha256
from io import BytesIO
import json
from pathlib import Path
import re
import runpy
import urllib.error
import urllib.request
from zipfile import ZipFile

parents = runpy.run_path(str(Path(__file__).with_name("audit-parents.py")))
REPORT = parents["REPORT"].with_name("DEX-JADX-SOURCES.json")
MARK = re.compile(rb"\bcopyright\b|SPDX-License-Identifier:", re.I)
NOTICE = re.compile(r"(?:^|[._ -])(?:license|licence|notice|copyright|copying)(?:[._ -]|$)", re.I)


def source_info(data):
    files = markers = 0
    examples = []
    notices = {}
    with ZipFile(BytesIO(data)) as archive:
        if len(archive.infolist()) != len(archive.NameToInfo):
            raise ValueError("Duplicate source entry")
        if sum(item.file_size for item in archive.infolist()) > 128 << 20:
            raise ValueError("Oversized source archive")
        for path in sorted(archive.namelist()):
            if path.endswith((".java", ".kt", ".scala")):
                files += 1
                with archive.open(path) as stream:
                    if MARK.search(stream.read(8192)):
                        markers += 1
                        if not examples:
                            examples.append(path)
            if NOTICE.search(path.split("/")[-1]) and not path.endswith(("/", ".class")):
                notices[path] = sha256(archive.read(path)).hexdigest()
    return dict(sha256=sha256(data).hexdigest(), sourceFiles=files, markedFiles=markers,
                markerExamples=examples, notices=notices)


def sources(url):
    try:
        with urllib.request.urlopen(url, timeout=30) as response:
            if response.url != url:
                raise ValueError("Unexpected repository redirect")
            raw = response.read((32 << 20) + 1)
    except urllib.error.HTTPError as error:
        if error.code == 404 and error.url == url:
            return dict(url=url, status=404)
        raise
    if len(raw) > 32 << 20:
        raise ValueError("Source archive too large")
    return dict(url=url, status=200, **source_info(raw))


def probe(row):
    coord = row["coordinate"]
    result = dict(coordinate=coord, pomSha256=row["pomSha256"], directLicenses=row["licenses"])
    if not row["licenses"]:
        pom = parents["fetch"](parents["url_for"](coord))
        meta = parents["audit"]["pom_metadata"](pom)
        if meta["pomSha256"] != row["pomSha256"] or meta["directLicenses"]:
            raise ValueError("Pinned POM mismatch")
        result["parent"] = meta["parent"]
    if not row["notices"]:
        url = parents["url_for"](coord).removesuffix(".pom") + "-sources.jar"
        result["sources"] = sources(url)
    return result


def declaration(row, chain):
    seen = set()
    name = row["coordinate"]
    while not row["directLicenses"]:
        if name in seen or "parent" not in row:
            raise ValueError("Unresolved license declaration for " + name)
        seen.add(name)
        name = row["parent"]
        row = chain[name]
    return name, row["directLicenses"]


def scan():
    original = json.loads(REPORT.with_name("DEX-JADX.json").read_text(encoding="utf-8"))
    with ThreadPoolExecutor(max_workers=4) as pool:
        rows = list(pool.map(probe, original["artifacts"]))
    chain = parents["inspect"]({r["parent"] for r in rows if "parent" in r})
    for row in rows:
        declaration(row, chain)
    return dict(parents=chain, artifacts=rows)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--write", action="store_true")
    args = parser.parse_args()
    report = scan()
    if args.write:
        REPORT.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    elif report != json.loads(REPORT.read_text(encoding="utf-8")):
        raise SystemExit("Unexpected source or POM metadata")
    print(len(report["artifacts"]), "artifacts,", len(report["parents"]), "parent POMs")
