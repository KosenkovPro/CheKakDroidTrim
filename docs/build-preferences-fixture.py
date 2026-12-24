"""Build only an isolated settings corruption fixture for the Api36 lab."""
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import tempfile

root = Path(__file__).resolve().parents[1]
identifier = json.loads(os.environ["TAURI_CONFIG"])["identifier"]
if not re.fullmatch(r"store\.chekak\.droidtrim\.prefrepair[0-9]+", identifier):
    raise ValueError("Use a new, isolated prefrepair identifier")
if (Path(os.environ["LOCALAPPDATA"]) / identifier).exists():
    raise ValueError("Storage profile must be new")
target = root / "target"
out = target / identifier
out.mkdir(parents=True)
with tempfile.TemporaryDirectory(dir=target) as tmp:
    ui = Path(tmp) / "ui"
    shutil.copytree(root / "ui", ui)
    script = ui / "app.js"
    source = script.read_text(encoding="utf-8")
    mark = 'const preferences = openPreferences(() => localStorage);'
    if source.count(mark) != 1:
        raise ValueError("Unexpected preferences startup")
    script.write_text(source.replace(mark, """
if (!localStorage.getItem('settings')) {
  localStorage.setItem('settings', '{"damaged":"LAB-PRIVATE"');
}
""" + mark), encoding="utf-8")
    cfg = {"identifier":identifier, "build":{"frontendDist":ui.relative_to(root).as_posix()}}
    env = dict(os.environ, TAURI_CONFIG=json.dumps(cfg))
    subprocess.run(["cargo","build","--locked","--release"],check=True,cwd=root,env=env)
    shutil.copyfile(Path(env["CARGO_TARGET_DIR"]) / "release/CheKakDroidTrim.exe", out / "fixture.exe")
