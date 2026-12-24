"""Check that timestamp normalization preserves file contents and metadata."""
from io import BytesIO
from pathlib import Path
import runpy
import tarfile
import unittest

normalize = runpy.run_path(str(Path(__file__).with_name("deb-epoch.py")))["normalize"]


def archive(epoch, kind=tarfile.REGTYPE):
    out = BytesIO()
    with tarfile.open(fileobj=out, mode="w:gz", format=tarfile.GNU_FORMAT) as tar:
        for name, flag, payload in [("usr", tarfile.DIRTYPE, b""), ("usr/trim", kind, b"example")]:
            item = tarfile.TarInfo(name)
            item.type, item.mode, item.uid, item.gid = flag, 0o755, 10, 11
            item.mtime, item.size = epoch, len(payload)
            tar.addfile(item, BytesIO(payload))
    return out.getvalue()


def package(epoch, kind=tarfile.REGTYPE):
    result = b"!<arch>\n"
    tar = archive(epoch, kind)
    for name, payload in [("debian-binary", b"2.0\n"), ("control.tar.gz", tar), ("data.tar.gz", tar)]:
        result += f"{name:<16}{epoch:<12}{0:<6}{0:<6}{100644:<8}{len(payload):<10}`\n".encode()
        result += payload + b"\n" * (len(payload) % 2)
    return result


class Epoch(unittest.TestCase):
    def test_metadata_and_bytes(self):
        data = normalize(package(55), 42)
        self.assertEqual(normalize(package(88), 42), data)
        self.assertEqual(normalize(data, 42), data)
        pos = 8
        for index in range(3):
            self.assertEqual(int(data[pos+16:pos+28]), 42)
            length = int(data[pos+48:pos+58])
            pos += 60
            if index:
                with tarfile.open(fileobj=BytesIO(data[pos:pos+length])) as tar:
                    for member in tar:
                        self.assertEqual((member.uid, member.gid, member.mode, member.mtime), (10, 11, 0o755, 42))
                    self.assertEqual(tar.extractfile("usr/trim").read(), b"example")
            pos += length + length % 2
        self.assertEqual(pos, len(data))

    def test_refuse_unknown_layout_or_bad_epoch(self):
        data = package(55)
        for payload, epoch in [(data, -1), (data, 8**11), (data[:-2], 42), (data + b"signed", 42),
                               (package(55, tarfile.SYMTYPE), 42), (data.replace(b"2.0\n", b"3.0\n"), 42)]:
            with self.assertRaises(ValueError):
                normalize(payload, epoch)


if __name__ == "__main__":
    unittest.main()
