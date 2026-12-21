"""Validate distribution names, sizes and platform coverage before publication."""
import argparse
from hashlib import sha256
import json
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


def verify(directory, platform=None):
    config = json.loads((ROOT / "tauri.conf.json").read_text(encoding="utf-8"))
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
    if not platform:
        template = (ROOT / "packaging/arch/PKGBUILD.in").read_text(encoding="utf-8")
        expected_recipe = template.replace("@VERSION@", config["version"])
        for arch in ("amd64", "arm64"):
            digest = sha256((directory / (prefix + arch + ".deb")).read_bytes()).hexdigest()
            expected_recipe = expected_recipe.replace(f"@{arch.upper()}@", digest)
        if (directory / (prefix + "PKGBUILD")).read_bytes() != expected_recipe.encode():
            raise ValueError("PKGBUILD does not match the published DEBs and template")
    for file in directory.iterdir():
        if file.is_symlink() or not file.is_file() or file.stat().st_size == 0:
            raise ValueError(f"Invalid asset {file}")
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
    print(f"Verified {len(expected)} distribution names and non-empty files")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("directory", type=Path)
    parser.add_argument("--platform", choices=SUFFIXES)
    args = parser.parse_args()
    verify(args.directory, args.platform)
