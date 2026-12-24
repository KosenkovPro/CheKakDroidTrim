//! Treat APKM info.json as a claim about the inner APKs, never as proof of origin.
use super::*;

#[derive(Deserialize)]
struct Index {
    apkm_version: u32,
    pname: String,
    versioncode: Value,
    #[serde(default)]
    min_api: Option<Value>,
}

pub(super) fn verify(data: &[u8], mut report: Value) -> R<Value> {
    let index: Index = serde_json::from_slice(data).map_err(|_| "Invalid APKM info.json")?;
    if !(1..=5).contains(&index.apkm_version) {
        return Err("Unsupported APKM version".into());
    }
    if report["package"] != index.pname
        || Some(decimal(&index.versioncode).ok_or("Invalid APKM version code")?)
            != decimal(&report["verification"]["versionCode"])
    {
        return Err("APKM package or version differs from APK".into());
    }
    let sdk = check_sdk(index.min_api.as_ref(), &report, "minSdk")?;
    report["apkm"] = json!({
        "version":index.apkm_version, "minSdk":sdk, "indexSha256":hash(data),
        "packageMatched":true, "versionCodeMatched":true,
        "containerSignatureVerified":false
    });
    Ok(report)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn checks_index_against_inner_identity() {
        let report = json!({"package":"example.app","verification":{"versionCode":"100"},
                            "files":[{"minSdk":"26"}]});
        let index =
            json!({"apkm_version":5,"pname":"example.app","versioncode":"100","min_api":"26"});
        let check = |v: &Value| verify(&serde_json::to_vec(v).unwrap(), report.clone());
        let ok = check(&index).unwrap();
        assert_eq!(ok["apkm"]["minSdk"], 26);
        assert_eq!(ok["apkm"]["containerSignatureVerified"], false);
        let mut old = index.clone();
        old["versioncode"] = json!(100);
        old.as_object_mut().unwrap().remove("min_api");
        assert!(check(&old).unwrap()["apkm"]["minSdk"].is_null());
        for (field, invalid) in [
            ("pname", json!("example.other")),
            ("apkm_version", json!(6)),
            ("apkm_version", json!(0)),
            ("versioncode", json!(101)),
            ("versioncode", json!("+100")),
            ("versioncode", json!(4294967396u64)),
            ("min_api", json!("25")),
            ("min_api", json!(26.1)),
            ("min_api", json!([])),
        ] {
            let mut changed = index.clone();
            changed[field] = invalid;
            assert!(check(&changed).is_err(), "{field}");
        }
        assert!(
            verify(
                br#"{"apkm_version":5,"pname":"a","pname":"example.app","versioncode":"100"}"#,
                report
            )
            .is_err()
        );
    }
}
