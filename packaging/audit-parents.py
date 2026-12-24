"""Resolve the parent metadata of pinned DEX tools without invoking Maven."""
import argparse
import json
from pathlib import Path
import re
import runpy
import urllib.request
import xml.etree.ElementTree as ET

audit = runpy.run_path(str(Path(__file__).with_name("audit-dex.py")))
REPORT = audit["REPORT"].with_name("DEX-PARENTS.json")


def url_for(coordinates):
    parts = coordinates.split(":")
    if len(parts) != 3 or any(not re.fullmatch(r"[A-Za-z0-9_][A-Za-z0-9_.+-]*", field)
                              or ".." in field or field.endswith(".") for field in parts):
        raise ValueError(f"Invalid parent coordinates {coordinates!r}")
    group, artifact, version = parts
    return (f"https://repo.maven.apache.org/maven2/{group.replace('.', '/')}/"
            f"{artifact}/{version}/{artifact}-{version}.pom")


def fetch(url):
    with urllib.request.urlopen(url, timeout=30) as response:
        if response.url != url:
            raise ValueError("Unexpected repository redirect")
        data = response.read(2**20 + 1)
    if len(data) > 2**20:
        raise ValueError("Parent POM too large")
    return data


def inspect(parents, read=fetch):
    result = {}

    def visit(name, chain):
        if name in chain or len(chain) >= 12:
            raise ValueError(f"Invalid parent chain {chain + [name]}")
        if name in result:
            return
        url = url_for(name)
        raw = read(url)
        tree = ET.fromstring(raw)
        gav = []
        for field in ("groupId", "artifactId", "version"):
            value = tree.findtext("{*}" + field)
            if not value and field != "artifactId":
                value = tree.findtext("{*}parent/{*}" + field)
            gav.append((value or "").strip())
        if ":".join(gav) != name:
            raise ValueError(f"Wrong project at {url}: {gav}")
        row = dict(url=url, **audit["pom_metadata"](raw))
        if "parent" in row:
            visit(row["parent"], chain + [name])
        result[name] = row

    for parent in sorted(parents):
        visit(parent, [])
    return dict(sorted(result.items()))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--write", action="store_true")
    args = parser.parse_args()
    files = json.loads(audit["REPORT"].read_text(encoding="utf-8"))["classpath"]
    parents = {item["parent"] for jar in files for item in jar["maven"] if "parent" in item}
    report = inspect(parents)
    if args.write:
        REPORT.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n",
                          encoding="utf-8", newline="\n")
    elif report != json.loads(REPORT.read_text(encoding="utf-8")):
        raise SystemExit("Parent metadata changed. Review before --write.")
    print(len(parents), "direct parents,", len(report), "total")
