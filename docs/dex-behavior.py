"""Compare original and recovered methods from built-in, locally generated fixtures only."""
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile
from urllib.request import url2pathname
from zipfile import ZipFile

ROOT = Path(__file__).resolve().parents[1]
# This harness never accepts APKs, DEX files, Java sources or descriptors from the caller.
CASES = [
    ("branch", "return x < 0 ? -x : x + y;"),
    ("loop", "int a=y; for(int i=0;i<(x&31);i++) a=a*31+i; return a;"),
    ("dense", "switch(x){case -1:return y; case 0:return 9; case 1:return -y; default:return x;}"),
    ("sparse", "switch(y){case -1000:return -x; case 7:return 0; case 65535:return x; default:return y;}"),
    ("array", "int[] v={x,y,x+y,x-y}; return v[(x^y)&3];"),
    ("catch", "try{return x/y;}catch(ArithmeticException e){return 73;}"),
    ("exception", "if(x==y) throw new IllegalArgumentException(); return x/y;"),
    ("finally", "int a=x; try{a+=81/y;}catch(ArithmeticException e){a=-1;}finally{a+=9;} return a;"),
    ("wide", "long a=(long)x*y; return (int)(a ^ (a >>> 32));"),
    ("narrow", "return ((byte)x) + ((short)y) - ((char)x);"),
    ("nested", "int r=x; for(int i=0;i<5;i++){for(int j=0;j<(y&7);j++){if(i==j)continue; r+=i*j;}} return r;"),
    ("guard", "if(y==0 || x/y<2) return 4; return x%y;"),
    ("bounds", "int[] a={x,y}; try{return a[x];}catch(IndexOutOfBoundsException e){return -7;}"),
    ("shift", "return (x<<y) | (x>>>-y);"),
    ("strings", 'return Integer.toString(x).length()+String.valueOf(y).indexOf("7");'),
    ("break", "int i=0; do{if(i==y)break; i++;}while(i<(x&31)); return i;"),
    ("fallthrough", "switch(x){case 0:y+=7;case 1:y*=2;break;default:y-=5;} return y;"),
    ("float", "return (int)((double)x/(double)y);"),
    ("construct", "StringBuilder b=new StringBuilder(16); b.append(x); b.append(y); return b.reverse().toString().hashCode();"),
    ("handlers", "try{try{return new int[]{x,y}[x]/y;}catch(ArithmeticException e){return 91;}}catch(IndexOutOfBoundsException e){return 23;}"),
    ("alias", "int[] a={x,y}; int[] b=a; b[0]+=b[1]++; return a[0]*31+a[1];"),
    ("references", "String a=String.valueOf(x); String b=y==0?null:String.valueOf(y); return a.equals(b)?1:a.compareTo(b);"),
    ("identity", "String a=new String(String.valueOf(x)); String b=x==y?a:new String(a); return a==b?x:y;"),
    ("mutation", "int[] a={x,y}; int i=x&1; a[i] += a[1-i]++; return a[0]-a[1];"),
    ("constructor", "a[0]+=a[1]; a[1]=81/a[1];"),
    ("refReturn", "a[0]++; if(s==null)return null; a[1]+=s.length(); return s.concat(Integer.toString(a[0]));"),
]
VALUES = [-2147483648, -2147483647, -65536, -1000, -32, -7, -2, -1,
          0, 1, 2, 3, 7, 15, 31, 32, 127, 128, 65535, 2147483647]


def run(*cmd, timeout=90):
    return subprocess.run(cmd, check=True, timeout=timeout, capture_output=True, encoding="utf-8",
                          errors="replace").stdout


def compile_java(folder, *files, cp=None):
    folder.mkdir(exist_ok=True)
    run("javac", "-proc:none", "-encoding", "UTF-8", "-classpath", cp or folder,
        "-d", folder, *files)


def observe(folder, i):
    result = run("java", "-Xmx64m", "-cp", folder, f"lab.Probe{i}", timeout=8)
    rows = result.splitlines()
    if len(rows) != len(VALUES)**2:
        raise ValueError("Missing or unexpected output")
    return rows


def check_asm_loads(trace, cp):
    # This JVM only ran the corpus. EngineOrigins runs in separate processes
    # so its deliberate loading of every duplicate cannot affect this result.
    archives = {Path(p).name: Path(p) for p in cp.split(os.pathsep)}
    owners = {}
    with ZipFile(archives["asm-9.5.jar"]) as jar:
        for path in jar.namelist():
            if path.startswith("org/objectweb/asm/") and path.endswith(".class"):
                owners[path[:-6].replace("/", ".")] = archives["asm-9.5.jar"]
    loaded = set()
    for line in trace.read_text(encoding="utf-8", errors="replace").splitlines():
        match = re.search(r"\] (org\.objectweb\.asm\.[\w$]+) source: (.*)$", line)
        if not match:
            continue
        name, url = match.groups()
        if (name not in owners or not url.startswith("file:") or
                not owners[name].samefile(url2pathname(url[5:]))):
            raise RuntimeError(f"Unexpected ASM core load: {line}")
        loaded.add(name)
    if not {"org.objectweb.asm.ClassReader", "org.objectweb.asm.ClassWriter"} <= loaded:
        raise RuntimeError("Missing ASM class loading evidence")
    print("Corpus ASM core classes from asm-9.5.jar:", len(loaded), flush=True)


