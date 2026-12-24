"""Verify ASM and the two Kotlin plugin references against pinned Maven Central archives.

Build-time evidence only. No plugin loading, extraction, Maven invocation or changes
to the installed classpath. Never construct a download URL from a JAR manifest.
"""
import argparse
from hashlib import sha256
from io import BytesIO
from pathlib import Path
import runpy
import urllib.request
from zipfile import ZipFile

audit = runpy.run_path(str(Path(__file__).with_name("audit-dex.py")))
VINE = "engines/vineflower-1.12.0.jar"
KOTLIN = "META-INF/plugins/vineflower-kotlin-0.1.0.jar"
ASM_POMS = {
    "asm": "2c9cceb951cc6586de8d9a16c672ad3e4c30b9c323028d7a3c3366560d5627b1",
    "asm-analysis": "2a29950910f99df7b19a5037eb3dc39beace9ca3a07855a63791e6dab3eb43a3",
    "asm-commons": "8a6e460eedf8cc7b85d33c756213e6a5f7875f4a8383d535d199f3211ec2355c",
    "asm-tree": "a72aaaf8dd051899fa089e783ec7d4827ac4d7d1876201c6deecbaa94a0dc956",
    "asm-util": "ad7ef390a46f8be68fcfa8ea101c9d7391f198ca9be1b2cb151d083b5fc1292f",
}
REFERENCES = {
    "vineflower-1.12.0-slim.jar": (
        "org/vineflower/vineflower/1.12.0/",
        "753fd20d0b33ebf20c327d076e437557da0d8b42f121e1983b9cbe2b5b3e0219",
        "b84face6835db94c13de1172817cb9ffc32003ce3aaa07304f15de9ecd384aa7",
        432,
    ),
    "annotations-24.0.0.jar": (
        "org/jetbrains/annotations/24.0.0/",
        "ff112f54ce874b8ae899cfd68f0315d96c9f406a338b8eca80c76d10e2e5a2f7",
        "ab878ddac3fab5e078f0da951eabd67fbeddd3d2af1739feb7f9471602755f0b",
        59,
    ),
}


def pinned(data, digest):
    if sha256(data).hexdigest() != digest:
        raise ValueError("Artifact SHA-256 mismatch")
    return data


def classes(data):
    with ZipFile(BytesIO(data)) as jar:
        if len(jar.infolist()) != len(jar.NameToInfo):
            raise ValueError("Duplicate archive entry")
        return {p: sha256(jar.read(p)).digest() for p in jar.namelist()
                if p.endswith(".class") and not p.startswith("META-INF/") and p != "module-info.class"}


def compare(reference, installed, expected):
    base = classes(reference)
    if not base or len(base) != expected:
        raise ValueError("Unexpected class count")
    if not base.items() <= classes(installed).items():
        raise ValueError("Missing or different class")


def fetch(url, digest, limit=2 << 20):
    with urllib.request.urlopen(url, timeout=30) as response:
        if response.url != url:
            raise ValueError("Unexpected repository redirect")
        data = response.read(limit + 1)
        if len(data) > limit:
            raise ValueError("Artifact exceeds size limit")
        return pinned(data, digest)


def compare_embedded_asm(reference, installed, expected):
    base = classes(reference)
    if len(base) != expected or not base:
        raise ValueError("Unexpected ASM class count")
    embedded = {name: digest for name, digest in classes(installed).items()
                if name.startswith("org/objectweb/asm/")}
    if embedded != base:
        raise ValueError("Embedded ASM class set or content changed")


def verify_embedded_asm(root):
    name = "jadx-1.5.7-all.jar"
    path = root / name
    if path.is_symlink() or path.stat().st_size > 256 << 20:
        raise ValueError("Unexpected JADX archive")
    installed = pinned(path.read_bytes(), dict(audit["pins"]())[name])
    url = "https://repo.maven.apache.org/maven2/org/ow2/asm/asm/9.11.1/asm-9.11.1"
    jar = fetch(url + ".jar", "ae4e6e10d59d0a1500317764b21881ad883f8550e33c66e6142f7032c6fb566c")
    pom = fetch(url + ".pom", "11fbc3d89590bf8a8c76012d4588aa03aacf54fbacfbe94b1e765a77f86c219a")
    compare_embedded_asm(jar, installed, 40)
    print(name, "40 identical ASM 9.11.1 base classes", audit["pom_metadata"](pom)["directLicenses"])


def verify_asm(root):
    pins = dict(audit["pins"]())
    for module, pom_digest in ASM_POMS.items():
        name = f"{module}-9.5"
        path = root / "engines" / (name + ".jar")
        if path.is_symlink() or path.stat().st_size > 1 << 20:
            raise ValueError(f"Unexpected {name} file")
        digest = pins["engines/" + name + ".jar"]
        local = pinned(path.read_bytes(), digest)
        url = f"https://repo.maven.apache.org/maven2/org/ow2/asm/{module}/9.5/{name}"
        if local != fetch(url + ".jar", digest):
            raise ValueError(f"Unexpected {name} content")
        pom = fetch(url + ".pom", pom_digest)
        print(name, "identical JAR", audit["pom_metadata"](pom)["directLicenses"])


def verify(root):
    path = root / VINE
    if path.is_symlink() or path.stat().st_size > 16 << 20:
        raise ValueError("Unexpected Vineflower archive")
    outer = pinned(path.read_bytes(), dict(audit["pins"]())[VINE])
    with ZipFile(BytesIO(outer)) as jar:
        plugin = jar.read(KOTLIN)
    manifest = audit["inspect"](plugin, KOTLIN, {}, [], nested=True)
    if manifest.get("manifestReferences") != list(REFERENCES):
        raise ValueError("Review changed Kotlin Class-Path")
    for name, (directory, digest, pom_digest, expected) in REFERENCES.items():
        url = "https://repo.maven.apache.org/maven2/" + directory
        archive = fetch(url + name, digest)
        pom = fetch(url + name.removesuffix(".jar").removesuffix("-slim") + ".pom", pom_digest)
        licenses = audit["pom_metadata"](pom)["directLicenses"]
        compare(archive, outer if name.startswith("vineflower-") else plugin, expected)
        print(name, expected, "identical base classes", licenses)



if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", required=True, type=Path)
    root = parser.parse_args().root
    verify(root)
    verify_asm(root)
    verify_embedded_asm(root)
