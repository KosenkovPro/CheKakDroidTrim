"""Compare the desktop MCP and CLI package references without any Android devices."""
import json
import os
from pathlib import Path
import re
import subprocess
import threading


def isolated():
    lines = subprocess.check_output(["adb", "devices"], timeout=10).decode().strip().splitlines()
    if lines != ["List of devices attached"]:
        raise SystemExit("Expected an empty ADB list")


def main():
    isolated()
    app = os.environ["TRIM_COVERAGE_EXE"]
    flags = ["--access", "inspect", "--allow-tools", "knowledge"]
    args = {"detailed": True}
    cli = json.loads(subprocess.check_output(
        [app, "--call", "knowledge", json.dumps(args), *flags], timeout=60))
    isolated()
    with subprocess.Popen([app, "--mcp", *flags], stdin=subprocess.PIPE, stdout=subprocess.PIPE) as host:
        deadline = threading.Timer(90, host.kill)
        deadline.start()
        try:
            def send(method, params, **fields):
                msg = dict(jsonrpc="2.0", method=method, params=params, **fields)
                host.stdin.write(json.dumps(msg).encode() + b"\n")
                host.stdin.flush()
                if "id" in fields:
                    response = json.loads(host.stdout.readline())
                    assert response["id"] == fields["id"]
                    return response["result"]

            send("initialize", dict(protocolVersion="2025-11-25", capabilities={},
                 clientInfo=dict(name="offline-knowledge", version="1")), id=1)
            send("notifications/initialized", {})
            result = send("tools/call", dict(name="knowledge", arguments=args), id=2)
            assert not result["isError"]
            assert json.loads(result["content"][0]["text"]) == cli
            host.stdin.close()
            assert host.wait(timeout=10) == 0
        finally:
            deadline.cancel()
            if host.poll() is None:
                host.kill()
                host.wait()
    refs = [row["packageReference"] for row in cli["entries"] if row["packageReference"]]
    assert sum(r["kind"] == "aospManifest" for r in refs) == 16
    assert sum(r["kind"] == "playListing" for r in refs) == 20
    assert sum(r["kind"] == "aospSource" for r in refs) == 3
    assert sum(r["kind"] == "vendorDocumentation" for r in refs) == 12
    assert sum(r["kind"] == "integrationSource" for r in refs) == 3
    assert sum(r["kind"] == "community" for r in refs) == 4
    assert len(cli["entries"]) == 1000 and len(refs) == 971
    assert all(row["recovery"]["ru"] and row["recovery"]["en"] for row in cli["entries"])
    assert any(e["package"]=="com.huawei.hms" and not e["packageReference"] for e in cli["entries"])
    assert "inventory" not in cli and all("observation" not in row for row in cli["entries"])
    guide = (Path(__file__).resolve().parents[1] / "knowledge" / "README.md").read_text("utf-8")
    expected = dict(re.findall(r"^\| `([^\x60]+)` \| \[.+?\]\((https://\S+)\) \|$", guide, re.M))
    actual = {
        row["package"]: ref["url"] for row in cli["entries"]
        if (ref := row["packageReference"]) and ref["kind"] in {"vendorDocumentation", "aospSource", "integrationSource", "community"}
    }
    assert len(expected) == 22 and expected == actual
    print("PASS offline CLI and MCP", len(cli["entries"]), "records,", len(refs), "package references")


if __name__ == "__main__":
    main()