def plugin_fixtures(tmp, fixture):
    folder = fixture / "plugins"
    folder.mkdir()
    with ZipFile(fixture / "0.apk") as base:
        dex = base.read("classes.dex")
    (folder / "direct.dex").write_bytes(dex)
    for ext in ("apkm", "apks", "xapk"):
        with ZipFile(folder / ("sample." + ext), "x") as archive:
            archive.write(fixture / "0.apk", "base.apk")
            archive.write(fixture / "1.apk", "feature.apk")
            if ext == "apkm":
                archive.writestr("info.json", json.dumps({"apkm_version": 1}))
            if ext == "xapk":
                archive.writestr("manifest.json", json.dumps({
                    "xapk_version": 2, "split_apks": [
                        {"id": "base", "file": "base.apk"},
                        {"id": "feature", "file": "feature.apk"}]}))
            archive.writestr("extra/readme.txt", "local synthetic fixture")
    # BundleConfig.bundletool.version, nested length-delimited protobuf fields.
    with ZipFile(folder / "sample.aab", "x") as bundle:
        bundle.writestr("BundleConfig.pb", b"\x0a\x08\x12\x061.17.2")
        bundle.writestr("base/dex/classes.dex", dex)
    source = tmp / "JavaProbe.java"
    source.write_text("package lab; public class JavaProbe {"
                      "public static int chosen(){return 317;}}", encoding="utf-8")
    run("javac", "-proc:none", "--release", "8", "-d", folder, source)
    with ZipFile(folder / "sample.jar", "x") as jar:
        jar.write(folder / "lab/JavaProbe.class", "lab/JavaProbe.class")
    with ZipFile(folder / "sample.aar", "x") as aar:
        aar.write(folder / "sample.jar", "classes.jar")
    (folder / "aliases.tiny").write_text(
        "tiny\t2\t0\toriginal\tnamed\nc\tlab/Case0\tlab/MappedProbe\n", encoding="utf-8")
    for cls, annotation in [
        ("RawProbe", ""),
        ("MetaProbe", '.annotation runtime Lkotlin/Metadata;\n'
                      '    k = 0x1\n    mv = {0x1, 0x9, 0x0}\n'
                      '    d1 = @DATA1@\n    d2 = @DATA2@\n.end annotation\n'),
        ("DebugProbe", '.annotation build Lkotlin/jvm/internal/SourceDebugExtension;\n'
                       '    value = {"SMAP\\nTrace.kt\\nKotlin\\n*S Kotlin\\n*F\\n'
                       '+ 1 Trace.kt\\nlab/FromDebug\\n*L\\n1#1,4:1\\n*E\\n"}\n.end annotation\n'),
    ]:
        (folder / (cls + ".smali")).write_text(
            f".class public Llab/{cls};\n.super Ljava/lang/Object;\n{annotation}"
            ".method public static chosen()I\n    .registers 1\n    const/16 v0, 0x13d\n"
            "    return v0\n.end method\n", encoding="utf-8")


