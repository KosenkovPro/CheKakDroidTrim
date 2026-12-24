"""Validate distribution names, sizes and platform coverage before publication."""
import argparse
from hashlib import sha256
import json
import re
import runpy
import subprocess
import shutil
import tomllib
import xml.etree.ElementTree as ET
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SUFFIXES = {
    "windows-x64": ["x64-setup.exe", "x64-portable.exe", "x64_en-US.msi", "x64_ru-RU.msi", "x64-unsigned.msix"],
    "windows-arm64": ["arm64-setup.exe", "arm64-portable.exe", "arm64_en-US.msi", "arm64_ru-RU.msi", "arm64-unsigned.msix"],
    "linux-x64": ["amd64.deb", "amd64.AppImage", "x86_64.rpm", "amd64.flatpak"],
    "linux-arm64": ["arm64.deb", "arm64.AppImage", "aarch64.rpm", "arm64.flatpak"],
    "macos-x64": ["x64.dmg"],
    "macos-arm64": ["aarch64.dmg"],
}


TARGETS = {
    "x86_64-pc-windows-msvc": "windows-x64",
    "aarch64-pc-windows-msvc": "windows-arm64",
    "x86_64-unknown-linux-gnu": "linux-x64",
    "aarch64-unknown-linux-gnu": "linux-arm64",
    "x86_64-apple-darwin": "macos-x64",
    "aarch64-apple-darwin": "macos-arm64",
}


def collect(source, destination, prefix):
    """Keep provenance until every target and filename has been accounted for."""
    layout = {target: {prefix + s for s in [*SUFFIXES[platform], target + ".cdx.json"]}
              for target, platform in TARGETS.items()}
    layout["arch-recipe"] = {prefix + "PKGBUILD"}
    if {p.name for p in source.iterdir()} != layout.keys():
        raise ValueError("Unexpected set of Actions artifacts")
    files = {}
    for target, names in layout.items():
        folder = source / target
        if folder.is_symlink() or not folder.is_dir() or {p.name for p in folder.iterdir()} != names:
            raise ValueError(f"Wrong artifact inventory for {target}")
        for name in names:
            path = folder / name
            if name in files or path.is_symlink() or not path.is_file():
                raise ValueError(f"Invalid artifact member {name}")
            files[name] = path
    destination.mkdir()
    for name, path in files.items():
        with path.open("rb") as src, (destination / name).open("xb") as dst:
            shutil.copyfileobj(src, dst)


def verify_binary(path, config):
    with path.open("rb") as stream:
        header = stream.read(80)
        if path.suffix == ".exe":
            offset = int.from_bytes(header[60:64], "little")
            stream.seek(offset)
            pe = stream.read(6)
            if header[:2] != b"MZ" or offset < 64 or pe[:4] != b"PE\0\0" or len(pe) != 6:
                raise ValueError(f"Invalid Windows executable {path}")
            if path.name.endswith("-portable.exe"):
                cpu = 0xaa64 if path.name.endswith("arm64-portable.exe") else 0x8664
                if int.from_bytes(pe[4:], "little") != cpu:
                    raise ValueError(f"Wrong PE architecture {path}")
        if path.suffix == ".AppImage":
            cpu = 183 if path.name.endswith("arm64.AppImage") else 62
            if (header[:6] != b"\x7fELF\x02\x01" or header[8:11] != b"AI\x02"
                    or int.from_bytes(header[18:20], "little") != cpu):
                raise ValueError(f"Invalid AppImage architecture or header {path}")
        if path.suffix == ".dmg":
            if path.stat().st_size < 512:
                raise ValueError(f"Truncated DMG {path}")
            stream.seek(-512, 2)
            if stream.read(4) != b"koly":
                raise ValueError(f"Invalid DMG trailer {path}")
        signatures = {".msi": b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1", ".rpm": b"\xed\xab\xee\xdb",
                      ".deb": b"!<arch>\ndebian-binary", ".flatpak": b"flatpak\0"}
        if path.suffix in signatures and not header.startswith(signatures[path.suffix]):
            raise ValueError(f"Invalid file signature {path}")
    if path.suffix == ".msix":
        cpu = "arm64" if path.name.endswith("arm64-unsigned.msix") else "x64"
        portable = path.with_name(path.name.replace("unsigned.msix", "portable.exe"))
        with zipfile.ZipFile(path) as archive:
            if sum(item.file_size for item in archive.infolist()) > 512 << 20:
                raise ValueError(f"Oversize MSIX {path}")
            runpy.run_path(str(ROOT / "packaging/windows/msix.py"))["check"](archive)
            manifest = ET.fromstring(archive.read("AppxManifest.xml"))
            identity, = manifest.findall("{http://schemas.microsoft.com/appx/manifest/foundation/windows10}Identity")
            if (identity.get("ProcessorArchitecture") != cpu or identity.get("Name") != config["identifier"]
                    or identity.get("Version") != config["version"] + ".0"
                    or archive.read(config["productName"] + ".exe") != portable.read_bytes()):
                raise ValueError(f"MSIX identity or portable payload mismatch {path}")


