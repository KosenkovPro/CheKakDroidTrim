"""Exercise optional method engines against the Api36 com.android.egg quality corpus."""
import json
import os
from pathlib import Path
import subprocess

SERIAL = "emulator-5584"


def cmd(*args):
    return subprocess.check_output(args, timeout=300).decode().strip()


def call(name, **args):
    return json.loads(cmd(os.getenv("TRIM_COVERAGE_EXE","target/lab.exe"), "--call", name, json.dumps(args)))


def main():
    assert cmd("adb", "devices").splitlines()[1:] == [SERIAL + "\tdevice"]
    for key, value in [("ro.kernel.qemu", "1"), ("ro.boot.qemu.avd_name", "Api36"), ("sys.boot_completed", "1")]:
        assert cmd("adb", "-s", SERIAL, "shell", "getprop", key) == value
    if os.environ.get("TRIM_OFFLINE") == "1":
        # Do not call either installer, including when a dependency is absent.
        print("Offline run with preinstalled engines", flush=True)
    else:
        setup = call("dex_engines_setup")
        assert setup["installed"] and len(setup["artifacts"]) == 2
    base = dict(serial=SERIAL, user=0, package="com.android.egg")
    for fragment in ["SnapshotStateObserver$ObservedScopeMap;->recordInvalidation(",
                     "AndroidParagraphIntrinsics;-><init>(",
                     "foundation/text/BasicTextKt;->BasicText-RWo7tUw(",
                     "material/TextKt;->Text--4IGK_g("]:
        methods = call("dex_methods", query=fragment, **base)
        selected = [r for r in methods["rows"] if "Kt;" not in fragment or "(Ljava/lang/String;" in r["descriptor"]]
        assert len(selected) == 1, [r["descriptor"] for r in selected]
        row = selected[0]
        view = call("dex_compare", dex=row["dex"], descriptor=row["descriptor"],
                    run=methods["run"], engines=True, **base)
        if os.environ.get("TRIM_AUDIT") == "1":
            out = Path(os.environ.get("TRIM_AUDIT_DIR","target/effects-audit"))
            out.mkdir(exist_ok=True)
            (out/(fragment.split("->")[1].split("(")[0].replace("<init>", "constructor")+".json")).write_text(json.dumps(view),encoding="utf-8")
        alt = view["alternatives"]
        assert view["smali"] and view["body"]
        assert alt.get("descriptor") == row["descriptor"], alt.get("conversionFailure") or alt.get("failure")
        assert view["quality"] == "stub"
        retry = view["jadxRetry"]
        print("FALLBACK", retry["quality"], len(retry.get("java", "")), flush=True)
        assert not retry["verified"] and retry["variant"] == "fallback"
        assert retry["java"] and retry["quality"] != "stub"
        assert view["review"]["preferred"] in ("cfr","vineflower","smali"),view["review"]
        assert view["review"]["verified"] is False
        assert view["controlFlow"]["calls"] > 0
        assert isinstance(alt["sameHandlerSequence"],bool)
        if not alt["sameHandlerSequence"]:
            assert view["review"]["preferred"] == "smali"
        vf = alt["vineflower"]
        assert vf["syntaxErrors"] == 0
        if "<init>" in fragment:
            site, = view["allocationThrows"]
            assert not view["allocationScanLimited"]
            assert site["allocationPc"] == 0x69a and site["throwPc"] == 0x69c
            assert site["throwValue"] == "null" and site["throwRegister"] == 43
            assert site["type"].endswith("/PlaceholderSpan;")
            # Vineflower 1.12.0 can emit only comments for an unsupported constructor.
            # A syntactically valid stub must never be reported as parsed.
            assert vf["status"] == "stub" and vf["stubMarker"]
            assert "couldn't be decompiled" in vf["source"].lower()
            retry = alt["vineflowerRetry"]
            assert retry["status"] == "pseudocode" and not retry["stubMarker"]
            assert retry["explicitCatchAll"] == 5
            assert retry["syntaxErrors"] == 0 and retry["declarations"] == 1
            assert len(retry["uninitializedAllocations"]) == 1
            assert retry["uninitializedAllocations"][0]["type"].endswith("/PlaceholderSpan")
            assert "DroidTrimPseudo.allocateWithoutConstructor(PlaceholderSpan.class)" in retry["source"]
            assert "throw null;" in retry["source"]
            print("Vineflower retry", retry["status"], len(retry["source"]), flush=True)
        else:
            assert "vineflowerRetry" not in alt
            assert vf["status"] == "parsed" and not vf["stubMarker"]
        assert alt["vineflower"]["declarations"] == 1
        assert alt["cfr"]["status"] in ("parsed", "syntaxError")
        if alt["cfr"]["status"] == "syntaxError":
            assert alt["cfr"]["diagnostics"] and alt["cfr"]["syntaxErrors"] > 0
        if "Kt;" in fragment:
            assert fragment.split("->")[1][:-1] in alt["aliases"].values()
        print(fragment, view["quality"], [(k, alt[k]["status"], alt[k].get("syntaxErrors"),
              len(alt[k].get("source", ""))) for k in ("cfr", "vineflower")], flush=True)


if __name__ == "__main__":
    main()
