"""Normalize timestamps in fresh, unsigned MakeAppx output and check block hashes."""
import argparse
import base64
import hashlib
import io
from pathlib import Path
import struct
import xml.etree.ElementTree as ET
import zipfile

FILES = {"Assets/Square44x44Logo.png", "Assets/Square150x150Logo.png",
         "Assets/StoreLogo.png", "CheKakDroidTrim.exe", "AppxManifest.xml"}
BLOCK_NS = "{http://schemas.microsoft.com/appx/2010/blockmap}"


def check(z):
    if (len(z.namelist()) != len(FILES) + 2 or
            set(z.namelist()) != FILES | {"[Content_Types].xml", "AppxBlockMap.xml"}):
        raise ValueError("Expected a fresh unsigned application package")
    if z.testzip() is not None:
        raise ValueError("Invalid ZIP content")
    root = ET.fromstring(z.read("AppxBlockMap.xml"))
    if root.get("HashMethod") != "http://www.w3.org/2001/04/xmlenc#sha256":
        raise ValueError("Expected a SHA-256 block map")
    remaining = FILES.copy()
    count = 0
    for entry in root.findall(BLOCK_NS + "File"):
        name = entry.attrib["Name"].replace("\\", "/")
        remaining.remove(name)
        if int(entry.attrib["Size"]) != z.getinfo(name).file_size:
            raise ValueError(f"Size mismatch for {name}")
        with z.open(name) as stream:
            for block in entry.findall(BLOCK_NS + "Block"):
                chunk = stream.read(65536)
                digest = base64.b64decode(block.attrib["Hash"], validate=True)
                if not chunk or hashlib.sha256(chunk).digest() != digest:
                    raise ValueError(f"Invalid block hash for {name}")
                count += 1
            if stream.read(1):
                raise ValueError(f"Missing block for {name}")
    if remaining:
        raise ValueError(f"Unmapped files {remaining}")
    return count


def normalize(data):
    # Keep local header lengths, compressed block boundaries and ZIP64 offsets.
    # Only the two DOS time/date fields per entry change to 1980-01-01 00:00.
    buffer = bytearray(data)
    stamp = struct.pack("<HH", 0, 33)
    with zipfile.ZipFile(io.BytesIO(data)) as archive:
        check(archive)
        central = archive.start_dir
        for record in archive.infolist():
            local = record.header_offset
            if (buffer[local:local + 4] != b"PK\x03\x04" or
                    buffer[central:central + 4] != b"PK\x01\x02"):
                raise ValueError("Invalid ZIP header")
            buffer[local + 10:local + 14] = stamp
            buffer[central + 12:central + 16] = stamp
            central += 46 + sum(struct.unpack_from("<HHH", buffer, central + 28))
    with zipfile.ZipFile(io.BytesIO(buffer)) as archive:
        blocks = check(archive)
        if any(f.date_time != (1980, 1, 1, 0, 0, 0) for f in archive.infolist()):
            raise ValueError("Timestamp normalization failed")
        print(f"Verified {blocks} MSIX blocks across {len(FILES)} files")
    return buffer


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("package", type=Path)
    path = parser.parse_args().package
    if not path.name.endswith("-unsigned.msix"):
        parser.error("Expected an unsigned build")
    path.write_bytes(normalize(path.read_bytes()))
