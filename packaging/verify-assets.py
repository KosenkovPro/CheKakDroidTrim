"""Validate distribution names, sizes and platform coverage before publication."""
import argparse
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SUFFIXES = {
    "windows-x64": ["x64-setup.exe", "x64-portable.exe", "x64_en-US.msi", "x64_ru-RU.msi", "x64-unsigned.msix"],
    "windows-arm64": ["arm64-setup.exe", "arm64-portable.exe", "arm64_en-US.msi", "arm64_ru-RU.msi", "arm64-unsigned.msix"],
    "linux-x64": ["amd64.deb", "amd64.AppImage"],
    "linux-arm64": ["arm64.deb"],
    "macos-x64": ["x64.dmg"],
    "macos-arm64": ["aarch64.dmg"],
}


def verify(directory, platform=None):
    config = json.loads((ROOT / "tauri.conf.json").read_text(encoding="utf-8"))
    prefix = f"{config['productName']}_{config['version']}_"
    expected = {prefix + suffix for key, items in SUFFIXES.items()
                if not platform or platform == key for suffix in items}
    actual = {file.name for file in directory.iterdir()}
    if expected != actual:
        raise ValueError(f"Missing {sorted(expected - actual)}, unexpected {sorted(actual - expected)}")
    for file in directory.iterdir():
        if file.is_symlink() or not file.is_file() or file.stat().st_size == 0:
            raise ValueError(f"Invalid asset {file}")
    print(f"Verified {len(expected)} distribution names and non-empty files")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("directory", type=Path)
    parser.add_argument("--platform", choices=SUFFIXES)
    args = parser.parse_args()
    verify(args.directory, args.platform)
