"""Read-only CLI and MCP verification after check-kit.py on isolated Windows builds."""
import json
import os
from pathlib import Path
import re
import subprocess
import threading


def isolated():
    if subprocess.check_output(["adb", "devices"], timeout=10).strip() != b"List of devices attached":
        raise SystemExit("Expected an empty ADB list")


def main():
    isolated()
    app = Path(os.environ["TRIM_COVERAGE_EXE"])
    ident = json.loads(os.environ["TAURI_CONFIG"])["identifier"]
    if not re.fullmatch(r"store\.chekak\.droidtrim\.kittest\d+", ident) or ident.encode() not in app.read_bytes():
        raise SystemExit("Expected an isolated kit test build")
    root = Path(os.environ["LOCALAPPDATA"]) / ident / "recovery"
    before = set(root.iterdir())
    folder = max(root.glob("kit-*"), key=lambda path: path.stat().st_mtime_ns)
    manifest = json.loads((folder / "manifest.json").read_bytes())
    assert manifest["serial"] == "emulator-5584" and manifest["profile"] == 0
    assert manifest["packages"] == ["com.android.egg"]
    args = dict(serial=manifest["serial"], user=0, packages=manifest["packages"], snapshot=manifest["snapshot"])
    cases = [args, dict(args, verifyKit="../" + folder.name), dict(args, verifyKit=folder.name)]
    flags = ["--access", "inspect", "--allow-tools", "recovery_kit"]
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
                    return response

            send("initialize", dict(protocolVersion="2025-11-25", capabilities={},
                 clientInfo=dict(name="offline-kit", version="1")), id=1)
            send("notifications/initialized", {})
            tool, = send("tools/list", {}, id=2)["result"]["tools"]
            assert tool["name"] == "recovery_kit" and "verifyKit" in tool["inputSchema"]["required"]
            for i, request in enumerate(cases, 3):
                isolated()
                cli = subprocess.run([app, "--call", tool["name"], json.dumps(request), *flags],
                                     stdout=subprocess.PIPE, timeout=20)
                result = send("tools/call", dict(name=tool["name"], arguments=request), id=i)
                data = json.loads(cli.stdout)
                if request != cases[-1]:
                    assert cli.returncode == 2 and result["error"]["code"] == data["error"]["code"] == -32602
                    continue
                assert cli.returncode == 0 and not result["result"]["isError"]
                assert json.loads(result["result"]["content"][0]["text"]) == data
                assert data["manifest"] == manifest and data["kitId"] == folder.name
                assert data["verification"] == dict(matchesCurrent=True, mismatches=[])
            host.stdin.close()
            assert host.wait(timeout=10) == 0
        finally:
            deadline.cancel()
            if host.poll() is None:
                host.kill()
                host.wait()
    isolated()
    assert set(root.iterdir()) == before
    print("PASS offline kit verification, creation and traversal denied in CLI and MCP")


if __name__ == "__main__":
    main()
