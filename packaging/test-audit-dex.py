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
parents = runpy.run_path(str(Path(__file__).with_name("audit-parents.py")))


def jar(entries):
    buffer = BytesIO()
    with ZipFile(buffer, "w") as archive:
        for key, value in entries.items():
            archive.writestr(key, value)
    return buffer.getvalue()


class AuditTest(unittest.TestCase):
    def test_kotlin_reference_requires_the_same_path_and_content(self):
        kotlin = runpy.run_path(str(Path(__file__).with_name("audit-jar-references.py")))
        base = jar({"x/A.class": b"A", "META-INF/versions/9/x/A.class": b"v9"})
        same = jar({"x/A.class": b"A", "B.class": b"B"})
        kotlin["compare"](base, same, 1)
        for wrong in [jar({"other/A.class": b"A"}), jar({"x/A.class": b"B"})]:
            with self.assertRaisesRegex(ValueError, "different class"):
                kotlin["compare"](base, wrong, 1)
        with self.assertRaisesRegex(ValueError, "class count"):
            kotlin["compare"](base, same, 2)
        with self.assertRaisesRegex(ValueError, "SHA-256"):
            kotlin["pinned"](base, "0" * 64)

    def test_parent_chain(self):
        projects = {
            "a:root:2": b"<project><groupId>a</groupId><artifactId>root</artifactId><version>2</version>"
                         b"<licenses><license><name>Test</name></license></licenses></project>",
            "a:child:2": b"<project><parent><groupId>a</groupId><artifactId>root</artifactId>"
                          b"<version>2</version></parent><artifactId>child</artifactId></project>",
        }
        sources = {parents["url_for"](name): data for name, data in projects.items()}
        found = parents["inspect"](["a:child:2"], sources.__getitem__)
        self.assertEqual(found["a:child:2"]["parent"], "a:root:2")
        self.assertFalse(found["a:child:2"]["directLicenses"])
        self.assertEqual(found["a:root:2"]["directLicenses"][0]["name"], "Test")
        with self.assertRaisesRegex(ValueError, "Wrong project"):
            parents["inspect"](["a:child:2"], lambda _: projects["a:root:2"])
        with self.assertRaisesRegex(ValueError, "Invalid parent chain"):
            parents["inspect"](["a:child:2"], lambda _: projects["a:child:2"].replace(b"root", b"child"))
        for invalid in ("a:x/y:1", "a:..:1", "a:x:1?query", "a:x:${version}", "a:x:1:2"):
            with self.subTest(invalid=invalid), self.assertRaises(ValueError):
                parents["url_for"](invalid)

    def test_parent_order_and_namespaces(self):
        pom = b'''<project xmlns="urn:maven"><parent><artifactId>base</artifactId>
        <version> 4 </version><groupId>org.example</groupId></parent>
        <dependency><parent><artifactId>wrong</artifactId></parent></dependency>
        <licenses><license><name>Test</name></license></licenses></project>'''
        meta = audit["pom_metadata"](pom)
        self.assertEqual(meta["parent"], "org.example:base:4")
        self.assertEqual(meta["pomSha256"], sha256(pom).hexdigest())
        self.assertEqual(meta["directLicenses"], [{"name": "Test", "url": ""}])
        self.assertNotIn("parent", audit["pom_metadata"](b"<project/>"))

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
