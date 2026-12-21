"""Verify the shipped CLI and reference-only MCP over stdio, without ADB or a desktop."""
import json
from pathlib import Path
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[1]


def read(name):
    return (ROOT / name).read_text(encoding="utf-8")


def check(command):
    def launch(*args, data=b""):
        return subprocess.run([*command, *args], input=data, stdout=subprocess.PIPE,
                              check=True, timeout=60).stdout.decode("utf-8")

    def cli(*args):
        return json.loads(launch(*args))

    registry = json.loads(read("mcp-tools.json"))
    names = [tool["name"] for tool in registry]
    assert len(names) == len(set(names)) == 82
    assert cli("--permissions")["tools"] == names
    limited = cli("--permissions", "--access", "inspect", "--allow-tools", "status")
    assert limited == {"mode": "inspect", "allowList": True, "tools": ["status"]}
    flags = ["--access", "reference"]
    policy = cli("--permissions", *flags)
    assert policy == {"mode": "reference", "allowList": False, "tools": []}
    prompts = cli("--reference", "prompts/list")["prompts"]
    assert len(prompts) == 5
    requests = []

    def queue(method, **params):
        requests.append(dict(jsonrpc="2.0", method=method, id=len(requests)+1, params=params))

    queue("initialize", protocolVersion="2025-11-25", capabilities={},
          clientInfo={"name": "package-test", "version": "1", "access": "full"})
    queue("tools/list")
    queue("tools/call", name="status", arguments={})
    queue("resources/list")
    queue("prompts/list")
    guides = {"ru": read("docs/MCP.md"), "en": read("docs/EN.md")}
    for language in guides:
        queue("resources/read", uri="droidtrim://guide/"+language)
    queue("resources/read", uri="droidtrim://registry/tools")
    for name in names:
        queue("resources/read", uri="droidtrim://tools/"+name)
    args = {"package": "org.trim.lab", "other": "org.trim.other", "snapshot": "123-test.json"}
    for prompt in prompts:
        required = {a["name"]: args[a["name"]] for a in prompt["arguments"] if a["required"]}
        for language in guides:
            queue("prompts/get", name=prompt["name"], arguments=dict(required, language=language))
    queue("tools/list")
    lines = [json.dumps(req) for req in requests]
    lines.insert(1, json.dumps(dict(jsonrpc="2.0", method="notifications/initialized")))
    result = launch("--mcp", *flags, data=("\n".join(lines)+"\n").encode())
    replies = [json.loads(row) for row in result.split("\n") if row.strip()]
    assert len(replies) == len(requests)
    for req, reply in zip(requests, replies):
        assert reply["jsonrpc"] == "2.0" and reply["id"] == req["id"]
        if req["method"] == "tools/call":
            assert reply["error"]["code"] == -32602
            continue
        value = reply["result"]
        if req["method"] == "initialize":
            assert value["serverInfo"] == dict(name="CheKakDroidTrim", version=json.loads(read("tauri.conf.json"))["version"])
            assert set(value["capabilities"]) == {"tools", "prompts", "resources"}
        elif req["method"] == "tools/list":
            assert value == {"tools": [], "_meta": {"store.chekak/access": policy}}
        elif req["method"] == "prompts/list":
            assert value["prompts"] == prompts
        elif req["method"] == "resources/list":
            assert len(value["resources"]) == 3
        elif req["method"] == "resources/read":
            entry, = value["contents"]
            uri = req["params"]["uri"]
            assert entry["uri"] == uri
            name = uri.rsplit("/", 1)[1]
            if name in guides:
                assert entry["text"].replace("\r\n", "\n") == guides[name]
            else:
                assert json.loads(entry["text"]) == (registry if name == "tools" else registry[names.index(name)])
        elif req["method"] == "prompts/get":
            msg, = value["messages"]
            assert msg["role"] == "user"
            expected = "Read only" if req["params"]["arguments"]["language"] == "en" else "Только чтение"
            assert expected in msg["content"]["text"]
    print(f"PASS package CLI and reference MCP, {len(replies)} responses, {len(names)} schemas")


if __name__ == "__main__":
    if not __debug__ or len(sys.argv) < 2:
        raise SystemExit("Run python packaging/check-reference.py <executable> [launcher arguments]")
    check(sys.argv[1:])
