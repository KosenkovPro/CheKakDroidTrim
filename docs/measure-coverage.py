"""Run Rust unit tests with rustup llvm-tools-preview. AVD checks require explicit --avd."""
import argparse
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile
import time

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "target" / "coverage"
CRITICAL = {
    "core/src/actions.rs", "core/src/health.rs", "core/src/lib.rs", "core/src/data.rs",
    "src/main.rs", "src/dispatch.rs", "src/safe.rs", "src/guard.rs", "src/recovery.rs",
    "src/selection.rs", "src/privacy_profile.rs", "src/archive.rs", "src/vault.rs",
    "src/transfer.rs", "src/mcp/access.rs", "src/updates.rs", "src/knowledge.rs",
    "src/lab.rs", "src/containers.rs", "src/containers/toc.rs", "src/containers/xapk.rs", "src/mcp.rs", "src/oem.rs",
    "core/src/manifest.rs", "src/apk_manifest.rs", "src/apk_manifest/splits.rs",
    "src/containers/apkm.rs", "src/mcp/status.rs",
    "src/containers/selection.rs", "src/containers/toc/delivery.rs",
    "core/src/firmware.rs", "src/reactivation.rs", "core/src/links.rs", "src/mcp/reference.rs",
    *(["src/mcp/browser.rs", "src/picker.rs"] if os.name == "nt" else []),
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
        # Test-only imports and reexports have no item body. Do not mask the
        # production function that follows, even with a braced import list.
        imported = re.match(r"(?:pub(?:\([^)]*\))? )?use ",lines[i+1].strip())
        for j in range(i + 1, len(lines)):
            if imported and lines[j].rstrip().endswith(";"):
                excluded.update(range(i + 1, j + 2))
                break
            if lines[j] == indent + "}" or lines[j].endswith(";") and lines[j].startswith(indent+"mod "):
                excluded.update(range(i + 1, j + 2))
                break
        else:
            raise ValueError(f"Unclosed test item at {path}:{i + 1}")
    return excluded


def measure(package, target, label, llvm, tmp, corpus=False, public_release=False, avd=False, recovery=False, fresh=False, faults=False, install_apk=False):
    # Optimize only third-party dependencies to make real archive roundtrips affordable.
    flags = [] if label == "core" else [
        "--config", "profile.test.package.scrypt.opt-level=3",
        "--config", "profile.test.package.salsa20.opt-level=3",
    ]
    output = run("cargo", "rustc", *flags, "--locked", "-p", package, *target,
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
            log = run(binary, "--ignored", "archive::corpus::", "containers::tests::signed_corpus_formats", "containers::toc::tests::signed_bundletool", "containers::selection::tests::signed_feature_delivery", "containers::selection::tests::signed_hardware_delivery", "containers::selection::tests::signed_texture_delivery", "containers::selection::tests::bundletool_multi_abi", "containers::xapk::tests::signed_xapk",
                      env={**os.environ, "LLVM_PROFILE_FILE":str(extra)})
        except subprocess.CalledProcessError as exc:
            print(exc.output)
            raise
        if "test containers::selection::tests::signed_texture_delivery ... ok" not in log or "test containers::selection::tests::bundletool_multi_abi ... ok" not in log or "test containers::selection::tests::signed_hardware_delivery ... ok" not in log or "test containers::selection::tests::signed_feature_delivery ... ok" not in log or "test containers::xapk::tests::signed_xapk ... ok" not in log or "test containers::toc::tests::signed_bundletool ... ok" not in log or not re.search(r"test result: ok\. [1-9]\d* passed", log):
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
    objects = []
    if avd:
        cases = []
        if corpus:
            cases.append("containers::selection::tests::preview_on_api36")
        if faults:
            cases.extend(["safe::avd::confirmed_plan_and_selected_restore",
                          "safe::avd::confirmed_plan_and_full_restore",
                          "safe::avd::drift_and_lost_write_reply",
                          "safe::avd::default_setting_after_cancel_and_emergency"])
        for case in cases:
            print("Starting", case, flush=True)
            extra = tmp / (case.split("::")[-1] + ".profraw")
            try:
                log = run(binary, "--ignored", "--exact", case,
                          env={**os.environ, "TRIM_SAFE_AVD":"emulator-5584", "LLVM_PROFILE_FILE":str(extra)})
            except subprocess.CalledProcessError as exc:
                print(exc.output)
                raise
            if "test result: ok. 1 passed" not in log or f"test {case} ... ok" not in log:
                raise RuntimeError(f"Missing AVD test: {case}")
            print(log.strip().splitlines()[-1])
            profiles.append(extra)
        identifier = "store.chekak.droidtrim.lab"
        if fresh:
            identifier = "store.chekak.droidtrim.coveragetest" + str(time.time_ns())
        config = json.dumps({"identifier":identifier})
        run("cargo", "rustc", "--locked", "-p", package, *target,
                     "--release", "--features", "tauri/custom-protocol",
                     "--message-format=json-render-diagnostics", "--", "-C", "instrument-coverage",
                     "--cfg", "trim_coverage", "-C", "strip=none", "-o", tmp/"lab.exe",
                     env={**os.environ, "TAURI_CONFIG":config})
        candidates = list(tmp.glob("lab*.exe"))
        if len(candidates) != 1:
            raise RuntimeError(f"Expected one lab executable, found {candidates}")
        app = candidates[0]
        objects = ["-object", app]
        suites = ["access-lab", "tasks-lab", "manifest-cli", "links-cli", "impact-cli"]
        if fresh and recovery:
            suites = ["safe-cli", *suites, "bridge-loss"]
        elif fresh:
            suites.append("bridge-loss")
        elif recovery:
            suites.extend(["bridge-loss", "safe-cli"])
        commands = {s: ["node", f"docs/{s}.cjs"] for s in suites}
        if fresh:
            commands["picker-loss"] = ["node", "docs/bridge-loss.cjs", "--picker", "--avd"]
        for flag in ("before-window", "ping", "eof", "full-eof", "overflow", "stalled-eof", "disconnect"):
            commands[f"reader-{flag}"] = [sys.executable, "-I", "docs/slow-reader.py", "--"+flag]
        for suite, command in commands.items():
            env = {**os.environ, "TRIM_COVERAGE_EXE":str(app),
                   "LLVM_PROFILE_FILE":str(tmp/f"{suite}-%p-%m.profraw")}
            if fresh:
                env["TRIM_COVERAGE_ID"] = identifier
            print("Starting", suite, flush=True)
            print(run(*command, env=env).strip())
            extra = list(tmp.glob(f"{suite}-*.profraw"))
            if not extra or any(not f.stat().st_size for f in extra):
                raise RuntimeError(f"Missing or empty profiles for {suite}")
            profiles.extend(extra)
        if install_apk:
            # Run last because Android may reset the package's enabled setting.
            case = "safe::avd::archive_install_two_profiles"
            print("Starting", case, flush=True)
            extra = tmp / "archive-install.profraw"
            env = {**os.environ, "TRIM_SAFE_AVD":"emulator-5584", "TRIM_APK_AVD":"emulator-5584",
                   "LLVM_PROFILE_FILE":str(extra)}
            try:
                log = run(binary, "--ignored", "--exact", case, "--nocapture", env=env)
            except subprocess.CalledProcessError as exc:
                print(exc.output)
                raise
            if ("test result: ok. 1 passed" not in log or f"test {case} ... ok" not in log
                    or not extra.stat().st_size
                    or any(f"PASS native install {pkg}, {parts} APK hashes verified for both profiles" not in log
                           for pkg,parts in [("com.android.egg",1),("com.android.vending",7)])):
                raise RuntimeError("Missing two-profile APK recovery evidence")
            print(log.strip())
            profiles.append(extra)
        print(f"AVD profiles: {len(profiles)-1-int(corpus)-int(public_release)}")
    run(llvm/"llvm-profdata", "merge", "-sparse", *profiles, "-o", profile)
    data = run(llvm/"llvm-cov", "export", binary, *objects, f"-instr-profile={profile}", "-format=lcov")
    (OUT / (label+".lcov")).write_text(data, encoding="utf-8")
    return parse_lcov(data)


def parse_lcov(data):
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
    parser.add_argument("--avd", action="store_true", help="Windows only, disposable Api36 emulator-5584, access and task labs")
    parser.add_argument("--recovery", action="store_true", help="With --avd, disable and restore com.android.egg in user 0")
    parser.add_argument("--faults", action="store_true", help="With --avd, exercise rollback by disabling and re-enabling egg and dreams.basic in user 0")
    parser.add_argument("--install-apk", action="store_true", help="With --avd, unregister egg and vending with -k then reinstall from archive in profile 0")
    parser.add_argument("--fresh", action="store_true", help="Isolate the AVD suite in a new app directory. Only --recovery starts in safe mode")
    args = parser.parse_args()
    if args.install_apk and not args.avd:
        parser.error("--install-apk requires --avd")
    if args.fresh and not args.avd:
        parser.error("--fresh requires --avd")
    if (args.recovery or args.faults) and not args.avd:
        parser.error("--recovery and --faults require --avd")
    if args.avd and (os.name != "nt" or args.core_only):
        parser.error("--avd requires the desktop binary on Windows")
    if args.core_only and (args.apk_corpus or args.public_release):
        parser.error("Extra tests require the desktop test binary")
    host = re.search(r"^host: (.+)$", run("rustc","-vV"), re.M)[1]
    llvm = Path(run("rustc","--print","sysroot").strip())/"lib"/"rustlib"/host/"bin"
    OUT.mkdir(parents=True,exist_ok=True)
    with tempfile.TemporaryDirectory(dir=OUT) as directory:
        tmp = Path(directory)
        files = measure("trim-core", ["--lib"], "core", llvm, tmp)
        if not args.core_only:
            files.update(measure("CheKakDroidTrim", ["--bin","CheKakDroidTrim"], "desktop", llvm, tmp, args.apk_corpus, args.public_release, args.avd, args.recovery, args.fresh, args.faults, args.install_apk))
    summarize(files,args,host)


def summarize(files,args,host):
    core = {p.relative_to(ROOT).as_posix() for p in (ROOT/"core"/"src").rglob("*.rs") if p.name!="tests.rs"}
    groups = {"core":(core,80)}
    if not args.core_only:
        groups["critical"] = (CRITICAL | core,90)
    report = {"recovery":args.recovery,"avd":args.avd,"publicRelease":args.public_release,"apkCorpus":args.apk_corpus,"host":host,"rustc":run("rustc","-V").strip(),"groups":{},"files":files}
    report["fresh"] = args.fresh
    report["faults"] = args.faults
    report["installApk"] = args.install_apk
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
