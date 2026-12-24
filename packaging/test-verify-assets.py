"""Regression cases for distribution provenance, headers and Cargo dependency data."""
from hashlib import sha256
from pathlib import Path
import runpy
import tempfile
import unittest

assets = runpy.run_path(str(Path(__file__).with_name("verify-assets.py")))


class AssetChecks(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)

    def test_require_exact_target_source_before_flattening(self):
        src, dst = self.root / "artifacts", self.root / "dist"
        for triple, platform in assets["TARGETS"].items():
            folder = src / triple
            folder.mkdir(parents=True)
            for suffix in [*assets["SUFFIXES"][platform], triple + ".cdx.json"]:
                (folder / ("test_" + suffix)).write_bytes(b"sample")
        (src / "arch-recipe").mkdir()
        (src / "arch-recipe/test_PKGBUILD").write_bytes(b"recipe")
        a = src / "x86_64-pc-windows-msvc/test_x64-portable.exe"
        b = src / "aarch64-pc-windows-msvc" / a.name
        b.write_bytes(a.read_bytes())
        with self.assertRaises(ValueError):
            assets["collect"](src, dst, "test_")
        a.unlink()
        with self.assertRaises(ValueError):
            assets["collect"](src, dst, "test_")
        self.assertFalse(dst.exists())
        b.rename(a)
        assets["collect"](src, dst, "test_")
        self.assertEqual(len(list(dst.iterdir())), 27)
        with self.assertRaises(FileExistsError):
            assets["collect"](src, dst, "test_")

    def test_untrusted_git_revisions_rejected_before_lookup(self):
        for ref in ("main", "HEAD:Cargo.toml", "--help", "a" * 39, "f" * 41):
            with self.assertRaises(ValueError):
                assets["source_bytes"]("Cargo.lock", ref)

    def test_wrong_platform_and_truncation(self):
        for suffix, valid, corrupt in [
            ("arm64.AppImage", b"\x7fELF\x02\x01\x01\0AI\x02" + bytes(7) + b"\xb7\0", b"\x3e\0"),
            ("x64-portable.exe", b"MZ" + bytes(58) + b"\x40\0\0\0PE\0\0\x64\x86", b"\x64\xaa"),
        ]:
            path = self.root / ("test_" + suffix)
            path.write_bytes(valid)
            assets["verify_binary"](path, {})
            for invalid in [valid[:-2] + corrupt, valid[:8]]:
                path.write_bytes(invalid)
                with self.assertRaises(ValueError):
                    assets["verify_binary"](path, {})
        for extension in ("msi", "rpm", "deb", "flatpak", "dmg"):
            path = self.root / ("test." + extension)
            path.write_bytes(b"unrelated")
            with self.assertRaises(ValueError):
                assets["verify_binary"](path, {})

    def test_lock_checksum_reference_and_reachability(self):
        lock = b'[[package]]\nname="app"\nversion="1"\n[[package]]\nname="lib"\nversion="1"\nsource="registry"\nchecksum="' + b"e"*64 + b'"\n'
        app, lib = "workspace:app@1", "pkg:cargo/lib@1"
        component = {"name":"lib", "version":"1", "bom-ref":lib, "purl":lib,
                     "hashes":[{"alg":"SHA-256","content":"e"*64}]}
        graph = {"metadata":{"properties":[{"name":"cargo:lock-sha256","value":sha256(lock).hexdigest()}],
                             "component":{"name":"app","version":"1","bom-ref":app}},
                 "components":[component],
                 "dependencies":[{"ref":app,"dependsOn":[lib]}, {"ref":lib,"dependsOn":[]}]}
        check = assets["verify_lock"]
        check(graph, lock.replace(b"\n", b"\r\n"))
        with self.assertRaises(ValueError):
            check(graph, lock + b"\n")
        for field in ("version", "hashes", "bom-ref", "purl"):
            with self.assertRaises(ValueError):
                check({**graph, "components":[{**component, field:"changed"}]}, lock)
        graph["dependencies"][0]["dependsOn"] = []
        with self.assertRaises(ValueError):
            check(graph, lock)


if __name__ == "__main__":
    unittest.main()
