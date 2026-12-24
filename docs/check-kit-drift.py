"""Run both standalone recovery scripts against an isolated adb substitute."""
import os
from pathlib import Path
import shutil
import subprocess
import tempfile

here = Path(__file__).resolve().parent
scripts = here.parent / "src/recovery"
sh = (Path(shutil.which("git")).resolve().parents[1] / "bin/sh.exe"
      if os.name == "nt" else Path("/bin/sh"))
fields = dict(SERIAL="kit-fixture", USER="11", GENERATION="13", SDK="36",
              BUILD="fixture/build", PACKAGES="app.a app.b")

with tempfile.TemporaryDirectory(prefix="kit drift ") as name:
    root = Path(name)
    adb = root / ("adb.exe" if os.name == "nt" else "adb")
    subprocess.run(["rustc", "--edition=2024", here / "kit-adb.rs", "-o", adb],
                   cwd=root, check=True)
    env = dict(os.environ, PATH=name + os.pathsep + os.environ["PATH"])
    assert Path(shutil.which("adb", path=env["PATH"])).samefile(adb)
    for script, cmd, flag in [
        ("restore.ps1", ["pwsh", "-NoProfile", "-File"], "-Apply"),
        ("restore.sh", [sh], "--apply"),
    ]:
        text = (scripts / script).read_text(encoding="utf-8")
        for key, value in fields.items():
            text = text.replace("@" + key + "@", value)
        (root / script).write_text(text, encoding="utf-8", newline="\n")
        for case, reason in [
            ("sdk", "SDK mismatch"),
            ("active", "Foreground profile changed"),
            ("target", "Profile identity unavailable or changed"),
            ("spoof", "Profile unavailable"),
            ("multiline", "Device unavailable"),
            ("duplicate", "Profile identity unavailable or changed"),
            ("foreground", "Profile identity unavailable or changed"),
            ("ambiguous", "Profile identity unavailable or changed"),
            ("overflow", "Profile identity unavailable or changed"),
            ("malformed", "Profile identity unavailable or changed"),
            ("repeated", "Profile identity unavailable or changed"),
            ("duplicate-package", "Cannot read package state"),
            ("state", "Package state changed: app.a"),
            ("second", "Package state changed: app.b"),
            ("late", "Package state changed: app.a"),
            ("final", "Final verification failed: app.a"),
            ("restore", "Batch verified"),
            ("ok", "Batch verified"),
        ]:
            folder = root / (script + "-" + case)
            folder.mkdir()
            result = subprocess.run(
                [*cmd, root / script, flag], cwd=folder, env=dict(env, KIT_CASE=case),
                input=b"RESTORE kit-fixture #11\n",
                stdout=subprocess.PIPE, stderr=subprocess.STDOUT, timeout=90)
            output = result.stdout.decode(errors="replace")
            assert not (folder / "unexpected").exists(), output
            assert (result.returncode == 0) == (case in ("ok", "restore")), output
            assert reason in output, output
            writes = folder / "writes"
            if case == "restore":
                assert writes.read_text().splitlines() == ["install-a", "app.a", "app.b"]
            elif case in ("final", "ok"):
                assert writes.read_text().splitlines() == ["app.a", "app.b"]
            else:
                assert not writes.exists(), writes.read_text()
            print("PASS", script, case, flush=True)
