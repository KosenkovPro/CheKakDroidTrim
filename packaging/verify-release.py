"""Verify GitHub release artifacts against the checked-out version and a trusted commit."""
import argparse
import hashlib
import json
import re
import subprocess
import sys
import tempfile
import time
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
REPO = "KosenkovPro/CheKakDroidTrim"
API = f"https://api.github.com/repos/{REPO}"
WEB = f"https://github.com/{REPO}/releases/download"
VERSION = json.loads((ROOT / "tauri.conf.json").read_text(encoding="utf-8"))["version"]
TAG = "v" + VERSION
PREFIX = f"CheKakDroidTrim_{VERSION}_"


def fetch(url, limit):
    for attempt in range(4):
        try:
            request = urllib.request.Request(url, headers={"User-Agent": "CheKakDroidTrim-release-check"})
            with urllib.request.urlopen(request, timeout=120) as response:
                data = response.read(limit + 1)
                if len(data) > limit:
                    raise ValueError(f"Oversize response for {url}")
                return data
        except OSError:
            if attempt == 3:
                raise
            time.sleep(2 ** attempt)


def parse_sums(data):
    result = {}
    for line in data.decode("ascii").splitlines():
        match = re.fullmatch(r"([0-9a-f]{64})  (CheKakDroidTrim_[a-zA-Z0-9._-]+)", line)
        if not match or match[2] in result or not match[2].startswith(PREFIX):
            raise ValueError(f"Bad checksum entry {line!r}")
        result[match[2]] = match[1]
    if not result:
        raise ValueError("Empty checksum list")
    return result


def download(asset, folder, expected=None):
    name = asset["name"]
    url = f"{WEB}/{TAG}/{name}"
    if asset["browser_download_url"] != url or asset["state"] != "uploaded":
        raise ValueError(f"Invalid asset URL or upload state for {name}")
    path = folder / name
    if path.is_symlink() or not 0 < asset["size"] <= 512 << 20:
        raise ValueError(f"Invalid path or size for {name}")
    data = path.read_bytes() if path.exists() else fetch(url, asset["size"])
    digest = hashlib.sha256(data).hexdigest()
    if len(data) != asset["size"] or asset["digest"] != "sha256:" + digest:
        raise ValueError(f"GitHub digest or size mismatch for {name}")
    if expected is not None and digest != expected:
        raise ValueError(f"SHA256SUMS mismatch for {name}")
    if not path.exists():
        with path.open("xb") as file:
            file.write(data)
    return data


def attest(dist, sums, commit):
    # release.yml signs the whole set together. Fetch once, but check the
    # actual bytes of every subject through GitHub CLI independently.
    digest = next(iter(sums.values()))
    items = json.loads(fetch(f"{API}/attestations/sha256:{digest}", 8 << 20))["attestations"]
    if not items:
        raise ValueError("No attestations for this release")
    with tempfile.TemporaryDirectory() as tmp:
        bundle = Path(tmp) / "bundle.jsonl"
        bundle.write_text("".join(json.dumps(a["bundle"]) + "\n" for a in items), encoding="utf-8")
        for name, sha in sums.items():
            subprocess.run(["gh", "attestation", "verify", str(dist / name), "--bundle", str(bundle),
                            "--repo", REPO, "--signer-workflow", REPO + "/.github/workflows/release.yml",
                            "--source-digest", commit, "--source-ref", "refs/heads/main"],
                           check=True, timeout=120, stdout=subprocess.DEVNULL)
            print("PASS", name, sha, flush=True)


