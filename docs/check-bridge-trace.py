"""Validate a completed bridge-lab.cjs --extended trace (one process at a time)."""
from pathlib import Path
import re
from statistics import median
import sys


def report(path):
    runs = []
    for line in path.read_text(encoding="utf-8-sig").splitlines():
        if not line.startswith("trim-bridge"):
            continue
        entry = re.fullmatch(r"trim-bridge (Configured|Recovery|RecoveryLoaded|FinalRecovery|FinalLoaded|Setup|Navigation|Loaded|Ready|Dispatch|Emitted|Received|Synced|Reply) (\d+)ms", line)
        if not entry:
            raise ValueError("Unexpected bridge output or expired session")
        name, ms = entry.groups()
        if name == "Configured":
            runs.append({})
        if not runs or name in runs[-1]:
            raise ValueError("Missing or repeated milestone")
        runs[-1][name] = int(ms)
    if len(runs) != 50:
        raise ValueError(f"Expected 50 starts, saw {len(runs)}")
    for number, row in enumerate(runs, 1):
        for name in ("Setup", "Navigation", "Loaded", "Ready", "Dispatch", "Emitted", "Received", "Synced", "Reply"):
            if name not in row:
                raise ValueError(f"Run {number} missing {name}")
        if not row["Configured"] <= row["Ready"] <= row["Dispatch"] <= row["Received"] <= row["Synced"] <= row["Reply"]:
            raise ValueError(f"Unexpected dispatch order in run {number}")
        if not row["Dispatch"] <= row["Emitted"] <= row["Reply"]:
            raise ValueError(f"Unexpected emission time in run {number}")
        for start, loaded in (("Recovery", "RecoveryLoaded"), ("FinalRecovery", "FinalLoaded")):
            if loaded in row and (start not in row or not row[start] <= row[loaded] <= row["Ready"]):
                raise ValueError(f"Unexpected {loaded} in run {number}")
        if "FinalRecovery" in row and ("Recovery" not in row or row["FinalRecovery"] < row["Recovery"]):
            raise ValueError(f"Unexpected recovery order in run {number}")
        if any(row[k] > row["Ready"] for k in ("Recovery","FinalRecovery") if k in row):
            raise ValueError(f"Recovery after readiness in run {number}")
    print("Elapsed ms, min / median / max")
    print("Starts requiring recovery:", sum("Recovery" in row for row in runs),
          "including second attempts:", sum("FinalRecovery" in row for row in runs))
    for interface, rows in (("CLI", runs[::2]), ("MCP", runs[1::2])):
        for name in ("Ready", "Reply"):
            samples = [row[name] for row in rows]
            print(interface, name, min(samples), median(samples), max(samples))


if __name__ == "__main__":
    report(Path(sys.argv[1]))
