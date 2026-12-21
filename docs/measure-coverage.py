"""Run Rust unit tests with rustup llvm-tools-preview. Never enables AVD tests."""
import argparse
import json
import os
from pathlib import Path
import re
import subprocess
import tempfile

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "target" / "coverage"
CRITICAL = {
    "core/src/actions.rs", "core/src/health.rs", "core/src/lib.rs", "core/src/data.rs",
    "src/main.rs", "src/dispatch.rs", "src/safe.rs", "src/guard.rs", "src/recovery.rs",
    "src/selection.rs", "src/privacy_profile.rs", "src/archive.rs", "src/vault.rs",
    "src/transfer.rs", "src/mcp/access.rs", "src/updates.rs", "src/knowledge.rs",
    "src/lab.rs", "src/containers.rs", "src/mcp.rs", "src/oem.rs",
    "core/src/manifest.rs", "src/apk_manifest.rs",
}


def run(*args, **kwargs):
    return subprocess.check_output(args, cwd=ROOT, text=True, encoding="utf-8", **kwargs)


def test_lines(path):
    # Rustfmt puts the closing brace of an item at the same indent as its attribute.
    lines = path.read_text(encoding="utf-8").splitlines()
    excluded = set()
    for i, line in enumerate(lines):
        if line.strip() not in ("#[test]", "#[cfg(test)]") or i + 1 in excluded:
            continue
        indent = line[:len(line) - len(line.lstrip())]
        for j in range(i + 1, len(lines)):
            if lines[j] == indent + "}" or lines[j].endswith(";") and lines[j].startswith(indent+"mod "):
                excluded.update(range(i + 1, j + 2))
                break
        else:
            raise ValueError(f"Unclosed test item at {path}:{i + 1}")
    return excluded


def measure(package, target, label, llvm, tmp, corpus=False, public_release=False):
    output = run("cargo", "rustc", "--locked", "-p", package, *target,
                 "--profile", "test", "--message-format=json-render-diagnostics",
                 "--", "-C", "instrument-coverage")
    binaries = [m["executable"] for m in map(json.loads, output.splitlines())
                if m.get("executable") and m["profile"]["test"]]
    binary, = binaries
    raw = tmp / (label + ".profraw")
    profile = tmp / (label + ".profdata")
    try:
        log = run(binary, env={**os.environ, "LLVM_PROFILE_FILE":str(raw)})
    except subprocess.CalledProcessError as exc:
        print(exc.output)
        raise
    print(log.strip().splitlines()[-1])
    profiles = [raw]
    if corpus:
        extra = tmp / "corpus.profraw"
        try:
            log = run(binary, "--ignored", "archive::corpus::", "containers::tests::signed_corpus_formats",
                      env={**os.environ, "LLVM_PROFILE_FILE":str(extra)})
        except subprocess.CalledProcessError as exc:
            print(exc.output)
            raise
        if not re.search(r"test result: ok\. [1-9]\d* passed", log):
            raise RuntimeError("Missing APK corpus tests")
        print(log.strip().splitlines()[-1])
        profiles.append(extra)
    if public_release:
        installer = tmp / "installer.profraw"
        try:
            log = run(binary, "--ignored", "--exact", "updates::tests::verify_published_installer_without_launch",
                      env={**os.environ, "LLVM_PROFILE_FILE":str(installer)})
        except subprocess.CalledProcessError as exc:
            print(exc.output)
            raise
        if "test result: ok. 1 passed" not in log:
            raise RuntimeError("Missing installer verification test")
        print(log.strip().splitlines()[-1])
        profiles.append(installer)
    run(llvm/"llvm-profdata", "merge", "-sparse", *profiles, "-o", profile)
    data = run(llvm/"llvm-cov", "export", binary, f"-instr-profile={profile}", "-format=lcov")
    (OUT / (label+".lcov")).write_text(data, encoding="utf-8")
    files = {}
    for block in data.split("end_of_record"):
        name = re.search(r"^SF:(.+)$", block, re.M)
        if not name:
            continue
        path = Path(name[1]).resolve()
        if not path.is_relative_to(ROOT):
            continue
        rel = path.relative_to(ROOT).as_posix()
        if not rel.startswith(("core/src/", "src/")) or rel in ("core/src/tests.rs", "src/oem_lab.rs", "src/archive/corpus.rs"):
            continue
        excluded = test_lines(path)
        counts = {int(n):int(c) for n,c in re.findall(r"^DA:(\d+),(\d+)", block, re.M)
                  if int(n) not in excluded}
        if counts:
            files[rel] = {"lines":len(counts), "covered":sum(c > 0 for c in counts.values()),
                          "missed":[n for n,c in counts.items() if not c]}
    return files


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--core-only", action="store_true")
    parser.add_argument("--enforce", action="store_true")
    parser.add_argument("--apk-corpus", action="store_true", help="Include local signed APK fixtures")
    parser.add_argument("--public-release", action="store_true", help="Check a published installer with gh without launching it")
    args = parser.parse_args()
    if args.core_only and (args.apk_corpus or args.public_release):
        parser.error("Extra tests require the desktop test binary")
    host = re.search(r"^host: (.+)$", run("rustc","-vV"), re.M)[1]
    llvm = Path(run("rustc","--print","sysroot").strip())/"lib"/"rustlib"/host/"bin"
    OUT.mkdir(parents=True,exist_ok=True)
    with tempfile.TemporaryDirectory(dir=OUT) as directory:
        tmp = Path(directory)
        files = measure("trim-core", ["--lib"], "core", llvm, tmp)
        if not args.core_only:
            files.update(measure("CheKakDroidTrim", ["--bin","CheKakDroidTrim"], "desktop", llvm, tmp, args.apk_corpus, args.public_release))
    core = {p.relative_to(ROOT).as_posix() for p in (ROOT/"core"/"src").rglob("*.rs") if p.name!="tests.rs"}
    groups = {"core":(core,80)}
    if not args.core_only:
        groups["critical"] = (CRITICAL,90)
    report = {"publicRelease":args.public_release,"apkCorpus":args.apk_corpus,"host":host,"rustc":run("rustc","-V").strip(),"groups":{},"files":files}
    for group,(paths,minimum) in groups.items():
        missing = paths-files.keys()
        if missing:
            raise RuntimeError(f"No coverage data for {missing}")
        total = sum(files[p]["lines"] for p in paths)
        hit = sum(files[p]["covered"] for p in paths)
        report["groups"][group] = dict(files=sorted(paths),lines=total,covered=hit,
                                       minimum=minimum,passed=100*hit>=minimum*total)
        print(f"{group}: {hit}/{total} ({hit/total:.2%}), target {minimum}%")
    name = "core-summary.json" if args.core_only else "summary.json"
    (OUT/name).write_text(json.dumps(report,indent=2)+"\n", encoding="utf-8")
    if args.enforce and not all(item["passed"] for item in report["groups"].values()):
        raise SystemExit(1)


if __name__ == "__main__":
    main()