def manifests(sums):
    # Build every edit before writing. WinGet's ManifestVersion is a schema version.
    edits = {}
    scoop = ROOT / "bucket/chekakdroidtrim.json"
    data = json.loads(scoop.read_text(encoding="utf-8"))
    old = data["version"]
    if not re.fullmatch(r"\d+\.\d+\.\d+", old):
        raise ValueError("Expected stable Scoop version")
    data["version"] = VERSION
    for key, cpu in [("64bit", "x64"), ("arm64", "arm64")]:
        name = PREFIX + cpu + "-portable.exe"
        data["architecture"][key].update(url=f"{WEB}/{TAG}/{name}#/CheKakDroidTrim.exe", hash=sums[name])
    edits[scoop] = json.dumps(data, indent=2, ensure_ascii=False) + "\n"
    cask = ROOT / "Casks/chekakdroidtrim.rb"
    text = cask.read_text(encoding="utf-8")
    if f'version "{old}"' not in text:
        raise ValueError("Inconsistent cask version")
    text = text.replace(f'version "{old}"', f'version "{VERSION}"')
    for key, cpu in [("arm", "aarch64"), ("intel", "x64")]:
        text, count = re.subn(rf'({key}: +")[0-9a-f]{{64}}"',
                              lambda m: m[1] + sums[PREFIX + cpu + ".dmg"] + '"', text)
        if count != 1:
            raise ValueError(f"Missing cask entry for {cpu}")
    edits[cask] = text
    for suffix in ["", ".installer", ".locale.en-US"]:
        file = ROOT / f"docs/winget/KosenkovPro.CheKakDroidTrim{suffix}.yaml"
        text = file.read_text(encoding="utf-8")
        if f"PackageVersion: {old}\n" not in text:
            raise ValueError(f"Inconsistent package version in {file}")
        text = text.replace(f"PackageVersion: {old}\n", f"PackageVersion: {VERSION}\n")
        if suffix == ".installer":
            for cpu in ["x64", "arm64"]:
                name = PREFIX + cpu + "-setup.exe"
                block = f"    InstallerUrl: {WEB}/{TAG}/{name}\n    InstallerSha256: {sums[name].upper()}"
                text, count = re.subn(rf"(?<=  - Architecture: {cpu}\n)    InstallerUrl: [^\n]+\n    InstallerSha256: [0-9A-F]{{64}}", block, text)
                if count != 1:
                    raise ValueError(f"Missing WinGet entry for {cpu}")
        edits[file] = text
    return edits


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("commit", help="Full SHA of the trusted release commit")
    parser.add_argument("--update-manifests", action="store_true")
    args = parser.parse_args()
    if not re.fullmatch(r"[a-f0-9]{40}", args.commit) or not re.fullmatch(r"v\d+\.\d+\.\d+", TAG):
        parser.error("Expected a commit SHA and stable version")
    release = json.loads(fetch(f"{API}/releases/tags/{TAG}", 2 << 20))
    if release["draft"] or release["prerelease"] or release["tag_name"] != TAG:
        raise ValueError("Expected a published stable release")
    ref = json.loads(fetch(f"{API}/git/ref/tags/{TAG}", 1 << 20))["object"]
    if ref["type"] != "commit" or ref["sha"] != args.commit:
        raise ValueError("Unexpected release commit")
    folder = ROOT / "target" / ("github-" + TAG)
    dist = folder / "dist"
    dist.mkdir(exist_ok=True, parents=True)
    assets = {a["name"]: a for a in release["assets"]}
    if len(assets) != len(release["assets"]):
        raise ValueError("Duplicate release asset")
    sums = parse_sums(download(assets.pop("SHA256SUMS.txt"), folder))
    if assets.keys() != sums.keys():
        raise ValueError("Checksum inventory differs from release")
    for name, digest in sums.items():
        download(assets[name], dist, digest)
    subprocess.run([sys.executable, "-I", ROOT / "packaging/verify-assets.py", dist, "--commit", args.commit], check=True)
    attest(dist, sums, args.commit)
    if args.update_manifests:
        for file, text in manifests(sums).items():
            file.write_text(text, encoding="utf-8")
    print("Verified", TAG, args.commit, release["html_url"])


if __name__ == "__main__":
    main()
