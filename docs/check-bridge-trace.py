"""Validate a completed bridge-lab.cjs --extended trace (one process at a time)."""
import argparse
from pathlib import Path
import re
from statistics import median


def report(path, *, after_failure=False, extended=False):
    runs = []
    for line in path.read_text(encoding="utf-8-sig").splitlines():
        if not line.startswith("trim-bridge"):
            continue
        entry = re.fullmatch(r"trim-bridge (Configured|Recovery|RecoveryLoaded|FinalRecovery|FinalLoaded|Setup|Navigation|Loaded|Ready|Dispatch|Emitted|Redelivery|Received|Synced|Reply) (\d+)ms", line)
        if not entry:
            raise ValueError("Unexpected bridge output or expired session")
        name, ms = entry.groups()
        if name == "Configured":
            runs.append({})
        if not runs or name in runs[-1]:
            raise ValueError("Missing or repeated milestone")
        runs[-1][name] = int(ms)
    expected = 10 if after_failure and not extended else 50
    if len(runs) != expected:
        raise ValueError(f"Expected {expected} starts, saw {len(runs)}")
    for number, row in enumerate(runs, 1):
        for name in ("Setup", "Navigation", "Loaded", "Ready", "Dispatch", "Emitted", "Received", "Synced", "Reply"):
            if name not in row:
                raise ValueError(f"Run {number} missing {name}")
        # A page may acknowledge readiness before WebView reports Finished.
        if not row["Configured"] <= row["Setup"] <= row["Navigation"] <= row["Loaded"]:
            raise ValueError(f"Unexpected page load order in run {number}")
        if not row["Ready"] <= row["Dispatch"] <= row["Received"] <= row["Synced"] <= row["Reply"]:
            raise ValueError(f"Unexpected dispatch order in run {number}")
        if not row["Dispatch"] <= row["Emitted"] <= row["Reply"]:
            raise ValueError(f"Unexpected emission time in run {number}")
        if "Redelivery" in row:
            if not row["Dispatch"] + 1999 <= row["Redelivery"] <= row["Received"]:
                raise ValueError(f"Unexpected redelivery in run {number}")
        for start, loaded in (("Recovery", "RecoveryLoaded"), ("FinalRecovery", "FinalLoaded")):
            if loaded in row and (start not in row or not row[start] <= row[loaded] <= row["Ready"]):
                raise ValueError(f"Unexpected {loaded} in run {number}")
        if "FinalRecovery" in row and ("Recovery" not in row or row["FinalRecovery"] < row["Recovery"]):
            raise ValueError(f"Unexpected recovery order in run {number}")
        if any(row[k] > row["Ready"] for k in ("Recovery","FinalRecovery") if k in row):
            raise ValueError(f"Recovery after readiness in run {number}")
        if after_failure:
            start = row.get("FinalRecovery", row.get("Recovery", row["Setup"]))
            if row["Ready"] - start < 5000 or row["Ready"] >= 60000:
                raise ValueError(f"Unexpected readiness delay in run {number}")
    print("Status redeliveries:", sum("Redelivery" in row for row in runs))
    print("Elapsed ms, min / median / max")
    print("Starts requiring recovery:", sum("Recovery" in row for row in runs),
          "including second attempts:", sum("FinalRecovery" in row for row in runs))
    for interface, rows in (("CLI", runs[::2]), ("MCP", runs[1::2])):
        for name in ("Ready", "Reply"):
            samples = [row[name] for row in rows]
            print(interface, name, min(samples), median(samples), max(samples))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("path", type=Path)
    parser.add_argument("--after-failure", action="store_true", help="Require a five-second preflight after recent browser loss.")
    parser.add_argument("--extended", action="store_true", help="Require 50 starts even in post-failure mode.")
    report(**vars(parser.parse_args()))
