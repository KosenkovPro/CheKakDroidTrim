"""Build a test-only WebView frontend. Does not access Android."""
import json
from pathlib import Path
import shutil
import subprocess
import tempfile

root = Path(__file__).resolve().parents[1]
target = root / "target"
target.mkdir(exist_ok=True)
with tempfile.TemporaryDirectory(dir=target) as tmp:
    folder = Path(tmp)
    ui = folder / "ui"
    shutil.copytree(root / "ui", ui)
    script = ui / "mcp.js"
    source = script.read_text(encoding="utf-8")
    mark = 'if (p.statusToken) {'
    if source.count(mark) != 1:
        raise ValueError("Missing or repeated status handler")
    listener = 'event.listen("mcp-request", ({ payload: p }) => {'
    if source.count(listener) != 1:
        raise ValueError("Missing or repeated admission handler")
    source = source.replace(listener, '''event.listen("mcp-request", async ({ payload: p }) => {
    if (p.deliveryToken === "1") await new Promise(resolve => setTimeout(resolve, 34000));''')
    script.write_text(source.replace(mark,
        '''if (p.statusToken === "2" && !window.lost) {
            window.lost = true;
            return;
        }
        if (p.statusToken) {''').replace('if (!accepted) return;',
        '''if (!accepted) return;
        if (p.statusToken === "1") await new Promise(resolve => setTimeout(resolve,34000));'''),
        encoding="utf-8")
    cfg = folder / "slow.json"
    cfg.write_text(json.dumps({"identifier":"store.chekak.droidtrim.slow",
        "build":{"frontendDist":ui.relative_to(root).as_posix()}}), encoding="utf-8")
    subprocess.run(["cargo","tauri","build","--no-bundle","--ci","--config",str(cfg)],
                   check=True, cwd=root)
    shutil.copyfile(target / "release/CheKakDroidTrim.exe",target / "slow.exe")
