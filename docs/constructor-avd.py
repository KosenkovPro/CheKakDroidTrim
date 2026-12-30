"""Differential test of the placeholder block. Assemble ONLY pinned, synthetic code."""
from pathlib import Path
import hashlib
import json
import os
import re
import secrets
import subprocess
import tempfile

serial = "emulator-5584"
jar = Path("target/jadx/lib/jadx-1.5.7-all.jar").resolve()
assert hashlib.sha256(jar.read_bytes()).hexdigest()=="31d8d8add65e5c7fcc130c9acc006a45466a1345155d722fb6577e0975136ecf"
tools = Path(os.environ["ANDROID_HOME"])/"build-tools/36.0.0/lib"
view=json.loads(Path("target/effects-audit/constructor.json").read_text())
assert "AndroidParagraphIntrinsics;-><init>" in view["descriptor"]
part=view["smali"].replace("\r","").split("#@68a\n")[1].split("#@69d\n")[0]
actual=[x.strip() for x in part.splitlines() if x.strip() and not x.strip().startswith((".","#"))]
expected="""array-length v1, v0
move v9, v14
:goto_68c
if-ge v9, v1, :cond_69a
aget-object v2, v0, v9
check-cast v2, Landroidx/emoji2/text/TypefaceEmojiSpan;
invoke-interface {v6, v2}, Landroid/text/Spannable;->removeSpan(Ljava/lang/Object;)V
const/16 v16, 0x1
add-int/lit8 v9, v9, 0x1
goto :goto_68c
:cond_69a
new-instance v0, Landroidx/compose/ui/text/android/style/PlaceholderSpan;
throw p5"""
assert actual==expected.splitlines(),actual
assert view["allocationThrows"][0]["throwValue"]=="null"
assert not any(h["start"]<=0x69c and h["end"]>0x68a for h in view["effects"]["handlers"])
source=" ".join(view["reconstruction"]["source"].split())
# Reject arbitrary Java. Only the exact known loop and allocation are modelled.
loop="""var123 = var79.length;
for (int var119 = 0; var119 < var123; var119++) {
    var56.removeSpan((TypefaceEmojiSpan)var79[var119]);
}"""
allocation="""dex { @69a new-instance v0, Landroidx/compose/ui/text/android/style/PlaceholderSpan; @69c throw v43 // null }"""
assert " ".join(loop.split())+" "+allocation in source
original=expected.replace("Landroidx/emoji2/text/TypefaceEmojiSpan;","LProbe$Item;").replace(
    "Landroid/text/Spannable;","LProbe$Sink;").replace("Landroidx/compose/ui/text/android/style/PlaceholderSpan;","LProbe$Span;")
original=original.replace("throw p5","throw v15")
smali=""".class public LBlock;
.super Ljava/lang/Object;
.method public static original([Ljava/lang/Object;LProbe$Sink;)V
.locals 17
move-object/from16 v0, p0
move-object/from16 v6, p1
const/4 v14, 0
const/4 v15, 0
"""+original+"""
.end method
.method public static tail()V
.locals 2
const/4 v1, 0
new-instance v0, LProbe$Span;
throw v1
.end method
"""
java="""public class Probe {
  interface Sink { void removeSpan(Object o); }
  public static class Span { public Span(){throw new AssertionError("invented constructor");} }
  public static class Item { int i; Item(int x){i=x;} }
  static StringBuilder log;
  static int fail;
  static void recovered(Object[] var79,Sink var56){
    int var123;
    """+loop.replace("TypefaceEmojiSpan","Item")+"""
    Block.tail();
  }
  static String run(boolean first,Object[] a){
    log=new StringBuilder();
    Sink sink=o->{
      if(o==null)log.append("null");
      else {
        int i=((Item)o).i;
        log.append(i);
        if(i==fail)throw new IllegalStateException();
      }
    };
    try { if(first)Block.original(a,sink); else recovered(a,sink); }
    catch(Exception e){log.append("/"+e.getClass().getSimpleName());}
    return log.toString();
  }
  public static void main(String[] args) {
    Object x=new Item(1),y=new Item(2);
    int n=0;
    for(int f:new int[]{0,1,2})for(Object[] a:new Object[][]{null,{}, {x},{x,y},{x,null,y},{x,"bad"}}){
      fail=f;
      String before=run(true,a),after=run(false,a);
      if(!before.equals(after)||before.isEmpty())throw new AssertionError(before+" != "+after);
      System.out.println("MATCH "+(++n)+" "+before);
    }
  }
}
class Block {static native void original(Object[] a, Probe.Sink b);static native void tail();}
"""
def run(*args):
    return subprocess.check_output(args,timeout=60,text=True).strip()

def adb(*args):
    return run("adb","-s",serial,*args)

assert run("adb","devices").splitlines()[1:]==[serial+"\tdevice"]
assert adb("shell","getprop","ro.kernel.qemu")=="1"
assert adb("shell","getprop","ro.boot.qemu.avd_name")=="Api36"
assert adb("shell","getprop","ro.build.version.sdk")=="36"
remote="/data/local/tmp/trimprobe"+secrets.token_hex(8)
with tempfile.TemporaryDirectory() as name:
    tmp=Path(name)
    (tmp/"Block.smali").write_text(smali)
    (tmp/"Probe.java").write_text(java)
    (tmp/"Assemble.java").write_text("""import com.android.tools.smali.smali.*;
    class Assemble { public static void main(String[] args)throws Exception{
        SmaliOptions options=new SmaliOptions();options.outputDexFile=args[0];
        if(!Smali.assemble(options,args[1]))throw new Exception("assembly failed"); }}""")
    run("java","-cp",jar,tmp/"Assemble.java",tmp/"block.dex",tmp/"Block.smali")
    run("javac","--release","8",tmp/"Probe.java")
    run("java","-cp",tools/"d8.jar","com.android.tools.r8.D8","--min-api","26",
        "--output",tmp,*tmp.glob("Probe*.class"))
    adb("shell","mkdir",remote)
    for file in ("classes.dex","block.dex"):
        adb("push",tmp/file,remote+"/"+file)
        adb("shell","chmod","444",remote+"/"+file)
    result=adb("shell","dalvikvm","-cp",remote+"/classes.dex:"+remote+"/block.dex","Probe")
    print(result)
    assert len(re.findall(r"^MATCH ",result,re.M))==18
    assert "12/NullPointerException" in result and "1/ClassCastException" in result and "12/IllegalStateException" in result
