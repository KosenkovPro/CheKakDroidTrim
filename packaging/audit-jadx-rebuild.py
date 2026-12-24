"""Compare the pinned JADX release to locally compiled Java and Kotlin outputs."""
import argparse
from hashlib import sha256
from io import BytesIO
import json
from pathlib import Path
import re
import runpy
import subprocess
from zipfile import ZipFile

SOURCE = "c1ef5019bb62f7d490149a53619918a23a59178e"
SERVICE = "META-INF/services/jadx.api.plugins.JadxPlugin"
REPORT = Path(__file__).resolve().parents[1] / "docs/DEX-REBUILD.json"
ref = runpy.run_path(str(Path(__file__).with_name("audit-jar-references.py")))


def providers(raw):
    names = [s.partition("#")[0].strip() for s in raw.decode().splitlines()]
    names = [v for v in names if v]
    if not names or len(set(names)) != len(names):
        raise ValueError("Empty or duplicate plugin declaration")
    return sorted(names)


def compare(expected, actual, services, plugins):
    if not expected or any(not name.startswith("jadx/") for name in expected):
        raise ValueError("Expected JADX base classes")
    if len(plugins) != len(services) or sorted(plugins.values()) != services:
        raise ValueError("Different plugin registry")
    for entry in services:
        if entry.replace(".", "/") + ".class" not in expected:
            raise ValueError("Missing plugin entry point")
    if expected != actual:
        missing = sorted(expected.keys() - actual.keys())
        extra = sorted(actual.keys() - expected.keys())
        changed = sorted(k for k in expected.keys() & actual.keys() if expected[k] != actual[k])
        raise ValueError(f"{len(missing)} missing {missing[:3]}, {len(extra)} extra {extra[:3]}, "
                         f"{len(changed)} changed {changed[:5]}")


def scan(root, source):
    def git(*args):
        return subprocess.check_output(["git", "-C", str(source), *args])

    if (git("rev-parse", "HEAD").decode().strip() != SOURCE
            or git("status", "--porcelain", "--untracked-files=all")):
        raise ValueError("Expected clean pinned source tree")
    name = "jadx-1.5.7-all.jar"
    digest = dict(ref["audit"]["pins"]())[name]
    data = ref["pinned"]((root / name).read_bytes(), digest)
    rebuilt = source / "jadx-gui/build/libs/jadx-gui-1.5.7-all.jar"
    if rebuilt.is_symlink() or rebuilt.samefile(root / name):
        raise ValueError("Expected separate Gradle output")
    with rebuilt.open("rb") as jar:
        h = sha256()
        for block in iter(lambda: jar.read(1 << 20), b""):
            h.update(block)
    expected = {p: d for p, d in ref["classes"](data).items() if p.startswith("jadx/")}
    with ZipFile(BytesIO(data)) as archive:
        services = providers(archive.read(SERVICE))
    gradle = git("show", SOURCE + ":jadx-cli/build.gradle.kts").decode()
    plugins = {}
    for module in re.findall(r'runtimeOnly\(project\(":jadx-plugins:([a-z0-9-]+)"\)\)', gradle):
        path = f"jadx-plugins/{module}/src/main/resources/{SERVICE}"
        entry, = providers(git("show", SOURCE + ":" + path))
        plugins[module] = entry
    actual = {}
    modules = {}
    for pattern in ("jadx-*", "jadx-commons/jadx-*", "jadx-plugins/jadx-*"):
        for project in sorted(source.glob(pattern)):
            for language in ("java", "kotlin"):
                out = project / "build/classes" / language / "main"
                files = sorted((out / "jadx").rglob("*.class"))
                if files:
                    modules[f"{project.name}/{language}"] = len(files)
                for file in files:
                    path = file.relative_to(out).as_posix()
                    if path in actual:
                        raise ValueError(f"Duplicate compiled class {path}")
                    actual[path] = sha256(file.read_bytes()).digest()
    compare(expected, actual, services, plugins)
    if h.hexdigest() != digest:
        raise ValueError("Rebuilt JAR differs despite matching classes and plugin entries")
    manifest = "".join(f"{actual[p].hex()}  {p}\n" for p in sorted(actual))
    return dict(source=SOURCE, archive=name, sha256=digest, rebuiltSha256=h.hexdigest(), classes=len(actual),
                classListSha256=sha256(manifest.encode()).hexdigest(),
                modules=modules, plugins=dict(sorted(plugins.items())))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", required=True, type=Path)
    parser.add_argument("--source", required=True, type=Path)
    parser.add_argument("--write", action="store_true")
    args = parser.parse_args()
    report = scan(args.root, args.source)
    if args.write:
        REPORT.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    elif report != json.loads(REPORT.read_text(encoding="utf-8")):
        raise SystemExit("Unexpected rebuild report")
    print(report["classes"], "classes and", len(report["plugins"]), "plugins matched")
