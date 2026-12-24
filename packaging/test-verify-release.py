"""Offline tests for release inventories, local cache entries, and manifest updates."""
import hashlib
import json
from pathlib import Path
import runpy
import tempfile
import unittest

check = runpy.run_path(str(Path(__file__).with_name("verify-release.py")))
prefix = check["PREFIX"]
name = prefix + "x64-setup.exe"
digest = hashlib.sha256(b"test").hexdigest()


class ReleaseTests(unittest.TestCase):
    def test_inventory(self):
        line = f"{digest}  {name}\n".encode()
        parse = check["parse_sums"]
        self.assertEqual(parse(line), {name: digest})
        for data in (b"", line * 2, line[1:], line.replace(b"  ", b"  ../"),
                     line.replace(prefix.encode(), b"CheKakDroidTrim_0.0.0_")):
            with self.subTest(data=data), self.assertRaises(ValueError):
                parse(data)

    def test_existing_asset(self):
        asset = dict(name=name, state="uploaded", size=4, digest="sha256:" + digest,
                     browser_download_url=f"{check['WEB']}/{check['TAG']}/{name}")
        with tempfile.TemporaryDirectory() as tmp:
            folder = Path(tmp)
            path = folder / name
            path.write_bytes(b"test")
            download = check["download"]
            self.assertEqual(download(asset, folder, digest), b"test")
            for change in (dict(size=5), dict(state="pending"), dict(digest="sha256:" + "0"*64),
                           dict(browser_download_url="https://example.invalid")):
                with self.subTest(change=change), self.assertRaises(ValueError):
                    download({**asset, **change}, folder, digest)
            with self.assertRaises(ValueError):
                download(asset, folder, "0"*64)
            path.write_bytes(b"TEST")
            with self.assertRaises(ValueError):
                download(asset, folder, digest)

    def test_platform_mapping(self):
        names = ["x64-setup.exe", "arm64-setup.exe", "x64-portable.exe",
                 "arm64-portable.exe", "aarch64.dmg", "x64.dmg"]
        values = {prefix + n: hashlib.sha256(n.encode()).hexdigest() for n in names}
        edits = {p.name: data for p, data in check["manifests"](values).items()}
        self.assertEqual(len(edits), 5)
        cask = edits["chekakdroidtrim.rb"]
        scoop = json.loads(edits["chekakdroidtrim.json"])
        for cpu, key, mac, arch in [("x64", "64bit", "x64", "intel"), ("arm64", "arm64", "aarch64", "arm")]:
            portable = prefix + cpu + "-portable.exe"
            self.assertEqual(scoop["architecture"][key]["hash"], values[portable])
            self.assertIn(portable + "#/", scoop["architecture"][key]["url"])
            self.assertRegex(cask, arch + r': +"' + values[prefix + mac + ".dmg"] + '"')
            setup = prefix + cpu + "-setup.exe"
            self.assertIn(setup + "\n    InstallerSha256: " + values[setup].upper(),
                          edits["KosenkovPro.CheKakDroidTrim.installer.yaml"])
        for filename, data in edits.items():
            if filename.endswith(".yaml"):
                self.assertIn("PackageVersion: " + check["VERSION"] + "\n", data)
                self.assertIn("ManifestVersion: 1.6.0\n", data)


if __name__ == "__main__":
    unittest.main()
