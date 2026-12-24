"""Regression tests for the release comparison diagnostics."""
import io
from pathlib import Path
import runpy
import struct
import tarfile
import tempfile
import unittest
import zipfile

compare = runpy.run_path(str(Path(__file__).with_name("compare-builds.py")))["compare"]


def portable(payload):
    data = bytearray(128)
    struct.pack_into("<I", data, 60, 64)
    struct.pack_into("<4s2xH", data, 64, b"PE\0\0", 1)
    struct.pack_into("<8s8xII", data, 88, b".text", len(payload), 128)
    return bytes(data) + payload


def deb(payload, timestamp):
    data = io.BytesIO()
    with tarfile.open(fileobj=data, mode="w:gz") as archive:
        info = tarfile.TarInfo("usr/bin/trim")
        info.size = len(payload)
        info.mtime = timestamp
        archive.addfile(info, io.BytesIO(payload))
    tar = data.getvalue()
    return b"!<arch>\n" + b"data.tar.gz".ljust(48) + str(len(tar)).encode().ljust(10) + b"`\n" + tar


def msix(payload):
    data = io.BytesIO()
    with zipfile.ZipFile(data, "w") as archive:
        archive.writestr("trim.exe", payload)
        archive.writestr("logo.png", b"fixed")
    return data.getvalue()


class Builds(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.a, self.b = (Path(temp.name) / x for x in ("a", "b"))
        self.a.mkdir()
        self.b.mkdir()

    def test_same_directory_or_incomplete_inputs_do_not_pass(self):
        for other in (self.a, self.b):
            with self.assertRaises(ValueError):
                compare(self.a, other)
        (self.a / "a").write_bytes(b"x")
        with self.assertRaises(ValueError):
            compare(self.a, self.b)

    def test_content_drift(self):
        for folder, payload in [(self.a, b"a"), (self.b, b"b")]:
            (folder / "test-portable.exe").write_bytes(portable(payload))
            (folder / "test.deb").write_bytes(deb(payload, 1))
            (folder / "test.msix").write_bytes(msix(payload))
            (folder / "same").write_bytes(b"same")
        report = compare(self.a, self.b)
        self.assertEqual(report["identical"], ["same"])
        changes = report["different"]
        self.assertEqual(changes["test-portable.exe"]["peSections"], [".text"])
        self.assertEqual(changes["test.deb"]["regularDataFiles"], ["usr/bin/trim"])
        self.assertEqual(changes["test.msix"]["zipEntries"], ["trim.exe"])

    def test_container_differs_even_if_regular_files_match(self):
        (self.a / "test.deb").write_bytes(deb(b"same", 123))
        (self.b / "test.deb").write_bytes(deb(b"same", 456))
        report = compare(self.a, self.b)
        self.assertEqual(report["different"]["test.deb"]["regularDataFiles"], [])
        (self.b / "test.deb").write_bytes((self.a / "test.deb").read_bytes())
        self.assertEqual(compare(self.a, self.b)["different"], {})

    def test_truncated_data(self):
        for name, blob in [("test.deb", deb(b"x", 1)), ("test-portable.exe", portable(b"x"))]:
            (self.a / name).write_bytes(blob)
            (self.b / name).write_bytes(blob[:-1])
            with self.assertRaises(ValueError):
                compare(self.a, self.b)
            (self.b / name).write_bytes(blob)


if __name__ == "__main__":
    unittest.main()
