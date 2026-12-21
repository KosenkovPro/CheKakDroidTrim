"""Target-specific CycloneDX 1.6 inventory of the locked Cargo build graph."""
from argparse import ArgumentParser
import hashlib
import json
from pathlib import Path
import re
import subprocess
import tomllib

ROOT = Path(__file__).resolve().parents[1]
REGISTRY = "registry+https://github.com/rust-lang/crates.io-index"
TARGETS = {
    "x86_64-pc-windows-msvc", "aarch64-pc-windows-msvc",
    "x86_64-apple-darwin", "aarch64-apple-darwin",
    "x86_64-unknown-linux-gnu", "aarch64-unknown-linux-gnu",
}


def inventory(graph, lock, target):
    locked = {(p["name"], p["version"], p.get("source")): p
              for p in tomllib.loads(lock.decode())["package"]}
    root = graph["resolve"]["root"]
    packages = {p["id"]: p for p in graph["packages"]}
    nodes = {node["id"]: node for node in graph["resolve"]["nodes"]}

    def ref(key):
        p = packages[key]
        if p["source"] is None:
            if key not in graph["workspace_members"]:
                raise ValueError(f"Untracked path dependency {p['name']}")
            return f"workspace:{p['name']}@{p['version']}"
        if p["source"] != REGISTRY:
            raise ValueError(f"Unsupported source for {p['name']}")
        return f"pkg:cargo/{p['name']}@{p['version'].replace('+', '%2B')}"

    components, edges = {}, {}
    pending = [root]
    while pending:
        key = pending.pop()
        if key in edges:
            continue
        p = packages[key]
        entry = locked[p["name"], p["version"], p["source"]]
        node = nodes[key]
        component = {"type": "application" if key == root else "library",
                     "bom-ref": ref(key), "name": p["name"], "version": p["version"]}
        if p["source"]:
            checksum = entry.get("checksum", "")
            if not re.fullmatch("[0-9a-f]{64}", checksum):
                raise ValueError(f"Missing SHA-256 for {ref(key)}")
            component["purl"] = ref(key)
            component["hashes"] = [{"alg": "SHA-256", "content": checksum}]
        if p.get("license"):
            component["licenses"] = [{"expression": re.sub(r"\s*/\s*", " OR ", p["license"])}]
        kinds = {}
        for dep in node["deps"]:
            for kind in dep["dep_kinds"]:
                if kind["kind"] == "dev":
                    continue
                if kind["kind"] not in (None, "build"):
                    raise ValueError("Unexpected Cargo dependency kind")
                kinds.setdefault(dep["pkg"], set()).add(kind["kind"] or "normal")
        properties = [{"name": "cargo:features", "value": ",".join(sorted(node["features"]))}]
        builds = sorted(ref(k) for k, v in kinds.items() if "build" in v)
        if builds:
            properties.append({"name": "cargo:build-dependencies", "value": ",".join(builds)})
        component["properties"] = properties
        components[key] = component
        edges[key] = {"ref": ref(key), "dependsOn": sorted(map(ref, kinds))}
        pending.extend(kinds)
    if len(set(map(ref, components))) != len(components):
        raise ValueError("Duplicate component identity")
    return {
        "bomFormat": "CycloneDX", "specVersion": "1.6", "version": 1,
        "metadata": {"component": components.pop(root), "properties": [
            {"name": "cargo:target", "value": target},
            {"name": "cargo:lock-sha256", "value": hashlib.sha256(lock.replace(b"\r\n", b"\n")).hexdigest()},
            {"name": "cargo:scope", "value": "Cargo resolution for normal and build dependencies excluding dev edges"},
        ]},
        "components": sorted(components.values(), key=lambda c: c["bom-ref"]),
        "dependencies": sorted(edges.values(), key=lambda e: e["ref"]),
    }


def generate(target, directory):
    metadata = subprocess.check_output(
        ["cargo", "metadata", "--locked", "--format-version", "1",
         "--filter-platform", target], cwd=ROOT)
    bom = inventory(json.loads(metadata), (ROOT / "Cargo.lock").read_bytes(), target)
    app = bom["metadata"]["component"]
    config = json.loads((ROOT / "tauri.conf.json").read_bytes())
    if app["version"] != config["version"] or app["name"] != config["productName"]:
        raise ValueError("Inconsistent package metadata")
    directory.mkdir(exist_ok=True, parents=True)
    file = directory / f"{app['name']}_{app['version']}_{target}.cdx.json"
    file.write_bytes((json.dumps(bom, indent=2, sort_keys=True) + "\n").encode())
    print(file.name, len(bom["components"]), "dependencies")


if __name__ == "__main__":
    parser = ArgumentParser(description=__doc__)
    parser.add_argument("target", choices=sorted(TARGETS))
    parser.add_argument("directory", type=Path)
    args = parser.parse_args()
    generate(args.target, args.directory)
