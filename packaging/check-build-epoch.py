"""Audit rust-embed translation dates in our pinned 64-bit release builds."""
from hashlib import sha256
import os
from pathlib import Path
import struct
import sys
import tomllib


def check(binary, epoch, locales):
    # Rust 1.101.0, rust-embed 8.14.0 on the supported little-endian 64-bit targets:
    # created and last_modified are Option<u64> fields adjacent to the file hash.
    stamp = struct.pack("<4Q", 1, epoch, 1, epoch)
    if not locales:
        raise ValueError("No embedded translations found in the package source")
    for language, data in locales.items():
        key = sha256(data).digest()
        if binary.count(key) != 1 or stamp + key not in binary:
            raise ValueError(f"Stale or unknown embedded translation metadata for {language}")
    print(f"PASS {len(locales)} embedded translation timestamps at {epoch}")


if __name__ == "__main__":
    root = Path(__file__).resolve().parents[1]
    lock = tomllib.loads((root / "Cargo.lock").read_text(encoding="utf-8"))
    version, = (p["version"] for p in lock["package"] if p["name"] == "age")
    registry = Path(os.environ.get("CARGO_HOME") or Path.home() / ".cargo") / "registry/src"
    folder, = registry.glob(f"index.crates.io-*/age-{version}/i18n")
    check(Path(sys.argv[1]).read_bytes(), int(os.environ["SOURCE_DATE_EPOCH"]),
          {p.parent.name: p.read_bytes() for p in folder.glob("*/age.ftl")})
