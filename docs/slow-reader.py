"""Windows Api36 lab. Pause a real MCP pipe while WebView processes status."""
import json
import os
import subprocess
import sys
import threading


def main():
    subprocess.run(["node", "-e", "require('./docs/tasks-lab.cjs').guard()"], check=True)
    exe = os.environ["TRIM_COVERAGE_EXE"]
    synced = threading.Event()
    with subprocess.Popen(
        [exe, "--mcp", "--access", "inspect", "--allow-tools", "packages,status"],
        env={**os.environ, "TRIM_BRIDGE_TRACE": "1"},
        stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
    ) as server:
        def watch():
            for line in server.stderr:
                if line.startswith(b"trim-bridge Synced "):
                    synced.set()

        def send(method, params, **fields):
            message = dict(jsonrpc="2.0", method=method, params=params, **fields)
            server.stdin.write(json.dumps(message).encode() + b"\n")
            server.stdin.flush()

        reader = threading.Thread(target=watch, daemon=True)
        reader.start()
        timeout = threading.Timer(90, server.kill)
        timeout.start()
        try:
            send("initialize", dict(protocolVersion="2025-11-25", capabilities={},
                                    clientInfo=dict(name="slow-reader", version="1")), id=1)
            assert "result" in json.loads(server.stdout.readline())
            send("notifications/initialized", {})
            send("tools/call", dict(name="packages", arguments=dict(limit=500)), id=2)
            first = server.stdout.read(1)
            assert first == b"{"
            send("tools/call", dict(name="status", arguments={}), id=3)
            responsive = synced.wait(5)
            if "--disconnect" in sys.argv:
                server.stdout.close()
                code = server.wait(timeout=10)
                assert responsive and code == 3, (responsive, code)
                print("PASS closed pipe during large reply, exit code", code)
                return
            page = first + server.stdout.readline()
            assert len(page) > 16384, len(page)
            for expected, line in [(2, page), (3, server.stdout.readline())]:
                reply = json.loads(line)
                assert reply["id"] == expected and not reply["result"]["isError"]
            status = json.loads(reply["result"]["content"][0]["text"])
            assert status["serial"] == "emulator-5584" and status["policy"] == "read"
            server.stdin.close()
            assert server.wait(timeout=10) == 0
            print("Page bytes", len(page), "status processed before drain", responsive)
            assert responsive, "WebView blocked while the client paused stdout"
        finally:
            timeout.cancel()
            if server.poll() is None:
                server.kill()
                server.wait()
            reader.join(5)


if __name__ == "__main__":
    main()
