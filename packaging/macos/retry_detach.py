#!/usr/bin/env python3
"""CI only. Keep the system tool's arguments, streams and final status."""
import os
import subprocess
import sys
import time

HDIUTIL = "/usr/bin/hdiutil"
DELAYS = (1, 2, 4, 8)


def main(args):
    command = [HDIUTIL, *args]
    if not args or args[0] not in ("detach", "eject"):
        os.execv(HDIUTIL, command)
    for delay in (*DELAYS, None):
        result = subprocess.run(command, stderr=subprocess.PIPE)
        if result.returncode <= 0 or delay is None or b"Resource busy" not in result.stderr:
            sys.stderr.buffer.write(result.stderr)
            return result.returncode
        print(f"hdiutil {args[0]} busy, retrying in {delay}s", file=sys.stderr, flush=True)
        time.sleep(delay)


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
