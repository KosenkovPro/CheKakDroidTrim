"""Test the CI adapter without mounting or detaching disks."""
from pathlib import Path
import runpy
import subprocess
import unittest
from unittest.mock import patch, call

main = runpy.run_path(str(Path(__file__).with_name("retry_detach.py")))["main"]
busy = subprocess.CompletedProcess([], 16, stderr=b"hdiutil: couldn't eject disk2 - Resource busy")
ok = subprocess.CompletedProcess([], 0, stderr=b"")


class DetachTests(unittest.TestCase):
    def test_other_verbs_pass_through(self):
        with patch("os.execv", side_effect=SystemExit) as execute:
            args = ["attach", "-readonly", "image with spaces.dmg"]
            with self.assertRaises(SystemExit):
                main(args)
            execute.assert_called_once_with("/usr/bin/hdiutil", ["/usr/bin/hdiutil", *args])

    @patch("sys.stderr")
    @patch("time.sleep")
    @patch("subprocess.run")
    def test_busy_then_success(self, run, sleep, err):
        run.side_effect = [busy, busy, ok]
        self.assertEqual(main(["detach", "/Volumes/Test Image"]), 0)
        self.assertEqual(sleep.call_args_list, [call(1), call(2)])
        self.assertEqual(run.call_args_list, [
            call(["/usr/bin/hdiutil", "detach", "/Volumes/Test Image"], stderr=subprocess.PIPE)
        ] * 3)

    @patch("sys.stderr")
    @patch("time.sleep")
    @patch("subprocess.run")
    def test_bounded_failure(self, run, sleep, err):
        run.return_value = busy
        self.assertEqual(main(["eject", "/dev/disk2"]), 16)
        self.assertEqual(run.call_count, 5)
        self.assertEqual(sleep.call_args_list, [call(1), call(2), call(4), call(8)])
        err.buffer.write.assert_called_once_with(busy.stderr)

    @patch("sys.stderr")
    @patch("time.sleep")
    @patch("subprocess.run")
    def test_other_errors_fail_immediately(self, run, sleep, err):
        run.return_value = subprocess.CompletedProcess([], 1, stderr=b"Permission denied")
        self.assertEqual(main(["detach", "disk2"]), 1)
        sleep.assert_not_called()
        err.buffer.write.assert_called_once_with(b"Permission denied")


if __name__ == "__main__":
    unittest.main()
