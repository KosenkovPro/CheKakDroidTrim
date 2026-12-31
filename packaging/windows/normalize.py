"""Canonicalize unsigned WiX 3 single-file installers before extraction and testing."""
from datetime import datetime, timezone
from hashlib import sha256
import os
from pathlib import Path
import re
import struct
import sys
import uuid

import olefile


def normalize(path, epoch):
    dt = datetime.fromtimestamp(epoch, timezone.utc)
    timestamp = struct.pack("<HH", (dt.year-1980)*512 + dt.month*32 + dt.day,
                            dt.hour*2048 + dt.minute*32 + dt.second//2)
    filetime = struct.pack("<Q", (epoch + 11644473600)*10000000)
    guid = rb"\{[0-9A-F]{8}-(?:[0-9A-F]{4}-){3}[0-9A-F]{12}\}"
    with olefile.OleFileIO(str(path), write_mode=True) as db:
        if any("Signature" in k[-1] for k in db.listdir()):
            raise ValueError("signed installer")
        root_time = struct.pack("<Q", db.root.modifyTime)
        summary = "\x05SummaryInformation"
        info = db.openstream(summary).read()
        section = struct.unpack_from("<I", info, 44)[0]
        count = struct.unpack_from("<I", info, section+4)[0]
        props = dict(struct.iter_unpack("<II", info[section+8:section+8+8*count]))
        for key in (12, 13):
            pos = section + props[key]
            if struct.unpack_from("<I", info, pos)[0] != 64:
                raise ValueError("expected FILETIME")
            info = info[:pos+4] + filetime + info[pos+12:]
        changed = []
        digest = sha256(path.name.encode())
        for key in db.listdir():
            data = db.openstream(key).read()
            if key == [summary]:
                continue
            if data.startswith(b"MSCF"):
                offset, = struct.unpack_from("<I", data, 16)
                if data[28:30] != b"\x01\x00" or data[offset+16:offset+21] != b"Path\0":
                    raise ValueError("unexpected cabinet")
                data = data[:offset+10] + timestamp + data[offset+14:]
                db.write_stream(key, data)
                changed.append("cab")
            elif re.search(b"ProductCode"+guid, data):
                # Product identity is scoped to the release, architecture and LCID.
                product = uuid.uuid5(uuid.NAMESPACE_URL, "store.chekak.droidtrim/"+path.name)
                data, n = re.subn(b"ProductCode"+guid, b"ProductCode" + ("{%s}" % product).upper().encode(), data)
                if n != 1:
                    raise ValueError("ambiguous ProductCode")
                db.write_stream(key, data)
                changed.append("product")
            digest.update(sha256(data).digest())
        if sorted(changed) != ["cab", "product"]:
            raise ValueError("missing package streams")
        package = uuid.uuid5(uuid.NAMESPACE_URL, digest.hexdigest())
        info, n = re.subn(guid, ("{%s}" % package).upper().encode(), info)
        if n != 1:
            raise ValueError("unexpected package code")
        db.write_stream(summary, info)
    raw = path.read_bytes()
    offset = raw.index("Root Entry\0".encode("utf-16le")) + 108
    if raw[offset:offset+8] != root_time:
        raise ValueError("unexpected CFB root")
    path.write_bytes(raw[:offset]+filetime+raw[offset+8:])


if __name__ == "__main__":
    for arg in sys.argv[1:]:
        normalize(Path(arg), int(os.environ["SOURCE_DATE_EPOCH"]))
