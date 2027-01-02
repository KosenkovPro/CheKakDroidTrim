"""One disposable test APK on the isolated Api36 AVD. Only synthetic bytes on loopback."""
import json, os, socket, subprocess, tempfile, threading, time, zipfile
from pathlib import Path

sdk=Path(os.environ["LOCALAPPDATA"])/"Android/Sdk"
tools=sdk/"build-tools/36.0.0"
android=sdk/"platforms/android-36/android.jar"
exe=Path("target/debug/CheKakDroidTrim.exe").resolve()
serial="emulator-5584"
pkg="org.chekak.lab.traffic319"

def guard():
    subprocess.run(["node","-e",'require("./docs/tasks-lab.cjs").guard()'],check=True)

def adb(*args):
    guard()
    return subprocess.check_output(["adb","-s",serial,*args],text=True,timeout=180).strip()

guard()
assert not adb("shell","pm","list","packages",pkg)
with tempfile.TemporaryDirectory() as temp, socket.socket() as server:
    server.bind(("127.0.0.1",0))
    server.listen(1)
    server.settimeout(75)
    port=server.getsockname()[1]
    work=Path(temp)
    def run(*cmd):
        subprocess.run(cmd,cwd=work,check=True,timeout=60)
    (work/"AndroidManifest.xml").write_text(f"""<manifest xmlns:android="http://schemas.android.com/apk/res/android" package="{pkg}">
      <uses-sdk android:minSdkVersion="26" android:targetSdkVersion="36"/>
      <uses-permission android:name="android.permission.INTERNET"/>
      <application><activity android:name=".Probe" android:exported="true"/></application>
    </manifest>""")
    (work/"Probe.java").write_text("""package org.chekak.lab.traffic319;
    public class Probe extends android.app.Activity implements Runnable {
      public void onCreate(android.os.Bundle b){super.onCreate(b);new Thread(this).start();}
      public void run(){
        try(java.net.Socket s=new java.net.Socket("10.0.2.2",PORT)){
          s.getOutputStream().write(new byte[65536]);
          byte[] buf=new byte[4096];
          while(s.getInputStream().read(buf)>=0){}
        }catch(Exception e){throw new RuntimeException(e);}
      }
    }""".replace("PORT",str(port)))
    run("javac","--release","8","-cp",android,"Probe.java")
    run(tools/"d8.bat","--lib",android,"--min-api","26","Probe.class")
    run(tools/"aapt2.exe","link","-I",android,"--manifest","AndroidManifest.xml","-o","probe.apk")
    with zipfile.ZipFile(work/"probe.apk","a",compression=zipfile.ZIP_DEFLATED) as z:
        z.write(work/"classes.dex","classes.dex")
    run("keytool","-genkeypair","-alias","lab","-keystore","lab.p12","-storepass","localtest","-keyalg","RSA","-dname","CN=Disposable","-validity","1")
    run(tools/"apksigner.bat","sign","--ks","lab.p12","--ks-pass","pass:localtest","probe.apk")
    print(adb("install","--no-incremental",work/"probe.apk"))
    def start():
        time.sleep(14)
        print(adb("shell","am","start","-n",pkg+"/.Probe"))
    args=dict(serial=serial,user=0,package=pkg,seconds=30,language="en",connections=True)
    with subprocess.Popen([exe,"--call","privacy_watch",json.dumps(args),"--access","inspect"],stdout=subprocess.PIPE) as proc:
        threading.Thread(target=start,daemon=True).start()
        with server.accept()[0] as conn:
            conn.settimeout(10)
            with conn.makefile("rb") as stream:
                assert stream.read(65536)==bytes(65536)
            time.sleep(6)
            conn.sendall(bytes(131072))
        report=json.loads(proc.communicate(timeout=90)[0])
    print("UID tables",report["connections"]["tablesRead"],report["connections"]["tablesExpected"])
    assert report["destinationsObserved"] and any(p["remote"]==f"10.0.2.2:{port}" and p["protocol"]=="tcp" for p in report["connections"]["peers"])
    print("PASS emulator loopback peer matched by UID")
    traffic=report["traffic"]
    print(traffic)
    assert traffic["rxBytes"]>=131072 and traffic["txBytes"]>=65536
    for key in traffic:
        assert sum(t["traffic"][key] for t in report["timeline"][1:])==traffic[key]
    print("PASS local traffic and interval totals")
