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
    def test_upstream_pins_require_one_entry_per_artifact(self):
        audit = runpy.run_path(str(Path(__file__).with_name("audit-jadx-upstream.py")))
        pins = audit["pins"]
        rows = pins()
        records = audit["sources"]()
        with patch.dict(pins.__globals__, sources=lambda: records):
            for data in [rows[:-1], rows + rows[:1], [rows[0] | {"commit": "HEAD"}, *rows[1:]]]:
                with patch.object(audit["json"], "loads", return_value=data), self.assertRaises(ValueError):
                    pins()

    def test_upstream_notice_and_source_bytes_are_checked(self):
        check = runpy.run_path(str(Path(__file__).with_name("audit-jadx-upstream.py")))["check"]
        row = dict(repo="a/b", commit="abc", file="LICENSE", coordinates=["lib"],
                   sha256=sha256(b"notice").hexdigest())
        records = {"lib": dict(url="test", sha256="test", sourceFiles=1)}
        for notice, code in [(b"changed", b"code"), (b"notice", b"changed")]:
            tree = jar({"b-abc/LICENSE": notice, "b-abc/src/C.java": code})
            lib = jar({"C.java": b"code"})
            with patch.dict(check.__globals__, archive=lambda url, *args: ZipFile(
                    BytesIO(lib if url == "test" else tree))), self.assertRaises(ValueError):
                check(row, records)

    def test_upstream_comparison_allows_only_the_two_version_constants(self):
        audit = runpy.run_path(str(Path(__file__).with_name("audit-jadx-fallbacks.py")))
        compare = audit["compare_dates"]
        def encoded(date):
            return b"".join(b"\x01" + len(s).to_bytes(2, "big") + s
                            for s in (date, b"2.7.7 (" + date + b")"))
        name = "antlr/Version.class"
        upstream, central = encoded(b"2006-11-01"), encoded(b"20060906")
        compare(name, upstream, central)
        for a, b in [(upstream + b"x", central), (upstream * 2, central * 2),
                     (upstream, encoded(b"20060907")), (b"", b"")]:
            with self.assertRaises(ValueError):
                compare(name, a, b)

    def test_empty_jar_must_not_include_classes_or_extra_resources(self):
        check = runpy.run_path(str(Path(__file__).with_name("audit-jadx-fallbacks.py")))["check_empty"]
        base = "META-INF/maven/com.google.guava/listenablefuture/pom."
        meta = {base + ext: ext.encode() for ext in ("xml", "properties")}
        row = dict(resources={k: sha256(v).hexdigest() for k, v in meta.items()})
        items = {"META-INF/MANIFEST.MF": b"", **meta}
        check(jar(items), row)
        for extra in [{"extra.class": b""}, {"file": b""}, {base + "xml": b"changed"}]:
            with self.assertRaises(ValueError):
                check(jar(items | extra), row)

    def test_jadx_parent_declarations_are_distinct_from_direct_metadata(self):
        resolve = runpy.run_path(str(Path(__file__).with_name("audit-jadx-sources.py")))["declaration"]
        row = dict(coordinate="a", directLicenses=[], parent="b")
        parent = dict(directLicenses=[], parent="c")
        top = dict(directLicenses=[{"name": "MIT"}])
        chain = {"b": parent, "c": top}
        self.assertEqual(resolve(row, chain), ("c", top["directLicenses"]))
        self.assertEqual(resolve(dict(row, **top), chain), ("a", top["directLicenses"]))
        for bad in (dict(directLicenses=[]), parent):
            with self.assertRaises(ValueError):
                resolve(row, dict(chain, c=bad))

    def test_jadx_source_markers_do_not_count_as_notice_texts(self):
        scan = runpy.run_path(str(Path(__file__).with_name("audit-jadx-sources.py")))["source_info"]
        data = jar({"a.java": b"/* Copyright */", "b.kt": b"// SPDX-License-Identifier: MIT",
                    "c.scala": b"class C", "a.class": b"copyright", "META-INF/NOTICE": b"abc"})
        summary = scan(data)
        self.assertEqual(summary["sourceFiles"], 3)
        self.assertEqual(summary["markedFiles"], 2)
        self.assertEqual(summary["notices"], {"META-INF/NOTICE": sha256(b"abc").hexdigest()})

    def test_source_comment_boundaries_and_new_markers(self):
        headers = runpy.run_path(str(Path(__file__).with_name("audit-jadx-headers.py")))
        comments = headers["comments"]
        lines = b"// Copyright 2025\r\n// All rights reserved.\r"
        block = b"/* Licensed under MIT */"
        source = b"\xef\xbb\xbf" + lines + b"\n /* unrelated */\n" + block + b"\nclass X {}"
        self.assertEqual(list(comments("X.java", source)), [lines, block])
        internal = b"// Borrowed math functions\n// Copyright Eric Ford"
        self.assertEqual(list(comments("jvmMain/kotlin/util/MathJVM.kt",
                                       b"package test\n" + internal + b"\nfun x() {}")), [internal])
        with self.assertRaisesRegex(ValueError, "Unreviewed marker"):
            list(comments("X.java", b"package p;\n/* Copyright new author */"))
        self.assertEqual(list(comments("commonMain/kotlin/text/Typography.kt",
                                       b"public const val copyright: Char = 'x'")), [])

    def test_source_comment_inventory(self):
        headers = runpy.run_path(str(Path(__file__).with_name("audit-jadx-headers.py")))
        entries = list(headers["pins"]())
        self.assertEqual(len(headers["records"]()), 53)
        self.assertEqual(len({coord for coord, _ in entries}), 45)
        self.assertEqual(sum(row["count"] for _, row in entries), 4206)
        self.assertEqual(len({row["sha256"] for _, row in entries}), 222)
        with TemporaryDirectory() as tmp:
            coord, record = next(iter(headers["records"]().items()))
            (Path(tmp) / (coord.replace(":", "_") + "-sources.jar")).write_bytes(b"tamper")
            with self.assertRaisesRegex(ValueError, "Source archive digest"):
                headers["read_source"](coord, record, Path(tmp))

    def test_jadx_notices_match_every_original_digest(self):
        notices = runpy.run_path(str(Path(__file__).with_name("jadx-notices.py")))
        data = notices["OUT"].read_bytes()
        notices["check"](data)
        self.assertEqual(sum(map(len, notices["index"]().values())), 334)
        self.assertEqual(len(notices["index"]()), 273)
        self.assertIn(b"com.fifesoft:autocomplete:4.0.0 / upstream / ", data)
        self.assertIn(b"antlr:antlr:2.7.7 / upstream LICENSE.txt", data)
        self.assertIn(b"Declared by parent POM ch.qos.logback:logback-parent:1.6.7", data)
        for malformed in (data[:-1], data + b"x", data[:-3] + b"??\n",
                          data.replace(b"Apache License", b"Apache LicensX", 1),
                          data.replace(b"Bytes ", b"Bytes 0", 1),
                          data.replace(b"Copyright Eric Ford", b"Copyright Eric Xord", 1)):
            with self.assertRaises(ValueError):
                notices["check"](malformed)


    def test_jadx_rebuild_requires_exact_classes_and_plugin_registry(self):
        audit = runpy.run_path(str(Path(__file__).with_name("audit-jadx-rebuild.py")))
        plugins = {"example": "jadx.demo.Plugin"}
        classes = {"jadx/demo/Plugin.class": b"one"}
        services = audit["providers"](b"# header\r\njadx.demo.Plugin # service\n")
        audit["compare"](classes, classes, services, plugins)
        for actual in ({}, {"jadx/demo/Plugin.class": b"two"},
                       {**classes, "jadx/unexpected.class": b"other"}):
            with self.assertRaises(ValueError):
                audit["compare"](classes, actual, services, plugins)
        with self.assertRaisesRegex(ValueError, "registry"):
            audit["compare"](classes, classes, services, {"other": "jadx.demo.Other"})
        with self.assertRaisesRegex(ValueError, "entry point"):
            audit["compare"](classes, classes, ["jadx.Other"], {"other": "jadx.Other"})
        for raw in (b"# empty", b"jadx.A\njadx.A"):
            with self.assertRaises(ValueError):
                audit["providers"](raw)


    def test_jadx_requires_native_bytes_at_identical_paths(self):
        audit = runpy.run_path(str(Path(__file__).with_name("audit-jadx.py")))
        for name in ("META-INF/native/lib.dll", "test.so", "lib/a.dylib"):
            reference = jar({name: b"original", "other.txt": b"resource"})
            installed = jar({name: b"original"})
            self.assertEqual(audit["verify_resources"](reference, installed),
                             {name: sha256(b"original").hexdigest()})
            for other in (jar({name: b"changed"}), jar({"other.dll": b"original"})):
                with self.assertRaises(ValueError):
                    audit["verify_resources"](reference, other)

    def test_jadx_explicit_resource_only_references(self):
        audit = runpy.run_path(str(Path(__file__).with_name("audit-jadx.py")))
        data = jar({"META-INF/MANIFEST.MF": b"x", "res/web.js": b"code"})
        with self.assertRaises(ValueError):
            audit["match"](data, {}, 0, {})
        self.assertEqual(audit["match"](data, {}, 0, {}, resource_only=True), (set(), []))
        self.assertEqual(list(audit["verify_resources"](data, jar({"res/web.js": b"code"}), True)),
                         ["res/web.js"])
        for other in (jar({"res/web.js": b"changed"}), jar({})):
            with self.assertRaises(ValueError):
                audit["verify_resources"](data, other, True)
        with self.assertRaises(ValueError):
            audit["verify_resources"](jar({"META-INF/MANIFEST.MF": b"x"}), data, True)
        with self.assertRaises(ValueError):
            audit["match"](jar({"A.class": b"x"}), {}, 0, {}, resource_only=True)

    def test_jadx_export_uses_fixed_names_and_refuses_overwrite(self):
        audit_jadx = runpy.run_path(str(Path(__file__).with_name("audit-jadx.py")))
        data = jar({"../LICENSE": b"original\r\n"})
        with TemporaryDirectory() as work:
            path = Path(work)
            checks = [{"path": "../LICENSE", "sha256": sha256(b"original\r\n").hexdigest()}]
            audit_jadx["export_notices"](path, "org:x:1", data, checks)
            self.assertEqual((path / "org_x_1/01.txt").read_bytes(), b"original\r\n")
            self.assertFalse((path / "LICENSE").exists())
            with self.assertRaises(FileExistsError):
                audit_jadx["export_notices"](path, "org:x:1", data, checks)
            checks[0]["sha256"] = "0" * 64
            with self.assertRaises(ValueError):
                audit_jadx["export_notices"](path, "org:y:1", data, checks)

    def test_jadx_distinguishes_notice_bytes_format_and_missing(self):
        audit_jadx = runpy.run_path(str(Path(__file__).with_name("audit-jadx.py")))
        source = jar({"A.class": b"A", "theme.LICENSE.txt": b"same",
                      "META-INF/NOTICE": b"one\r\ntwo", "COPYING": b"missing",
                      "license/Other.class": b"B"})
        known = audit_jadx["notices"](jar({"COPYRIGHT": b"same", "NOTICE": b"one two"}))
        names, checks = audit_jadx["match"](source, audit_jadx["ref"]["classes"](source), 2, known)
        self.assertEqual(len(names), 2)
        self.assertEqual([(x["path"], x["matches"], x["formatOnly"]) for x in checks], [
            ("COPYING", [], []), ("META-INF/NOTICE", [], ["NOTICE"]),
            ("theme.LICENSE.txt", ["COPYRIGHT"], [])])

    def test_jadx_requires_all_classes_and_pinned_count(self):
        audit_jadx = runpy.run_path(str(Path(__file__).with_name("audit-jadx.py")))
        data = jar({"A.class": b"A"})
        for classes, count in [({}, 1), ({"A.class": sha256(b"B").digest()}, 1),
                               ({"A.class": sha256(b"A").digest()}, 2)]:
            with self.assertRaises(ValueError):
                audit_jadx["match"](data, classes, count, {})

    def test_jvm_trace_requires_core_classes_from_expected_archive(self):
        behavior = runpy.run_path(str(Path(__file__).resolve().parents[1] / "docs/dex-behavior.py"))
        with TemporaryDirectory(prefix="engine audit ") as directory:
            root = Path(directory).resolve()
            trace = root / "trace.log"
            asm = root / "asm-9.5.jar"
            other = root / "jadx.jar"
            other.touch()
            names = ["ClassReader", "ClassWriter"]
            asm.write_bytes(jar({f"org/objectweb/asm/{name}.class": b"A" for name in names}))
            def check(source, classes):
                trace.write_text("".join(
                    f"[class,load] org.objectweb.asm.{name} source: {source.as_uri()}\n"
                    for name in classes), encoding="utf-8")
                behavior["check_asm_loads"](trace, str(asm))
            check(asm, names)
            for source, classes in [(other, names), (asm, names[:1]), (asm, names + ["ComputeLimits"])]:
                with self.assertRaises(RuntimeError):
                    check(source, classes)

    def test_exact_embedded_asm_namespace(self):
        refs = runpy.run_path(str(Path(__file__).with_name("audit-jar-references.py")))
        compare = refs["compare_embedded_asm"]
        path = "org/objectweb/asm/A.class"
        ref = jar({path: b"A"})
        compare(ref, jar({path: b"A", "another/B.class": b"B"}), 1)
        for entries in [{}, {path: b"B"}, {path: b"A", "org/objectweb/asm/B.class": b"B"}]:
            with self.assertRaisesRegex(ValueError, "Embedded ASM"):
                compare(ref, jar(entries), 1)
        with self.assertRaisesRegex(ValueError, "class count"):
            compare(ref, ref, 2)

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
