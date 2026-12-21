"""Verify the unsigned packaging step without an installer or an SDK."""
import base64
import hashlib
import io
import unittest
import zipfile
import msix


def sample(year=2025, *, corrupt=False, signed=False, incomplete=False):
    data = io.BytesIO()
    with zipfile.ZipFile(data, "w") as archive:
        def add(name, value):
            archive.writestr(zipfile.ZipInfo(name, (year, 1, 1, 0, 0, 0)), value)

        entries = []
        for name in sorted(msix.FILES):
            content = name.encode() * 5000
            blocks = []
            for start in range(0, len(content), 65536):
                chunk = content[start:start + 65536]
                digest = base64.b64encode(hashlib.sha256(chunk).digest()).decode()
                blocks.append(f'<Block Hash="{digest}"/>')
            if incomplete:
                blocks.pop()
            entries.append(f'<File Name="{name}" Size="{len(content)}">{"".join(blocks)}</File>')
            add(name, content if not corrupt else b"x" + content[1:])
        add("[Content_Types].xml", b"<Types/>")
        add("AppxBlockMap.xml", '<BlockMap xmlns="http://schemas.microsoft.com/appx/2010/blockmap" '
            'HashMethod="http://www.w3.org/2001/04/xmlenc#sha256">' + "".join(entries) + "</BlockMap>")
        if signed:
            add("AppxSignature.p7x", b"placeholder")
    return data.getvalue()


class PackageTests(unittest.TestCase):
    def test_equal_output_and_idempotence(self):
        actual = msix.normalize(sample())
        self.assertEqual(actual, msix.normalize(sample(2026)))
        self.assertEqual(actual, msix.normalize(actual))

    def test_refuse_modified_contents_missing_blocks_and_signature(self):
        for fault in ("corrupt", "incomplete", "signed"):
            with self.subTest(fault=fault), self.assertRaises(ValueError):
                msix.normalize(sample(**{fault: True}))


if __name__ == "__main__":
    unittest.main()
