"""Compare the ten marker-free Maven source JARs with pinned upstream trees."""
import argparse
from hashlib import sha256
from io import BytesIO
import json
from pathlib import Path
import re
import urllib.request
from zipfile import ZipFile

DOCS = Path(__file__).resolve().parents[1] / "docs"
JNI = "io.get-coursier.jniutils:windows-jni-utils:0.5.0"
GENERATED = {"DefaultNativeApi.java", "DllName.java"}
SUFFIXES = (".java", ".kt", ".scala")


def sources():
    rows = json.loads((DOCS / "DEX-JADX-SOURCES.json").read_text(encoding="utf-8"))
    return {r["coordinate"]: r["sources"] for r in rows["artifacts"]
            if r.get("sources", {}).get("markedFiles") == 0}


def pins():
    data = json.loads((DOCS / "DEX-JADX-UPSTREAM.json").read_text(encoding="utf-8"))
    ids = [c for row in data for c in row["coordinates"]]
    if len(set(ids)) != len(ids) or set(ids) != sources().keys():
        raise ValueError("Missing or repeated source coordinates")
    for row in data:
        if (not re.fullmatch(r"[\w-]+/[\w.-]+", row["repo"], re.ASCII)
                or not re.fullmatch("[a-f0-9]{40}", row["commit"])
                or not re.fullmatch("[a-f0-9]{64}", row["sha256"])
                or row["file"] not in ("LICENSE", "LICENSE.md")):
            raise ValueError("Invalid source pin")
    return data


def archive(url, digest=None):
    with urllib.request.urlopen(url, timeout=40) as response:
        if response.url != url:
            raise ValueError("Unexpected redirect")
        raw = response.read((32 << 20) + 1)
    if len(raw) > 32 << 20 or (digest and sha256(raw).hexdigest() != digest):
        raise ValueError(url)
    z = ZipFile(BytesIO(raw))
    if len(z.infolist()) != len(z.NameToInfo) or sum(i.file_size for i in z.infolist()) > 128 << 20:
        raise ValueError("Duplicate or oversized entries")
    return z


def check(row, records):
    repo, commit = row["repo"], row["commit"]
    prefix = repo.split("/")[1] + "-" + commit + "/"
    with archive(f"https://codeload.github.com/{repo}/zip/{commit}") as z:
        license_file = z.read(prefix + row["file"])
        if sha256(license_file).hexdigest() != row["sha256"]:
            raise ValueError("Notice changed in " + repo)
        upstream = {(p.split("/")[-1], sha256(z.read(p)).digest())
                    for p in z.namelist() if p.startswith(prefix) and p.endswith(SUFFIXES)}
        if JNI in row["coordinates"]:
            build = prefix + "mill-build/src/jniutilsbuild/"
            if (b"DllName.java" not in z.read(build + "settings.scala")
                    or b"DefaultNativeApi" not in z.read(build + "nativeApi.scala")):
                raise ValueError("Missing JNI generator references")
    for coord in row["coordinates"]:
        source = records[coord]
        with archive(source["url"], source["sha256"]) as lib:
            files = [p for p in lib.namelist() if p.endswith(SUFFIXES)]
            missing = {p for p in files if (p.split("/")[-1], sha256(lib.read(p)).digest()) not in upstream}
            if len(files) != source["sourceFiles"] or missing != (GENERATED if coord == JNI else set()):
                raise ValueError(f"{coord}: unmatched sources {sorted(missing)}")
            print(coord, len(files) - len(missing), "/", len(files), "unmatched", sorted(missing))
    return license_file


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--export", type=Path)
    args = parser.parse_args()
    records = sources()
    for row in pins():
        notice = check(row, records)
        if args.export:
            folder = args.export / "upstream"
            folder.mkdir(parents=True, exist_ok=True)
            path = folder / (row["sha256"] + ".txt")
            if not path.exists():
                with path.open("xb") as file:
                    file.write(notice)
            if path.read_bytes() != notice:
                raise ValueError(path)
