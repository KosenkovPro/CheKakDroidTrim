"""Windows Api36 lab. Pause a real MCP pipe while WebView processes status."""
import json
import os
import subprocess
import sys
import threading
import time


def main():
    subprocess.run(["node", "-e", "require('./docs/tasks-lab.cjs').guard()"], check=True)
    exe = os.environ["TRIM_COVERAGE_EXE"]
    if "--before-window" in sys.argv:
        # A client requests the registry but never drains it. A pipelined call
        # must not launch the desktop behind a stalled discovery response.
        with subprocess.Popen(
            [exe, "--mcp", "--access", "inspect", "--allow-tools", "status"],
            env={**os.environ, "TRIM_BRIDGE_TRACE": "1"},
            stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
        ) as server:
            try:
                for index, (method, params) in enumerate([
                    ("resources/read", dict(uri="droidtrim://registry/tools")),
                    ("tools/call", dict(name="status")),
                ], 1):
                    request = dict(jsonrpc="2.0", method=method, id=index, params=params)
                    server.stdin.write(json.dumps(request).encode() + b"\n")
                server.stdin.flush()
                assert server.wait(timeout=12) == 3
                assert server.stdout.read(1) == b"{"
                assert b"trim-bridge " not in server.stderr.read()
                print("PASS stalled discovery blocks dispatch and exits 3 before window startup")
            finally:
                if server.poll() is None:
                    server.kill()
        return
    synced = threading.Event()
    with subprocess.Popen(
        [exe, "--mcp", "--access", "inspect", "--allow-tools", "packages,status"],
        env={**os.environ, "TRIM_BRIDGE_TRACE": "repeat" if "--repeat" in sys.argv else "1"},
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
            if "--eof" in sys.argv:
                for number in range(2, 34):
                    send("ping", {}, id=number)
                server.stdin.close()
                for number in range(2, 34):
                    assert json.loads(server.stdout.readline()) == dict(jsonrpc="2.0", id=number, result={})
                assert server.wait(timeout=10) == 0
                print("PASS 32 ordered pings at EOF")
                return
            # Clear saved UI filters so the response actually fills the pipe.
            page_args = dict(limit=500, query="", category="", risk="", state="")
            send("tools/call", dict(name="packages", arguments=page_args), id=2)
            first = server.stdout.read(1)
            assert first == b"{"
            if "--full-eof" in sys.argv:
                for number in range(3, 67):
                    send("ping", {}, id=number)
                server.stdin.close()
                time.sleep(1)
                assert json.loads(first + server.stdout.readline())["id"] == 2
                for number in range(3, 67):
                    assert json.loads(server.stdout.readline()) == dict(jsonrpc="2.0", id=number, result={})
                assert server.wait(timeout=10) == 0
                print("PASS all 64 queued responses drained at EOF")
                return
            if "--overflow" in sys.argv:
                for number in range(3, 68):
                    send("ping", {}, id=number)
                assert server.wait(timeout=12) == 3
                print("PASS 65 queued replies exceed limit, exit code 3")
                return
            if "--stalled-eof" in sys.argv:
                server.stdin.close()
                assert server.wait(timeout=12) == 3
                print("PASS EOF with unread output, exit code 3")
                return
            cycles = 5 if "--repeat" in sys.argv else 1
            for cycle in range(cycles):
                request = 2 + cycle * 3
                if cycle:
                    synced.clear()
                    send("tools/call", dict(name="packages", arguments=page_args), id=request)
                    first = server.stdout.read(1)
                    assert first == b"{"
                ping = "--ping" in sys.argv or cycles > 1
                if ping:
                    send("ping", {}, id=request + 2)
                send("tools/call", dict(name="status", arguments={}), id=request + 1)
                responsive = synced.wait(5)
                if "--disconnect" in sys.argv:
                    server.stdout.close()
                    code = server.wait(timeout=10)
                    assert responsive and code == 3, (responsive, code)
                    print("PASS closed pipe during large reply, exit code", code)
                    return
                page = first + server.stdout.readline()
                assert len(page) > 16384, len(page)
                if ping:
                    assert json.loads(server.stdout.readline()) == dict(jsonrpc="2.0", id=request + 2, result={})
                for expected, line in [(request, page), (request + 1, server.stdout.readline())]:
                    reply = json.loads(line)
                    assert reply["id"] == expected and not reply["result"]["isError"]
                status = json.loads(reply["result"]["content"][0]["text"])
                assert status["serial"] == "emulator-5584" and status["policy"] == "read"
                assert not status["busy"] and not status["stale"]
                print("Page bytes", len(page), "status processed before drain", responsive)
                assert responsive, f"WebView stalled on cycle {cycle + 1}"
            server.stdin.close()
            assert server.wait(timeout=10) == 0
        finally:
            timeout.cancel()
            if server.poll() is None:
                server.kill()
                server.wait()
            reader.join(5)


if __name__ == "__main__":
    main()
