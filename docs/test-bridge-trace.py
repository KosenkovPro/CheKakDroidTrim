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
    def test_exhausted_start_is_not_a_pass(self):
        path = root / "bridge-f6c430c-failed.trace.txt"
        with self.assertRaisesRegex(ValueError, "Expected 50 starts, saw 41"):
            report(path)

    def test_redelivery_only_once_after_two_seconds_before_receipt(self):
        delayed = fixture.replace("Received 5106ms", "Received 7105ms", 1)
        delayed = delayed.replace("Synced 5106ms", "Synced 7106ms", 1)
        delayed = delayed.replace("Reply 5108ms", "Reply 7107ms", 1)
        with TemporaryDirectory() as folder:
            path = Path(folder) / "trace.txt"
            for times in [[7102], [6000], [7102, 7103], [7106]]:
                rows = "".join(f"trim-bridge Redelivery {t}ms\n" for t in times)
                marker = "trim-bridge Received 7105ms"
                path.write_text(delayed.replace(marker, rows + marker, 1))
                if times == [7102]:
                    with contextlib.redirect_stdout(StringIO()) as out:
                        report(path)
                    self.assertIn("Status redeliveries: 1", out.getvalue())
                else:
                    with self.assertRaises(ValueError):
                        report(path)

    def test_extended_after_failure(self):
        output = StringIO()
        with contextlib.redirect_stdout(output):
            report(root / "bridge-0a57d74.trace.txt", after_failure=True, extended=True)
        self.assertIn("7 including second attempts: 0", output.getvalue())

    def test_post_failure_handshake_does_not_replace_extended_acceptance(self):
        path = root / "bridge-after-failure.trace.txt"
        with contextlib.redirect_stdout(StringIO()):
            report(path, after_failure=True)
        with self.assertRaisesRegex(ValueError, "Expected 50"):
            report(path)
        with self.assertRaisesRegex(ValueError, "Expected 50"):
            report(path, after_failure=True, extended=True)
        with TemporaryDirectory() as folder:
            early = Path(folder) / "early.txt"
            lines = path.read_text().splitlines()
            first = next(i for i,s in enumerate(lines) if s.startswith("trim-bridge Ready "))
            lines[first] = "trim-bridge Ready 1000ms"
            early.write_text("\n".join(lines))
            with self.assertRaisesRegex(ValueError, "readiness delay"):
                report(early, after_failure=True)

    def test_release(self):
        output = StringIO()
        with contextlib.redirect_stdout(output):
            report(root / "bridge-1.6.1.trace.txt")
        self.assertIn("8 including second attempts: 2", output.getvalue())

    def test_reject_incomplete_replayed_and_mistimed_events(self):
        with TemporaryDirectory() as folder:
            path = Path(folder) / "trace.txt"
            for event, replacement in [
                ("Navigation", ["Navigation 0ms"]),
                ("Loaded", ["Loaded 0ms"]),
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
