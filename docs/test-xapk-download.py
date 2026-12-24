"""Exercise XAPK fixture acquisition without making external requests."""
from hashlib import sha256
from io import BytesIO
from pathlib import Path
import runpy
import tempfile
import unittest
from unittest.mock import patch
from urllib.error import HTTPError

script = runpy.run_path(str(Path(__file__).with_name("build-xapk-corpus.py")))["checked_script"]


class Configurator(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.folder = self.root / "private"
        self.folder.mkdir()
        self.cache = self.root / "xapk_config.py"
        self.enterContext(patch.dict(script.__globals__, OUT=self.root / "apk-corpus",
                                     SHA=sha256(b"verified").hexdigest()))
        self.open = self.enterContext(patch("urllib.request.urlopen"))
        self.sleep = self.enterContext(patch("time.sleep"))

    def test_retry_and_cache(self):
        self.open.side_effect = [HTTPError("test", 429, "", {"Retry-After": "30"}, None),
                                 BytesIO(b"verified")]
        self.assertEqual(script(self.folder).read_bytes(), b"verified")
        self.sleep.assert_called_once_with(30)
        self.assertEqual(self.cache.read_bytes(), b"verified")
        self.assertEqual(script(self.folder).read_bytes(), b"verified")
        self.assertEqual(self.open.call_count, 2)
        self.cache.write_bytes(b"bad")
        with self.assertRaises(ValueError):
            script(self.folder)
        self.assertEqual(self.open.call_count, 2)

    def test_reject_before_cache(self):
        self.open.return_value = BytesIO(b"unverified")
        with self.assertRaises(ValueError):
            script(self.folder)
        self.assertFalse(self.cache.exists())
        self.assertFalse(list(self.folder.iterdir()))

    def test_stop_before_retry_window_or_permanent_error(self):
        for code in (403, 429):
            self.open.side_effect = HTTPError("test", code, "", {"Retry-After": "600"}, None)
            with self.assertRaises(HTTPError):
                script(self.folder)
        self.sleep.assert_not_called()


if __name__ == "__main__":
    unittest.main()
