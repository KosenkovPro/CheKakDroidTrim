"""Build a read-only UDIF with a deterministic Rock Ridge filesystem."""
import hashlib
import io
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import time

import pycdlib


def filesystem(app, dst):
    epoch = int(os.environ["SOURCE_DATE_EPOCH"])
    # pycdlib also stamps generated directory records and volume descriptors.
    os.environ["TZ"] = "UTC"
    time.tzset()
    time.time = lambda: epoch
    iso = pycdlib.PyCdlib()
    iso.new(interchange_level=3, rock_ridge="1.09", vol_ident="CHEKAKDROIDTRIM")
    paths = {app.parent: ""}
    for i, src in enumerate([app, *sorted(app.rglob("*"))]):
        name = paths[src.parent] + f"/ITEM{i:04}"
        if src.is_symlink():
            raise ValueError(f"Unexpected link {src}")
        if src.is_dir():
            paths[src] = name
            iso.add_directory(iso_path=name, rr_name=src.name, file_mode=0o40755)
        else:
            data = src.read_bytes()
            mode = 0o100755 if os.access(src, os.X_OK) else 0o100644
            iso.add_fp(io.BytesIO(data), len(data), iso_path=name+";1",
                       rr_name=src.name, file_mode=mode)
    iso.add_symlink(symlink_path="/APPLICATIONS.;1", rr_symlink_name="Applications",
                    rr_path="/Applications")
    iso.write(str(dst))
    iso.close()


if __name__ == "__main__":
    app, dst = map(Path, sys.argv[1:])
    if not (app/"Contents/MacOS/CheKakDroidTrim").is_file():
        raise ValueError("Missing Mac executable")
    with tempfile.TemporaryDirectory() as work:
        source = Path(work)/"image.iso"
        filesystem(app, source)
        subprocess.run(["hdiutil", "convert", str(source), "-format", "UDZO",
                        "-o", str(dst)], check=True)
        data = bytearray(dst.read_bytes())
        if data[-512:-508] != b"koly":
            raise ValueError("Missing UDIF footer")
        # UDIF segment ID (offset 64) is outside the data and block checksums.
        data[-448:-432] = hashlib.sha256(source.read_bytes()).digest()[:16]
        dst.write_bytes(data)