def verify_lock(document, lock):
    properties = document["metadata"]["properties"]
    digests = [p["value"] for p in properties if p["name"] == "cargo:lock-sha256"]
    if digests != [sha256(lock.replace(b"\r\n", b"\n")).hexdigest()]:
        raise ValueError("SBOM Cargo.lock mismatch")
    packages = tomllib.loads(lock.decode())["package"]
    locked = {(p["name"], p["version"]): p for p in packages}
    if len(locked) != len(packages):
        raise ValueError("Ambiguous Cargo.lock coordinates")
    app = document["metadata"]["component"]
    for component in [app, *document["components"]]:
        name, version = component["name"], component["version"]
        package = locked.get((name, version))
        if not package:
            raise ValueError(f"Unknown locked package {name}")
        if "source" in package:
            ref = f"pkg:cargo/{name}@{version.replace('+', '%2B')}"
            if component.get("purl") != ref or component.get("hashes") != [
                    {"alg": "SHA-256", "content": package["checksum"]}]:
                raise ValueError(f"Incorrect locked checksum or purl for {name}")
        else:
            ref = f"workspace:{name}@{version}"
        if component["bom-ref"] != ref:
            raise ValueError(f"Wrong component reference for {name}")
    edges = {e["ref"]: e["dependsOn"] for e in document["dependencies"]}
    reached, pending = set(), [app["bom-ref"]]
    while pending:
        key = pending.pop()
        if key not in reached:
            reached.add(key)
            pending.extend(edges[key])
    if reached != edges.keys():
        raise ValueError("Disconnected SBOM graph")


def source_bytes(name, commit):
    if commit is None:
        return (ROOT / name).read_bytes()
    if not re.fullmatch("[0-9a-f]{40}", commit):
        raise ValueError("Expected a complete source commit")
    return subprocess.check_output(["git", "cat-file", "blob", f"{commit}:{name}"], cwd=ROOT)


def verify(directory, platform=None, commit=None):
    config = json.loads(source_bytes("tauri.conf.json", commit))
    prefix = f"{config['productName']}_{config['version']}_"
    expected = {prefix + suffix for key, items in SUFFIXES.items()
                if not platform or platform == key for suffix in items}
    if not platform:
        expected.add(prefix + "PKGBUILD")
        for triple in ("pc-windows-msvc", "apple-darwin", "unknown-linux-gnu"):
            for cpu in ("x86_64", "aarch64"):
                expected.add(f"{prefix}{cpu}-{triple}.cdx.json")
    actual = {file.name for file in directory.iterdir()}
    if expected != actual:
        raise ValueError(f"Missing {sorted(expected - actual)}, unexpected {sorted(actual - expected)}")
    for file in directory.iterdir():
        if file.is_symlink() or not file.is_file() or not 0 < file.stat().st_size <= 512 << 20:
            raise ValueError(f"Invalid asset {file}")
    if not platform:
        template = source_bytes("packaging/arch/PKGBUILD.in", commit).decode().replace("\r\n", "\n")
        lock = source_bytes("Cargo.lock", commit)
        expected_recipe = template.replace("@VERSION@", config["version"])
        for arch in ("amd64", "arm64"):
            digest = sha256((directory / (prefix + arch + ".deb")).read_bytes()).hexdigest()
            expected_recipe = expected_recipe.replace(f"@{arch.upper()}@", digest)
        if (directory / (prefix + "PKGBUILD")).read_bytes() != expected_recipe.encode():
            raise ValueError("PKGBUILD does not match the published DEBs and template")
    for file in directory.iterdir():
        verify_binary(file, config)
        if file.name.endswith(".cdx.json"):
            document = json.loads(file.read_bytes())
            app = document["metadata"]["component"]
            properties = {p["name"]: p["value"] for p in document["metadata"]["properties"]}
            refs = {app["bom-ref"]} | {c["bom-ref"] for c in document["components"]}
            edges = document["dependencies"]
            if (document["bomFormat"] != "CycloneDX" or document["specVersion"] != "1.6"
                    or app["name"] != config["productName"] or app["version"] != config["version"]
                    or file.name != prefix + properties["cargo:target"] + ".cdx.json"
                    or len(refs) != 1 + len(document["components"]) or len(refs) < 2
                    or len(edges) != len(refs) or refs != {e["ref"] for e in edges}
                    or any(set(edge["dependsOn"]) - refs for edge in edges)):
                raise ValueError(f"Inconsistent SBOM {file}")
            verify_lock(document, lock)
    print(f"Verified {len(expected)} distribution files")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("directory", type=Path)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--platform", choices=SUFFIXES)
    mode.add_argument("--commit", help="Check against the exact published source tree in local Git")
    mode.add_argument("--artifacts", type=Path, help="Collect per-target Actions folders into a new directory")
    args = parser.parse_args()
    if args.artifacts:
        cfg = json.loads((ROOT / "tauri.conf.json").read_bytes())
        collect(args.artifacts, args.directory, f"{cfg['productName']}_{cfg['version']}_")
    verify(args.directory, args.platform, args.commit)
