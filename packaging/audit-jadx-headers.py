"""Extract attribution comments from SHA-256 pinned Maven sources for JADX."""
import argparse
from collections import defaultdict
from hashlib import sha256
from io import BytesIO
import json
from pathlib import Path
import re
import runpy
import urllib.request
from zipfile import ZipFile

audit = runpy.run_path(str(Path(__file__).with_name("audit-jadx-sources.py")))
REPORT = audit["REPORT"].with_name("DEX-JADX-HEADERS.json")
BLOCK = re.compile(rb"\s*(/\*.*?\*/|//[^\n]*(?:\n[ \t]*//[^\n]*)*)", re.S)
RIGHTS = re.compile(rb"\bcopyright\b|SPDX-License-Identifier:|\blicen[sc]ed?\b|\(c\)|public domain|all rights reserved", re.I)
# Reviewed occurrences outside the leading comment blocks in this exact corpus.
NON_NOTICES = {
    "commonMain/kotlin/text/Typography.kt": b"val copyright:",
    "com/twelvemonkeys/imageio/StandardImageMetadataSupport.java": b"InkNames, Copyright:",
    "com/twelvemonkeys/imageio/metadata/iptc/IPTC.java": b"2:116 Copyright Notice",
    "com/twelvemonkeys/imageio/metadata/tiff/TIFFEntry.java": b'return "Copyright";',
}
INTERNAL = {
    "com/google/common/base/SmallCharMatcher.java": b"hereby disclaims copyright",
    "com/google/common/collect/Hashing.java": b"hereby disclaims copyright",
    "guru/nidi/graphviz/engine/Options.java": b"Copyright (C) 2015 Stefan Niederhauser",
    "jvmMain/kotlin/util/MathJVM.kt": b"Copyright Eric Ford",
    "jvmMain/kotlin/util/UnsignedJVM.kt": b"Copyright 2011 The Guava Authors",
}


def comments(name, data):
    pos = 3 if data.startswith(b"\xef\xbb\xbf") else 0
    while match := BLOCK.match(data, pos):
        pos = match.end()
        if RIGHTS.search(match[1]):
            yield match[1]
    for marker in audit["MARK"].finditer(data, pos):
        i = marker.start()
        line = data[data.rfind(b"\n", 0, i)+1:i+80].splitlines()[0]
        if name in NON_NOTICES and NON_NOTICES[name] in line:
            continue
        if name not in INTERNAL or INTERNAL[name] not in line:
            raise ValueError(f"Unreviewed marker {name} at {i}")
        for match in BLOCK.finditer(data, pos):
            if match.start(1) <= i < match.end():
                yield match[1]
                break
        else:
            raise ValueError("Missing internal comment " + name)


def records():
    rows = json.loads(audit["REPORT"].read_text(encoding="utf-8"))["artifacts"]
    return {r["coordinate"]: r["sources"] for r in rows if r.get("sources", {}).get("status") == 200}


def read_source(coord, info, cache):
    if cache:
        raw = (cache / (coord.replace(":", "_") + "-sources.jar")).read_bytes()
    else:
        expected = audit["parents"]["url_for"](coord).removesuffix(".pom") + "-sources.jar"
        if info["url"] != expected:
            raise ValueError("Unexpected repository URL")
        with urllib.request.urlopen(expected, timeout=40) as response:
            if response.url != expected:
                raise ValueError("Unexpected redirect")
            raw = response.read((32 << 20) + 1)
    if len(raw) > 32 << 20 or sha256(raw).hexdigest() != info["sha256"]:
        raise ValueError("Source archive digest " + coord)
    if audit["source_info"](raw) != {k: v for k, v in info.items() if k not in ("status", "url")}:
        raise ValueError("Source inventory " + coord)
    return raw


def extract(cache):
    report, texts = {}, {}
    for coord, info in records().items():
        groups = defaultdict(list)
        marked = 0
        with ZipFile(BytesIO(read_source(coord, info, cache))) as archive:
            for name in sorted(archive.namelist()):
                if not name.endswith((".java", ".kt", ".scala")):
                    continue
                data = archive.read(name)
                blocks = list(comments(name, data))
                if audit["MARK"].search(data[:8192]):
                    if not any(audit["MARK"].search(b) for b in blocks):
                        raise ValueError("Missing marked source " + name)
                    marked += 1
                for block in blocks:
                    block.decode("utf-8")
                    digest = sha256(block).hexdigest()
                    texts[digest] = block
                    groups[digest].append(name)
        if marked != info["markedFiles"]:
            raise ValueError("Marked file count " + coord)
        report[coord] = dict(source=info["sha256"], comments=[
            dict(sha256=digest, count=len(names), example=names[0],
                 pathsSha256=sha256("\n".join(names).encode()).hexdigest())
            for digest, names in sorted(groups.items())])
    return report, texts


def pins():
    report = json.loads(REPORT.read_text(encoding="utf-8"))
    rows = records()
    if list(report) != list(rows):
        raise ValueError("Source coordinates")
    for coord, item in report.items():
        groups = item["comments"]
        if item["source"] != rows[coord]["sha256"] or sum(g["count"] for g in groups) < rows[coord]["markedFiles"]:
            raise ValueError("Source coverage " + coord)
        if [g["sha256"] for g in groups] != sorted({g["sha256"] for g in groups}):
            raise ValueError("Unsorted or duplicate comments")
        for group in groups:
            if (not all(re.fullmatch("[a-f0-9]{64}", group[key]) for key in ("sha256", "pathsSha256"))
                    or group["count"] < 1 or not group["example"].isprintable()):
                raise ValueError("Invalid source comment")
            yield coord, group


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--cache", type=Path, help="Local coordinate-named source archives")
    parser.add_argument("--export", type=Path)
    parser.add_argument("--write", action="store_true")
    args = parser.parse_args()
    report, texts = extract(args.cache)
    if args.write:
        REPORT.write_text(json.dumps(report, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    elif report != json.loads(REPORT.read_text(encoding="utf-8")):
        raise SystemExit("Source comments differ from pinned inventory")
    if args.export:
        folder = args.export / "headers"
        folder.mkdir(parents=True, exist_ok=True)
        for digest, block in texts.items():
            (folder / (digest + ".txt")).write_bytes(block)
    print(len(report), "archives,", sum(bool(row["comments"]) for row in report.values()),
          "with notices,", sum(g["count"] for _, g in pins()), "comments,", len(texts), "unique")
