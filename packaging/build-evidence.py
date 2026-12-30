"""Emit one bounded report per target. Only hash regular files produced by this job."""
import hashlib
import json
import os
from pathlib import Path


def digest(path):
    if path.is_symlink() or not path.is_file() or not path.stat().st_size:
        raise ValueError(f"Bad build output {path}")
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def evidence(target, commit, run, binary, dist):
    files = {f.name: digest(f) for f in sorted(dist.glob("CheKakDroidTrim_*"))}
    if not files or len(files) > 32:
        raise ValueError("Missing or excessive build outputs")
    sha = digest(binary)
    if "windows" in target and [v for k, v in files.items() if k.endswith("-portable.exe")] != [sha]:
        raise ValueError("Portable executable mismatch")
    return dict(format=1, target=target, commit=commit, run=run, executable=sha, files=files)


if __name__ == "__main__":
    target = os.environ["TARGET"]
    binary = Path("target", target, "release", "CheKakDroidTrim" + (".exe" if "windows" in target else ""))
    data = evidence(target, os.environ["GITHUB_SHA"], os.environ["GITHUB_RUN_ID"], binary, Path("dist"))
    line = json.dumps(data, sort_keys=True, separators=(",", ":"))
    print("TRIM_BUILD_EVIDENCE", line)
    with open(os.environ["GITHUB_STEP_SUMMARY"], "a", encoding="utf-8") as file:
        print("###", target, "\n\n```json\n" + line + "\n```", file=file)
