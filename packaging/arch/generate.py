"""Build an Arch recipe from a pair of the exact DEBs going into a release."""
import argparse
from hashlib import sha256
import json
from pathlib import Path
import re
import subprocess
import tarfile

HERE = Path(__file__).resolve().parent


def checked_digest(path, arch, version):
    if path.is_symlink() or not path.is_file():
        raise ValueError(f"Missing regular file {path}")
    for field, expected in (("Architecture", arch), ("Version", version),
                            ("Package", "che-kak-droid-trim")):
        actual = subprocess.check_output(["dpkg-deb", "-f", path, field], text=True).strip()
        if actual != expected:
            raise ValueError(f"{path.name}: expected {field} {expected}, got {actual}")
    members = subprocess.check_output(["ar", "t", path], text=True).splitlines()
    if [m for m in members if m.startswith("data.tar")] != ["data.tar.gz"]:
        raise ValueError("Unsupported DEB payload format")
    with subprocess.Popen(["ar", "p", path, "data.tar.gz"], stdout=subprocess.PIPE) as archive:
        with tarfile.open(fileobj=archive.stdout, mode="r|gz") as payload:
            found = False
            for item in payload:
                if not item.name.startswith("usr/") and item.name != "usr":
                    raise ValueError(f"Unexpected path {item.name}")
                if ".." in Path(item.name).parts or not (item.isdir() or item.isfile()):
                    raise ValueError(f"Unsupported member {item.name}")
                if item.name == "usr/bin/CheKakDroidTrim":
                    header = payload.extractfile(item).read(20)
                    machine = {"amd64": 62, "arm64": 183}[arch]
                    if (found or not item.mode & 0o111 or header[:6] != b"\x7fELF\x02\x01"
                            or int.from_bytes(header[18:20], "little") != machine):
                        raise ValueError(f"Unexpected executable in {path}")
                    found = True
        if archive.wait() or not found:
            raise ValueError(f"Missing executable in {path}")
    return sha256(path.read_bytes()).hexdigest()


def generate(directory, output):
    version = json.loads((HERE.parents[1] / "tauri.conf.json").read_bytes())["version"]
    if not re.fullmatch(r"[0-9]+\.[0-9]+\.[0-9]+", version):
        raise ValueError("Expected a stable version")
    recipe = (HERE / "PKGBUILD.in").read_text(encoding="utf-8").replace("@VERSION@", version)
    for arch in ("amd64", "arm64"):
        path = directory / f"CheKakDroidTrim_{version}_{arch}.deb"
        digest = checked_digest(path, arch, version)
        recipe = recipe.replace(f"@{arch.upper()}@", digest)
    output.mkdir(exist_ok=True, parents=True)
    file = output / f"CheKakDroidTrim_{version}_PKGBUILD"
    file.write_bytes(recipe.encode())
    print(file)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("directory", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    generate(args.directory, args.output)
