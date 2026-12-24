"""Build or verify the readable notice file installed with the optional JADX engine."""
import argparse
from hashlib import sha256
from io import BytesIO
import json
import runpy
from pathlib import Path
from zipfile import ZipFile

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "packaging/JADX-NOTICES.txt"
TOP = {
    "LICENSE": "b40930bbcf80744c86c46a12bc9da056641d722716c378f5659b9e555ef833e1",
    "NOTICE": "3f34304fa0b9da79fae989cca556d22bd3d08786d6ba171f529a00bfc880e365",
}
INTRO = b"JADX 1.5.7 and dependency notices\nIdentical files are listed together.\n"


def index():
    rows = json.loads((ROOT / "docs/DEX-JADX.json").read_text(encoding="utf-8"))
    groups = {digest: [(f"JADX 1.5.7 / {name}", name)] for name, digest in TOP.items()}
    for row in rows["artifacts"]:
        for i, n in enumerate(row["notices"], 1):
            coord = row["coordinate"]
            groups.setdefault(n["sha256"], []).append(
                (coord + " / " + n["path"], coord.replace(":", "_") + f"/{i:02}.txt"))
    upstream = runpy.run_path(str(Path(__file__).with_name("audit-jadx-fallbacks.py")))
    groups[upstream["LICENSE"]] = [
        ("antlr:antlr:2.7.7 / upstream LICENSE.txt / " + upstream["URL"], upstream["EXPORT"])
    ]
    audit = runpy.run_path(str(Path(__file__).with_name("audit-jadx-upstream.py")))
    for row in audit["pins"]():
        url = f'https://github.com/{row["repo"]}/blob/{row["commit"]}/{row["file"]}'
        digest = row["sha256"]
        for coordinate in row["coordinates"]:
            groups.setdefault(digest, []).append(
                (coordinate + " / upstream / " + url, "upstream/" + digest + ".txt"))
    headers = runpy.run_path(str(Path(__file__).with_name("audit-jadx-headers.py")))
    for coord, entry in headers["pins"]():
        digest = entry["sha256"]
        label = f'{coord} / source comment ({entry["count"]} occurrences) / {entry["example"]}'
        groups.setdefault(digest, []).append((label, "headers/" + digest + ".txt"))
    return groups


def declarations():
    audit = runpy.run_path(str(Path(__file__).with_name("audit-jadx-sources.py")))
    report = json.loads(audit["REPORT"].read_text(encoding="utf-8"))
    rows = json.loads((ROOT / "docs/DEX-JADX.json").read_text(encoding="utf-8"))
    lines = ["", "=== Maven license declarations",
             "These are publisher metadata. Some full license texts are unavailable.",
             "ANTLR was developed by Terence Parr. The ANTLR 2.7.7 POM and the upstream",
             "distribution describe rights differently. Both are recorded here."]
    for row, item in zip(rows["artifacts"], report["artifacts"], strict=True):
        if (row["coordinate"] != item["coordinate"] or row["pomSha256"] != item["pomSha256"]
                or row["licenses"] != item["directLicenses"]
                or ("sources" in item) != (not row["notices"])):
            raise ValueError("Mismatched Maven license inventory")
        name, licenses = audit["declaration"](item, report["parents"])
        lines.extend(["", row["coordinate"]])
        if name != row["coordinate"]:
            lines.append("Declared by parent POM " + name)
        for license in licenses:
            lines.append(license["name"] + "  " + license["url"])
    return ("\n".join(lines) + "\n").encode()


def heading(digest, entries):
    names = "\n".join(label for label, _ in entries)
    return f"\n=== {names}\nSHA-256 {digest}\nBytes ".encode()


def check(data):
    stream = BytesIO(data)
    if stream.read(len(INTRO)) != INTRO:
        raise ValueError("Notice header")
    for digest, entries in index().items():
        header = heading(digest, entries)
        if stream.read(len(header)) != header:
            raise ValueError("Notice index")
        raw_size = stream.readline(10)
        size = int(raw_size)
        if raw_size != f"{size}\n".encode() or not 0 < size <= 1 << 20 or sha256(stream.read(size)).hexdigest() != digest:
            raise ValueError("Notice contents")
        if stream.read(1) != b"\n":
            raise ValueError("Notice delimiter")
    if stream.read() != declarations():
        raise ValueError("License declarations")


def build(archive, export):
    raw = archive.read_bytes()
    if sha256(raw).hexdigest() != "1755e4242ade71a077438723689f404079592ec7764a3a0572f98fef94ebcbf3":
        raise ValueError("JADX release digest")
    result = bytearray(INTRO)
    with ZipFile(BytesIO(raw)) as z:
        for digest, entries in index().items():
            for _, path in entries:
                text = z.read(path) if path in TOP else (export / path).read_bytes()
                if sha256(text).hexdigest() != digest:
                    raise ValueError(path)
            result.extend(heading(digest, entries) + f"{len(text)}\n".encode() + text + b"\n")
    result.extend(declarations())
    check(result)
    OUT.write_bytes(result)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--build", nargs=2, type=Path, metavar=("ZIP", "EXPORT"))
    args = parser.parse_args()
    if args.build:
        build(*args.build)
    check(OUT.read_bytes())
    print(len(index()), "unique texts checked")
