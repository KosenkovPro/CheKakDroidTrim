"""Reconcile a normalized response log against the registry and inspect comparison."""
from collections import Counter
import json
from pathlib import Path
import sys


def check(calls, comparison, registry):
    names = {tool["name"] for tool in registry}
    if not names or len(names) != len(registry):
        raise ValueError("Empty or duplicate MCP registry")
    suites = ("matrix", "engines", "apk-view", "dex-index", "desktop", "twins", "linux")
    counts = {suite: Counter() for suite in suites}
    for line in calls.splitlines():
        suite, tool = line.split()
        if suite not in counts or tool not in names:
            raise ValueError(f"Unknown suite or tool: {line}")
        counts[suite][tool] += 1
    missing = names.difference(*counts.values())
    if missing:
        raise ValueError(f"Missing MCP tools: {sorted(missing)}")
    if not all(counts.values()):
        raise ValueError("Missing test suite")
    samples = {"inspect": Counter(), "CLI": Counter()}
    for line in comparison.splitlines():
        result, channel, tool = line.split()
        if result != "PASS" or channel not in samples or tool not in names:
            raise ValueError(f"Unexpected comparison result: {line}")
        samples[channel][tool] += 1
    inspect = counts["matrix"]
    if len(inspect) != 49 or inspect["cancel"] != 1 or any(n != 1 for n in inspect.values()):
        raise ValueError("Expected one matrix entry per inspect tool including cancel")
    if samples["inspect"] != inspect or samples["CLI"] != inspect - Counter(cancel=1):
        raise ValueError("Comparison does not match the inspect matrix")
    print(f"{len(names)} MCP tools, {len(samples['CLI'])} CLI pairs")
    print("| MCP | " + " | ".join(suites) + " |")
    print("|---|" + "---:|" * len(suites))
    for tool in registry:
        name = tool["name"]
        row = " | ".join(str(group[name] or "–") for group in counts.values())
        print(f"| `{name}` | {row} |")


if __name__ == "__main__":
    root = Path(__file__).resolve().parent
    registry = json.loads((root.parent / "mcp-tools.json").read_text(encoding="utf-8"))
    calls, comparison = sys.argv[1:]
    sys.stdout.reconfigure(encoding="utf-8")
    check(Path(calls).read_text(encoding="utf-8"), Path(comparison).read_text(encoding="utf-8"), registry)
