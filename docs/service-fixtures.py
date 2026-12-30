"""Only build local disposable packages. The AVD harness installs them."""
import os
from pathlib import Path
import tempfile
import subprocess
from zipfile import ZipFile

sdk = Path(os.environ["ANDROID_HOME"])
tools = sdk/"build-tools"/"36.0.0"
android = sdk/"platforms/android-36/android.jar"
out = Path("target/service-fixtures")
out.mkdir(parents=True,exist_ok=True)
def run(*args):
    subprocess.run(args,check=True,timeout=90)

with tempfile.TemporaryDirectory() as root:
    tmp = Path(root)
    run("javac","--release","8","-cp",android,"-d",tmp,"docs/ServiceFixture.java")
    run("java","-cp",tools/"lib/d8.jar","com.android.tools.r8.D8","--min-api","26",
        "--lib",android,"--output",tmp,*tmp.rglob("*.class"))
    run("keytool","-genkeypair","-alias","lab","-keyalg","RSA","-keystore",tmp/"key",
        "-storepass","fixture","-keypass","fixture","-dname","CN=AVD fixture","-validity","7")
    for package,actions,queries in [("client",["BACK"],["SOLE","SHARED"]),
                                    ("alpha",["SOLE","SHARED"],["BACK"]),("beta",["SHARED"],[])]:
        filters = "".join(f'<intent-filter><action android:name="lab.trim.{a}"/></intent-filter>' for a in actions)
        reads = "".join(f'<intent><action android:name="lab.trim.{a}"/></intent>' for a in queries)
        manifest = tmp/"AndroidManifest.xml"
        manifest.write_text(f"""<manifest xmlns:android="http://schemas.android.com/apk/res/android" package="lab.trim.{package}">
        <uses-sdk android:minSdkVersion="26" android:targetSdkVersion="36"/>
        <queries>{reads}</queries>
        <application><activity android:name="lab.trim.ServiceFixture" android:exported="true"/>
        <service android:name="lab.trim.ServiceFixture$Endpoint" android:exported="true">{filters}</service>
        </application></manifest>""",encoding="utf-8")
        apk=tmp/(package+".apk")
        run(tools/("aapt2.exe" if os.name=="nt" else "aapt2"),"link","-I",android,"--manifest",manifest,"-o",apk)
        with ZipFile(apk,"a") as z:
            z.write(tmp/"classes.dex","classes.dex")
        run("java","-jar",tools/"lib/apksigner.jar","sign","--ks",tmp/"key","--ks-pass","pass:fixture",
            "--out",out/apk.name,apk)