def exercise(tmp):
    cp = os.environ["TRIM_CHECKED_CLASSPATH"]
    subprocess.run([sys.executable, "-I", ROOT / "packaging/audit-dex.py", "--from-loader"],
                   check=True)
    sdk = Path(os.environ["ANDROID_HOME"])
    d8 = sdk / "build-tools" / os.environ.get("TRIM_BUILD_TOOLS", "36.0.0") / "lib/d8.jar"
    original = tmp/"original"
    values = ",".join(map(str, VALUES))
    sources = []
    descriptors = []
    for i, (name, body) in enumerate(CASES):
        if name == "constructor":
            signature = f"public Case{i}(int[] a)"
            descriptor = "<init>([I)V"
            invoke = f'new Case{i}(a); System.out.print("constructed");'
        elif name == "refReturn":
            signature = "public static String transform(String s,int[] a)"
            descriptor = "transform(Ljava/lang/String;[I)Ljava/lang/String;"
            invoke = f"System.out.print(Case{i}.transform(y==0?null:Integer.toString(x),a));"
        else:
            signature = "public static int value(int x,int y)"
            descriptor = "value(II)I"
            invoke = f"System.out.print(Case{i}.value(x,y));"
        descriptors.append(descriptor)
        source = tmp/f"Case{i}.java"
        source.write_text(f"package lab; public final class Case{i} {{"
                          f"{signature}{{{body}}}}}", encoding="utf-8")
        probe = tmp/f"Probe{i}.java"
        probe.write_text(
            f"package lab; public class Probe{i} {{public static void main(String[] args) {{"
            f"int[] v={{{values}}}; for(int x:v) for(int y:v) {{int[] a={{x,y}};"
            f"try{{{invoke}}}"
            "catch(RuntimeException e){System.out.print(e.getClass().getName());}"
            'System.out.println(java.util.Arrays.toString(a));}}}',
            encoding="utf-8")
        sources.extend((source, probe))
    (tmp/"descriptors.txt").write_text("\n".join(descriptors), encoding="utf-8")
    compile_java(original, *sources)
    for dex in range(4):
        part = tmp/f"part{dex}"
        part.mkdir()
        indices = range(dex * 6, (dex + 1) * 6 if dex < 3 else len(CASES))
        run("java", "-cp", d8, "com.android.tools.r8.D8", "--min-api", "26",
            "--output", part, *(original/"lab"/f"Case{i}.class" for i in indices))
        (part/"classes.dex").rename(tmp/f"code{dex}.dex")
    fixture = Path(os.environ["TRIM_TEST_SPLIT"])
    with ZipFile(fixture/"0.apk", "x") as base:
        base.write(tmp/"code0.dex", "classes.dex")
        base.write(tmp/"code1.dex", "classes2.dex")
    with ZipFile(fixture/"1.apk", "x") as split:
        split.write(tmp/"code2.dex", "classes.dex")
        split.write(tmp/"code3.dex", "classes2.dex")
    plugin_fixtures(tmp, fixture)
    adapter = tmp/"adapter"
    compile_java(adapter, ROOT/"docs/CorpusView.java", ROOT/"docs/AllocationCases.java", ROOT/"src/MethodView.java",
                 ROOT/"src/EngineView.java", cp=cp)
    print(run("java", "-cp", str(adapter)+os.pathsep+cp, "AllocationCases"),flush=True)
    run("java", "-Xmx1024m", "-Xlog:class+load=info:file=corpus-load.log", "-cp",
        str(adapter)+os.pathsep+cp, "CorpusView", timeout=240)
    check_asm_loads(tmp/"corpus-load.log", cp)
    print("case jadx cfr vineflower", flush=True)
    failed = []
    for i, (name, _) in enumerate(CASES):
        ref = observe(original, i)
        view = json.loads((tmp/f"result{i}.json").read_text(encoding="utf-8"))
        alt = json.loads((tmp/f"engines{i}.json").read_text(encoding="utf-8"))
        assert alt["descriptor"] == f"Llab/Case{i};->{descriptors[i]}"
        assert descriptors[i] in view["smali"] and view["instructions"] > 0
        statuses = []
        for engine in ("jadx", "cfr", "vineflower"):
            if engine == "jadx":
                status = view["quality"]
                text = f"package lab; public final class Case{i} {{\n{view.get('java','')}\n}}"
            else:
                status = alt[engine]["status"]
                text = alt[engine].get("source", "")
            if status not in ("parsed", "noMarkers"):
                statuses.append(status)
                continue
            folder = tmp/f"{engine}{i}"
            folder.mkdir()
            source = folder/f"Case{i}.java"
            source.write_text(text, encoding="utf-8")
            try:
                compile_java(folder, source, tmp/f"Probe{i}.java")
            except subprocess.CalledProcessError as e:
                print(e.stderr[:320], flush=True)
                statuses.append("compileError")
                continue
            actual = observe(folder, i)
            diffs = sum(a != b for a,b in zip(ref, actual))
            if diffs:
                first = next(n for n, (a, b) in enumerate(zip(ref, actual)) if a != b)
                print(name, engine, "input", VALUES[first//len(VALUES)], VALUES[first%len(VALUES)],
                      "expected", ref[first], "got", actual[first], text, view["smali"], flush=True)
            statuses.append(f"diff:{diffs}" if diffs else "ok")
        print(name, *statuses, flush=True)
        if statuses != ["ok", "ok", "ok"]:
            failed.append(name)
    if failed:
        raise RuntimeError(f"Missing, uncompilable or divergent output: {failed}")


if __name__ == "__main__":
    with tempfile.TemporaryDirectory() as work:
        try:
            for option in ("_JAVA_OPTIONS", "JAVA_TOOL_OPTIONS", "JDK_JAVA_OPTIONS", "JDK_JAVAC_OPTIONS"):
                os.environ.pop(option, None)
            os.chdir(work)
            os.environ["JADX_CONFIG_DIR"] = str(Path(work)/"config")
            os.environ["JADX_CACHE_DIR"] = str(Path(work)/"cache")
            exercise(Path(work))
        except subprocess.CalledProcessError as error:
            print(error.stderr[-2048:])
            raise
        finally:
            os.chdir(ROOT)
