"""Prove the running AppImage binary is on a fresh read-only FUSE mount."""
import json
import os
from pathlib import Path
import select
import subprocess
import sys
import time


def mounts():
    result = set()
    for line in Path("/proc/self/mountinfo").read_text().splitlines():
        fields, fs = line.split(" - ", 1)
        if fs.startswith("fuse.") and "ro" in fields.split()[5].split(","):
            result.add(Path(fields.split()[4].replace(r"\040", " ")))
    return result


def probe(image):
    before = mounts()
    env = dict(os.environ)
    for key in ("APPIMAGE_EXTRACT_AND_RUN", "APPIMAGE", "APPDIR"):
        env.pop(key, None)
    with subprocess.Popen([image, "--mcp", "--access", "reference"], env=env,
                          stdin=subprocess.PIPE, stdout=subprocess.PIPE) as app:
        try:
            app.stdin.write(b'{"jsonrpc":"2.0","method":"ping","id":1}\n')
            app.stdin.flush()
            if not select.select([app.stdout], [], [], 30)[0]:
                raise TimeoutError("AppImage startup")
            if json.loads(app.stdout.readline()) != {"jsonrpc":"2.0","result":{},"id":1}:
                raise RuntimeError("Unexpected MCP response")
            exe = Path(f"/proc/{app.pid}/exe").resolve(strict=True)
            matches = [root for root in mounts() - before if root in exe.parents]
            if len(matches) != 1:
                raise RuntimeError(f"Expected a new read-only FUSE mount for {exe}, got {matches}")
            mount = matches[0]
            print("Live executable", exe, "on read-only FUSE", mount)
            app.stdin.close()
            if app.wait(timeout=20):
                raise RuntimeError("AppImage failed to exit cleanly")
        finally:
            if app.poll() is None:
                app.kill()
    for _ in range(100):
        if mount not in mounts():
            print("PASS AppImage FUSE detached")
            return
        time.sleep(0.1)
    raise RuntimeError("Mount still active after AppImage exit")


if __name__ == "__main__":
    probe(Path(sys.argv[1]).resolve(strict=True))
