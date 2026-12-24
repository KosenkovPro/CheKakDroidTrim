from hashlib import sha256
from io import BytesIO
from pathlib import Path
import runpy
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch
from zipfile import ZipFile

audit = runpy.run_path(str(Path(__file__).with_name("audit-dex.py")))
inventory = audit["inventory"]


def jar(entries):
    buffer = BytesIO()
    with ZipFile(buffer, "w") as archive:
        for key, value in entries.items():
            archive.writestr(key, value)
    return buffer.getvalue()


class AuditTest(unittest.TestCase):
    def test_verify_every_pin_before_parsing(self):
        with TemporaryDirectory() as directory:
            root = Path(directory)
            (root / "a.jar").write_bytes(b"invalid archive")
            pins = [("a.jar", sha256(b"invalid archive").hexdigest()), ("b.jar", "0" * 64)]
            with patch.dict(inventory.__globals__, pins=lambda: pins):
                with self.assertRaisesRegex(ValueError, "missing"):
                    inventory(root)
                (root / "b.jar").write_bytes(b"changed")
                with self.assertRaisesRegex(ValueError, "SHA-256"):
                    inventory(root)
                with self.assertRaisesRegex(ValueError, "order"):
                    inventory(root, [root / "b.jar", root / "a.jar"])

    def test_nested_manifest_and_class_priority(self):
        plugin = jar({"META-INF/MANIFEST.MF": "Class-Path: exam\r\n ple.jar\r\n",
                      "a/A.class": b"nested"})
        with self.assertRaisesRegex(ValueError, "Class-Path"):
            audit["inspect"](plugin, "external.jar", {}, [])
        first = jar({"plugin.jar": plugin, "a/A.class": b"original", "B.class": b"B"})
        second = jar({"a/A.class": b"changed", "B.class": b"B"})
        seen, overlaps = {}, []
        result = audit["inspect"](first, "first.jar", seen, overlaps)
        self.assertEqual(result["plugins"][0]["manifestReferences"], ["example.jar"])
        audit["inspect"](second, "second.jar", seen, overlaps)
        self.assertEqual([(x["entry"], x["identical"]) for x in overlaps],
                         [("B.class", True), ("a/A.class", False)])
        self.assertEqual(overlaps[1]["first"], "first.jar")

    def test_ignore_dependency_license(self):
        base = "META-INF/maven/a/b/pom."
        data = jar({base + "properties": "artifactId=b\ngroupId=a\nversion=1.0",
                    base + "xml": "<project><dependency><licenses><license><name>other</name>"
                                  "</license></licenses></dependency></project>"})
        item = audit["inspect"](data, "test.jar", {}, [])
        self.assertEqual(item["maven"][0]["directLicenses"], [])


if __name__ == "__main__":
    unittest.main()
