"""Repack only unsigned Tauri RPMs with fixed header and newc file dates."""
import gzip
import hashlib
import io
import os
from pathlib import Path
import struct
import sys


def header(data, start):
    if data[start:start+8] != b"\x8e\xad\xe8\x01\0\0\0\0":
        raise ValueError("Unexpected RPM header")
    count, size = struct.unpack_from(">II", data, start + 8)
    base = start + 16 + count * 16
    if not 0 < count <= 512 or base + size > len(data):
        raise ValueError("Invalid header extent")
    fields = {}
    for tag, kind, offset, n in struct.iter_unpack(">4I", data[start+16:base]):
        if offset >= size or tag in fields:
            raise ValueError("Unexpected RPM field")
        fields[tag] = (base + offset, kind, n)
    return fields, base + size


def normalize(data, epoch):
    if not 0 < epoch < 2**31 or data[:4] != b"\xed\xab\xee\xdb":
        raise ValueError("Invalid RPM or epoch")
    sig, end = header(data, 96)
    if set(sig) != {62, 269, 273, 1000, 1008}:
        raise ValueError("Expected unsigned digest-only RPM")
    start = (end + 7) & ~7
    hdr, pos = header(data, start)
    out = bytearray(data[:pos])

    def field(table, tag, kind, n, length):
        offset, actual, count = table[tag]
        bound = start if table is sig else pos
        if actual != kind or n != count or offset + length > bound:
            raise ValueError(f"Bad metadata for {tag}")
        return offset

    def checksum(table, tag, old, new, algorithm=hashlib.sha256):
        def encode(value):
            return algorithm(value).hexdigest().encode() + b"\0"
        expected = encode(old)
        off = field(table, tag, 6 if table is sig else 8, 1, len(expected))
        if data[off:off+len(expected)] != expected:
            raise ValueError(f"Input digest mismatch {tag}")
        out[off:off+len(expected)] = encode(new)

    if data[field(hdr, 5093, 4, 1, 4):][:4] != struct.pack(">I", 8):
        raise ValueError("Expected SHA-256 payload")
    with gzip.GzipFile(fileobj=io.BytesIO(data[pos:])) as stream:
        raw = stream.read((128 << 20) + 1)
    if len(raw) > 128 << 20:
        raise ValueError("Payload too large")
    fixed = bytearray(raw)
    i = files = 0
    while True:
        if raw[i:i+6] != b"070701" or i+110 > len(raw):
            raise ValueError("Expected newc")
        length = int(raw[i+54:i+62], 16)
        n = int(raw[i+94:i+102], 16)
        end = i+110+n
        if length < 0 or n < 2 or end > len(raw) or raw[end-1]:
            raise ValueError("Bad newc entry")
        if raw[i+110:end-1] == b"TRAILER!!!":
            if length or any(raw[end:]):
                raise ValueError("Unexpected trailing content")
            break
        fixed[i+46:i+54] = f"{epoch:08x}".encode()
        files += 1
        i = (((end+3) & ~3) + length + 3) & ~3
    if files == 0:
        raise ValueError("Empty payload")
    for tag, n in [(1006, 1), (1034, files)]:
        off = field(hdr, tag, 4, n, 4*n)
        out[off:off+4*n] = struct.pack(">I", epoch) * n
    packed = gzip.compress(fixed, compresslevel=9, mtime=0)
    checksum(hdr, 5097, raw, fixed)
    checksum(hdr, 5092, data[pos:], packed)
    checksum(sig, 269, data[start:pos], out[start:], hashlib.sha1)
    checksum(sig, 273, data[start:pos], out[start:])
    off = field(sig, 1000, 4, 1, 4)
    if struct.unpack_from(">I", data, off)[0] != len(data)-start:
        raise ValueError("Unexpected RPM size")
    struct.pack_into(">I", out, off, len(out)+len(packed)-start)
    return bytes(out) + packed


if __name__ == "__main__":
    epoch = int(os.environ["SOURCE_DATE_EPOCH"])
    result = normalize(Path(sys.argv[1]).read_bytes(), epoch)
    if normalize(result, epoch) != result:
        raise ValueError("Unstable normalization")
    Path(sys.argv[2]).write_bytes(result)
