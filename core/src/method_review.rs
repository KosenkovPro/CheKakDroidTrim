use serde_json::{Value, json};

fn complete(v: &Value, key: &str, flag: &str) -> bool {
    v[key].as_str().is_some_and(|s| !s.trim().is_empty()) && v[flag] != true
}

/// Rank reading aids only. Even identical handler types say nothing about protected ranges.
pub fn review(v: &Value) -> Value {
    let a = &v["alternatives"];
    let mut choices = Vec::new();
    let mut flags = Vec::new();
    if v["body"] != true {
        flags.push("noBody");
    }
    if v["allocationScanLimited"] == true {
        flags.push("partialAllocationScan");
    }
    if v["controlFlow"]["continuation"] == true {
        flags.push("continuation");
    }
    if v["quality"] == "noMarkers"
        && v["variant"] != "fallback"
        && v["inconsistent"] != true
        && complete(v, "java", "javaTruncated")
    {
        choices.push("jadx");
    } else {
        flags.push("checkJadx");
    }
    if !a.is_null() && v["body"] == true {
        if a["descriptor"] != v["descriptor"]
            || !a["descriptor"].is_string()
            || !a["failure"].is_null()
            || !a["conversionFailure"].is_null()
        {
            flags.push("conversionFailed");
        } else if a["sameHandlerSequence"] != true {
            flags.push("handlerMismatch");
        } else {
            for name in ["cfr", "vineflower"] {
                let item = &a[name];
                if item["status"] == "parsed"
                    && item["stubMarker"] != true
                    && item["catchOrderRestored"] != true
                    && complete(item, "source", "truncated")
                {
                    choices.push(name);
                }
            }
        }
    }
    if complete(v, "smali", "smaliTruncated") {
        choices.push("smali");
    }
    json!({"preferred":choices.first(),"candidates":choices,"flags":flags,"verified":false})
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn prefer_intact_views() {
        let mut v = json!({"body":true,"descriptor":"x","quality":"stub","smali":"SM",
            "alternatives":{"descriptor":"x","sameHandlerSequence":true,
                "cfr":{"source":"C","status":"parsed"},"vineflower":{"source":"V","status":"pseudocode"}}});
        assert_eq!(review(&v)["preferred"], "cfr");
        v["alternatives"]["sameHandlerSequence"] = json!(false);
        assert_eq!(review(&v)["preferred"], "smali");
        v["smaliTruncated"] = json!(true);
        assert!(review(&v)["preferred"].is_null());
        v["quality"] = json!("noMarkers");
        v["java"] = json!("J");
        assert_eq!(review(&v)["preferred"], "jadx");
        assert_eq!(review(&v)["verified"], false);
    }
}
