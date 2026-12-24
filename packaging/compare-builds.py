"""Compare verified distribution directories without executing or extracting packages."""
import argparse
import hashlib
import io
import json
from pathlib import Path
import runpy
import struct
import tarfile
import zipfile


def digest(data):
    return hashlib.sha256(data).hexdigest()


def pe_sections(data):
    start, = struct.unpack_from("<I", data, 60)
    if data[start:start+4] != b"PE\0\0":
        raise ValueError("Missing PE signature")
    count, = struct.unpack_from("<H", data, start + 6)
    size, = struct.unpack_from("<H", data, start + 20)
    table = start + 24 + size
    if not 0 < count <= 96 or table + count * 40 > len(data):
        raise ValueError("Invalid PE table")
    sections = {"headers": digest(data[:table+count*40])}
    for i in range(count):
        raw, length, offset = struct.unpack_from("<8s8xII", data, table + i*40)
        name = raw.rstrip(b"\0").decode("ascii")
        if not name or name in sections or offset + length > len(data):
            raise ValueError("Invalid PE section")
        sections[name] = digest(data[offset:offset+length])
    return sections


def deb_files(data):
    if not data.startswith(b"!<arch>\n"):
        raise ValueError("Invalid DEB container")
    pos = 8
    while pos < len(data):
        header = data[pos:pos+60]
        if header[58:] != b"`\n":
            raise ValueError("Invalid ar header")
        size = int(header[48:58])
        pos += 60
        if not 0 <= size <= len(data) - pos:
            raise ValueError("Invalid DEB member size")
        if header.startswith(b"data.tar."):
            with tarfile.open(fileobj=io.BytesIO(data[pos:pos+size]), mode="r|*") as archive:
                files = {}
                budget = 256 << 20
                for item in archive:
                    if not item.isfile():
                        continue
                    if item.name in files or not 0 <= item.size <= budget:
                        raise ValueError("Invalid data archive")
                    budget -= item.size
                    files[item.name] = digest(archive.extractfile(item).read())
                if not files:
                    raise ValueError("Empty data archive")
                return files
        pos += size + size % 2
    raise ValueError("Missing DEB data")


def msix_files(data):
    with zipfile.ZipFile(io.BytesIO(data)) as archive:
        if len(set(archive.namelist())) != len(archive.infolist()) or sum(
                x.file_size for x in archive.infolist()) > 256 << 20:
            raise ValueError("Invalid MSIX members")
        return {name: digest(archive.read(name)) for name in archive.namelist()}


def compare(left, right):
    if left.samefile(right):
        raise ValueError("Expected distinct builds")
    names = {p.name for p in left.iterdir()}
    if not names or names != {p.name for p in right.iterdir()}:
        raise ValueError("Different or absent file sets")
    result = {"identical": [], "different": {}}
    for name in sorted(names):
        a, b = ((directory / name).read_bytes() for directory in (left, right))
        if a == b:
            result["identical"].append(name)
            continue
        detail = {"bytes": [len(a), len(b)], "sha256": [digest(a), digest(b)]}
        for suffix, key, read in [
            ("-portable.exe", "peSections", pe_sections),
            (".msix", "zipEntries", msix_files),
            (".deb", "regularDataFiles", deb_files),
        ]:
            if name.endswith(suffix):
                x, y = read(a), read(b)
                detail[key] = sorted(k for k in x.keys() | y.keys() if x.get(k) != y.get(k))
        result["different"][name] = detail
    return result


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("left", type=Path)
    parser.add_argument("right", type=Path)
    parser.add_argument("--commit", help="Full source commit for distribution checks")
    parser.add_argument("--require-identical", action="store_true")
    args = parser.parse_args()
    verify = runpy.run_path(str(Path(__file__).with_name("verify-assets.py")))["verify"]
    import contextlib
    import sys
    with contextlib.redirect_stdout(sys.stderr):
        for folder in (args.left, args.right):
            verify(folder, commit=args.commit)
    report = compare(args.left, args.right)
    print(json.dumps(report, indent=2))
    if args.require_identical and report["different"]:
        sys.exit(1)
