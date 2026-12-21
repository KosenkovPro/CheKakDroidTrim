"""Offline Windows lab test. Enter the same disposable password in both app dialogs."""
import json
from pathlib import Path
import subprocess
import sys
from threading import Timer


def offline():
    if subprocess.check_output(["adb", "devices"]).decode().strip().splitlines()[1:]:
        raise SystemExit("Disconnect all devices before the offline lab test")


offline()
app = "target/lab.exe"
split = "--split" in sys.argv
target = (dict(serial="emulator-5588", user=0, package="com.android.vending") if split else
          dict(serial="emulator-5584", user=0, package="com.android.egg"))
tool = "archive_transfer"
source = dict(**target, archiveId=sys.argv[1], action="export")
export = json.loads(subprocess.check_output([app, "--call", tool, json.dumps(source)], timeout=150))
assert export["mode"] == tool and export["archiveId"] == source["archiveId"]
with Path(export["path"]).open("rb") as f:
    assert f.readline().strip() == b"age-encryption.org/v1"
assert "passphrase" not in export
print("PASS CLI export", export["transferId"], flush=True)
offline()
server = subprocess.Popen([app,"--mcp"],stdin=subprocess.PIPE,stdout=subprocess.PIPE,text=True,encoding="utf-8")


def rpc(i, method, params):
    server.stdin.write(json.dumps(dict(jsonrpc="2.0",id=i,method=method,params=params))+"\n")
    server.stdin.flush()
    line = server.stdout.readline()
    if not line:
        raise RuntimeError(f'Missing MCP response {i}')
    reply = json.loads(line)
    assert reply["id"]==i
    return reply


timeout = Timer(150, server.kill)
timeout.start()
try:
    rpc(1,"initialize",{"protocolVersion":"2025-11-25","capabilities":{},"clientInfo":{"name":"offline-lab","version":"1"}})
    server.stdin.write('{"jsonrpc":"2.0","method":"notifications/initialized"}\n')
    tools = rpc(2,"tools/list",{})["result"]["tools"]
    assert tools == json.loads(Path("mcp-tools.json").read_text(encoding="utf-8"))
    args=dict(**target,action="import",transferId=export["transferId"])
    for i, key in enumerate(["passphrase","password","path"],3):
        invalid=rpc(i,"tools/call",dict(name=tool,arguments={**args,key:"rejected"}))
        assert invalid["error"]["code"]==-32602
    result=rpc(6,"tools/call",dict(name=tool,arguments=args))["result"]
    assert not result.get("isError"),result
    imported=json.loads(result["content"][0]["text"])
    assert imported["archiveId"]!=export["archiveId"]
    assert imported["files"]==export["files"]
    assert imported["verification"]==export["verification"]
    total = sum(f["bytes"] for f in imported["files"])
    if split:
        assert len(imported["files"]) > 1
        assert len(imported["verification"]["splitNames"]) == len(imported["files"]) - 1
        assert imported["reusedBytes"] <= total
    else:
        assert imported["reusedBytes"] == total
    assert "passphrase" not in imported
    print("PASS MCP import",len(tools),"tools",imported["archiveId"],imported["reusedBytes"],"bytes reused")
finally:
    timeout.cancel()
    server.stdin.close()
    server.wait(timeout=10)
