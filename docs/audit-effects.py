"""Independent Baksmali check for the four fixed API 36 methods. Never execute APK code."""
import json
import re
from pathlib import Path

ROOT = Path("target/effects-audit")
NAMES = ["recordInvalidation","constructor","BasicText-RWo7tUw","Text--4IGK_g"]


def load(name):
    return json.loads((ROOT/(name+".json")).read_text(encoding="utf-8"))


def audit(v):
    assert not v["smaliTruncated"] and v["effects"]["complete"]
    pc = None
    instructions, handlers = {}, []
    for line in map(str.strip,v["smali"].splitlines()):
        if line.startswith("#@"):
            pc = int(line[2:],16)
        elif line.startswith(".catch"):
            t, start, end, handler = re.fullmatch(
                r"\.catch(?:all| (\S+)) \{:try_start_([0-9a-f]+) \.\. :try_end_([0-9a-f]+)} :catch(?:all)?_([0-9a-f]+)",line).groups()
            handlers.append(dict(start=int(start,16),end=int(end,16),target=int(handler,16),type=t or "*"))
        elif re.match("[a-z]",line):
            assert pc is not None and pc not in instructions,(pc,line)
            instructions[pc] = line
    assert handlers==v["effects"]["handlers"],handlers[:2]
    selected = {}
    for addr,line in instructions.items():
        op = line.split()[0]
        if op.startswith(("if-","goto","invoke-","monitor-","iput","sput","aput","new-","filled-new-array",
                          "throw","return","packed-switch","sparse-switch","fill-array-data")):
            selected[addr]=line
    rows=v["effects"]["events"]
    assert [r["pc"] for r in rows]==list(selected)
    addresses=list(instructions)
    def register(token):
        return int(token[1:]) + (v["parameterBase"] if token.startswith("p") else 0)
    bindings = v["parameterBindings"]
    assert v["parameterBase"] + sum(2 if p["type"] in ("D","J") else 1 for p in bindings) == v["registers"]
    if " static " not in v["smali"].splitlines()[0]:
        assert bindings[0]["name"]=="this"
    for r in rows:
        pc=r["pc"]
        line=selected[pc]
        assert line.split()[0]==r["op"],line
        operands=line.split(";",1)[0].split(":",1)[0].split(" L",1)[0]
        words=[register(x) for x in re.findall(r"\b[vp]\d+\b",operands)]
        if " .. " in operands:
            words=list(range(words[0],words[1]+1))
        assert words==r["registerWords"],(r,line)
        assert r["expression"]
        if "resultPc" in r:
            assert addresses[addresses.index(pc)+1]==r["resultPc"]
            op,dst=instructions[r["resultPc"]].split()
            assert r["resultOp"]==op and op.startswith("move-result")
            assert register(dst)==r["resultRegister"]
            assert r["expression"].startswith(f"v{register(dst)} = ")
        if "reference" in r:
            assert r["reference"] in line,(r,line)
        if "target" in r:
            assert int(line.rsplit("_",1)[1],16)==r["target"],line
            if r["op"].startswith(("goto","if-")):
                assert r["target"] in instructions
        if "next" in r:
            assert addresses[addresses.index(pc)+1]==r["next"]
        if "cases" in r:
            label=line.split()[-1]
            data=v["smali"].replace("\r","").split("\n    "+label+"\n",1)[1].split(".end ",1)[0].splitlines()
            data=[x.strip() for x in data if x.strip() and not x.strip().startswith("#")]
            base=int(data[0].split()[1],0) if "packed" in r["op"] else None
            cases={}
            for i,case in enumerate(data[1:]):
                key=base+i if base is not None else int(case.split()[0],0)
                cases[str(key)]=int(case.rsplit("_",1)[1],16)
            assert cases==r["cases"],(cases,r)
    body=v["reconstruction"]
    assert body["verified"] is False and "Method not decompiled:" not in body["source"]
    print("PASS",v["descriptor"].split("->")[1].split("(")[0],len(rows),"events,",len(handlers),"handlers",body["format"])
    return instructions


if __name__=="__main__":
    for name in NAMES:
        audit(load(name))
