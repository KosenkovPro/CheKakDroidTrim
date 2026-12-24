"""Generate test XAPKs from lab fixtures and a pinned XAPK Configurator manifest."""
from hashlib import sha256
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request
from email.utils import parsedate_to_datetime
from zipfile import ZipFile, ZIP_DEFLATED

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "target/apk-corpus"
REV = "03f106aeda28e38242b46bb5fb63a105e4b4ef77"
SHA = "2c6d43c9a5ba19bd3e5bdec2ecb384eee221f8267a9fcf1e951724439d3d48a3"


def fetch():
    url = f"https://raw.githubusercontent.com/knightfall-cs/xapk-config/{REV}/xapk_config.py"
    for attempt in range(4):
        delay = 15 * 2**attempt
        try:
            with urllib.request.urlopen(url, timeout=30) as response:
                return response.read(65537)
        except urllib.error.HTTPError as error:
            error.close()
            if attempt == 3 or error.code not in (429, 500, 502, 503, 504):
                raise
            retry = error.headers.get("Retry-After")
            if retry:
                seconds = int(retry) if retry.isdecimal() else parsedate_to_datetime(retry).timestamp() - time.time()
                if seconds > 180:
                    raise
                delay = max(delay, seconds)
        except (TimeoutError, urllib.error.URLError):
            if attempt == 3:
                raise
        print(f"Retrying XAPK Configurator in {delay:.0f} seconds", flush=True)
        time.sleep(delay)


def checked_script(folder):
    cache = OUT.parent / "xapk_config.py"
    cached = cache.exists()
    data = cache.read_bytes() if cached else fetch()
    if sha256(data).hexdigest() != SHA:
        raise ValueError("Unexpected XAPK Configurator digest")
    if not cached:
        with cache.open("xb") as output:
            output.write(data)
    # Execute only a private copy of the exact bytes that passed validation.
    script = folder / "xapk_config.py"
    script.write_bytes(data)
    return script


def build(folder):
    script = checked_script(folder)
    values = ["2", "org.trim.lab0", "Lab", "100", "1.0", "icon.png", "1", "3",
              "base.apk", "base", "en.apk", "config.en", "fr.apk", "config.fr"]
    subprocess.run([sys.executable, "-I", script], input="\n".join(values)+"\n", cwd=folder,
                   encoding="utf-8", check=True, timeout=30, stdout=subprocess.DEVNULL)
    manifest = json.loads((folder/"manifest.json").read_text())
    path = "Android/obb/org.trim.lab0/main.100.org.trim.lab0.obb"
    assert manifest["expansions"][0]["file"] == path
    with ZipFile(folder/"lab.xapk", "w", compression=ZIP_DEFLATED) as out:
        for original, name in [("sample0", "base"), ("split1", "en"), ("split2", "fr")]:
            out.write(OUT/(original+".apk"), name+".apk")
        out.write(ROOT/"icons/32x32.png", "icon.png")
        out.writestr(path, b"droidtrim expansion fixture")
        out.write(folder/"manifest.json", "manifest.json")
    (folder/"lab.xapk").replace(OUT/"lab.xapk")
    print("Generated signed split fixture with XAPK Configurator index and sample OBB")


if __name__ == "__main__":
    with tempfile.TemporaryDirectory(dir=OUT.parent) as tmp:
        build(Path(tmp))
