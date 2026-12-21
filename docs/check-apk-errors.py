"""Exercise the local Java reader with synthetic invalid ZIPs. No device I/O."""
import hashlib
import json
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import zipfile


def check(jar):
    assert hashlib.sha256(jar.read_bytes()).hexdigest() == "31d8d8add65e5c7fcc130c9acc006a45466a1345155d722fb6577e0975136ecf"
    with tempfile.TemporaryDirectory() as temp:
        folder = Path(temp)
        shutil.copyfile(Path("src/ApkView.java"), folder / "ApkView.java")
        with zipfile.ZipFile(folder / "0.apk", "w") as archive:
            archive.writestr("resources.arsc", b"invalid")
        with zipfile.ZipFile(folder / "1.apk", "w") as archive:
            archive.writestr("assets/blank", b"")
        for mode in ["apk_resources", "apk_certificates"]:
            req = dict(mode=mode, query="", kind="", offset=0)
            (folder / "request.json").write_text(json.dumps(req), encoding="utf-8")
            subprocess.run(["java", "-cp", jar, "ApkView.java", "2"], cwd=temp, timeout=60, check=True)
            data = json.loads((folder / "result.json").read_text(encoding="utf-8"))
            first, second = data["parts"]
            if mode == "apk_resources":
                assert first["failure"] and first["hasTable"]
                assert not second["hasTable"] and "failure" not in second
                assert data["matches"] == 0 and not data["rows"]
            else:
                for part in data["parts"]:
                    assert part.get("failure") or part.get("errors")
                    assert not part.get("verified") and not part.get("signers")
            print("PASS", mode)


if __name__ == "__main__":
    check(Path(sys.argv[1]).resolve())
