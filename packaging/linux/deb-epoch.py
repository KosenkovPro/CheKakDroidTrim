"""Set source timestamps in fresh, unsigned Tauri DEBs before testing and attestation."""
import gzip
import io
import os
from pathlib import Path
import sys
import tarfile


def tar_gz(payload, epoch):
    # Only the simple regular files and directories of our Tauri bundle are allowed.
    # Do not unpack paths or rewrite file data, permissions, names or ownership.
    with gzip.GzipFile(fileobj=io.BytesIO(payload)) as stream:
        raw = bytearray(stream.read((128 << 20) + 1))
    if len(raw) > 128 << 20 or len(raw) % 512:
        raise ValueError("Invalid tar size")
    end = 0
    with tarfile.open(fileobj=io.BytesIO(raw), mode="r:") as archive:
        for item in archive:
            pos = item.offset
            if (pos != end or item.offset_data != pos + 512 or item.size < 0
                    or item.type not in (tarfile.REGTYPE, tarfile.DIRTYPE)):
                raise ValueError("Unexpected tar entry")
            end = item.offset_data + (item.size + 511) // 512 * 512
            raw[pos+136:pos+148] = f"{epoch:011o}\0".encode()
            raw[pos+148:pos+156] = b" " * 8
            checksum = sum(raw[pos:pos+512])
            raw[pos+148:pos+156] = f"{checksum:06o}\0 ".encode()
    if not end or end + 1024 > len(raw) or any(raw[end:]):
        raise ValueError("Invalid tar trailer")
    out = io.BytesIO()
    with gzip.GzipFile(fileobj=out, mode="wb", mtime=0, compresslevel=9) as stream:
        stream.write(raw)
    return out.getvalue()


def normalize(data, epoch):
    if not 0 < epoch < 8**11 or not data.startswith(b"!<arch>\n"):
        raise ValueError("Bad timestamp or container")
    result = bytearray(data[:8])
    pos = 8
    for name in (b"debian-binary", b"control.tar.gz", b"data.tar.gz"):
        header = bytearray(data[pos:pos+60])
        if header[:16].strip() != name or header[58:] != b"`\n":
            raise ValueError("Unexpected DEB member")
        size = int(header[48:58])
        pos += 60
        if not 0 < size <= len(data) - pos:
            raise ValueError("Invalid member size")
        payload = data[pos:pos+size]
        pos += size + size % 2
        if name == b"debian-binary":
            if payload != b"2.0\n":
                raise ValueError("Unsupported DEB version")
        else:
            payload = tar_gz(payload, epoch)
        header[16:28] = str(epoch).encode().ljust(12)
        header[48:58] = str(len(payload)).encode().ljust(10)
        result.extend(header + payload)
        if len(payload) % 2:
            result.extend(b"\n")
    if pos != len(data):
        raise ValueError("Unexpected trailing data")
    return bytes(result)


if __name__ == "__main__":
    source, destination = map(Path, sys.argv[1:])
    epoch = int(os.environ["SOURCE_DATE_EPOCH"])
    normalized = normalize(source.read_bytes(), epoch)
    if normalize(normalized, epoch) != normalized:
        raise RuntimeError("Normalization was not idempotent")
    with destination.open("xb") as output:
        output.write(normalized)
