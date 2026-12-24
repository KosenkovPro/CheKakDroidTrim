"""Verify that a broken or replayed status trace fails acceptance."""
import contextlib
from io import StringIO
from pathlib import Path
import runpy
from tempfile import TemporaryDirectory
import unittest

root = Path(__file__).parent
report = runpy.run_path(str(root / "check-bridge-trace.py"))["report"]
fixture = (root / "bridge-1.6.1.trace.txt").read_text(encoding="utf-8-sig")


class TraceTests(unittest.TestCase):
    def test_release(self):
        output = StringIO()
        with contextlib.redirect_stdout(output):
            report(root / "bridge-1.6.1.trace.txt")
        self.assertIn("8 including second attempts: 2", output.getvalue())

    def test_reject_incomplete_replayed_and_mistimed_events(self):
        with TemporaryDirectory() as folder:
            path = Path(folder) / "trace.txt"
            for event, replacement in [
                ("Reply", []),
                ("Dispatch", ["Dispatch 5102ms", "Dispatch 5102ms"]),
                ("Received", ["Received 0ms"]),
                ("Synced", ["Synced 99999ms"]),
                ("Emitted", ["Emitted 0ms"]),
                ("Recovery", []),
                ("FinalLoaded", ["FinalLoaded 0ms"]),
            ]:
                with self.subTest(event=event):
                    lines = fixture.splitlines()
                    index = next(i for i, line in enumerate(lines)
                                 if line.startswith(f"trim-bridge {event} "))
                    lines[index:index+1] = ["trim-bridge " + e for e in replacement]
                    path.write_text("\n".join(lines), encoding="utf-8")
                    with self.assertRaises(ValueError):
                        report(path)


if __name__ == "__main__":
    unittest.main()
