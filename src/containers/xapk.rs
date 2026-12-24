//! Cross-check the unsigned XAPK index against verified APKs. OBBs stay in the ZIP.
use super::*;
use std::collections::BTreeMap;

#[derive(Deserialize)]
struct Index {
    package_name: String,
    version_code: Value,
    xapk_version: Option<u32>,
    min_sdk_version: Option<Value>,
    target_sdk_version: Option<Value>,
    #[serde(default)]
    split_apks: Vec<Part>,
    #[serde(default)]
    expansions: Vec<Expansion>,
}
#[derive(Deserialize)]
struct Part {
    file: String,
    id: String,
}
#[derive(Deserialize)]
struct Expansion {
    file: String,
    install_location: String,
    install_path: String,
}

fn check_parts(index: &Index, report: &Value) -> R<()> {
    let code = match &index.version_code {
        Value::String(s) => s.clone(),
        v if v.is_u64() => v.to_string(),
        _ => return Err("Invalid XAPK version code".into()),
    };
    if report["package"] != index.package_name || report["verification"]["versionCode"] != code {
        return Err("XAPK package or version differs from APK".into());
    }
    let parts = report["files"].as_array().unwrap();
    if index.split_apks.is_empty() && parts.len() == 1 {
        return Ok(());
    }
    if parts.len() != index.split_apks.len() {
        return Err("Incomplete XAPK split index".into());
    }
    let mut ids = BTreeMap::new();
    for part in &index.split_apks {
        if part.id.is_empty() || ids.insert(part.file.as_str(), part.id.as_str()).is_some() {
            return Err("Duplicate XAPK path or empty split ID".into());
        }
    }
    for file in parts {
        let split = file["split"].as_str().unwrap();
        let id = if split.is_empty() { "base" } else { split };
        if split == "base" || ids.remove(file["name"].as_str().unwrap()) != Some(id) {
            return Err("XAPK split ID or path differs from APK".into());
        }
    }
    Ok(())
}

fn obb(file: &mut impl Read, len: u64) -> R<String> {
    let mut digest = Sha256::new();
    let mut buf = vec![0; 128 * 1024];
    let mut total = 0;
    loop {
        if stopped() {
            return Err("cancelled".into());
        }
        let n = file.read(&mut buf).map_err(err)?;
        if n == 0 {
            break;
        }
        total += n as u64;
        if total > len {
            return Err("OBB exceeds declared size".into());
        }
        digest.update(&buf[..n]);
    }
    if total != len {
        return Err("Incomplete OBB".into());
    }
    Ok(format!("{:x}", digest.finalize()))
}

pub(super) fn verify<Rd: Read + std::io::Seek>(
    zip: &mut zip::ZipArchive<Rd>,
    data: &[u8],
    mut report: Value,
) -> R<Value> {
    let index: Index = serde_json::from_slice(data).map_err(|_| "Invalid XAPK manifest.json")?;
    check_parts(&index, &report)?;
    let min_sdk = check_sdk(index.min_sdk_version.as_ref(), &report, "minSdk")?;
    let target_sdk = check_sdk(index.target_sdk_version.as_ref(), &report, "targetSdk")?;
    let mut available = zip
        .file_names()
        .filter(|n| {
            n.as_bytes()
                .last_chunk::<4>()
                .is_some_and(|ext| ext.eq_ignore_ascii_case(b".obb"))
        })
        .take(MAX_PARTS + 1)
        .map(str::to_owned)
        .collect::<BTreeSet<_>>();
    if index.expansions.len() != available.len()
        || available.len() > MAX_PARTS
        || available.len() as u64 > report["skipped"].as_u64().unwrap()
    {
        return Err("Missing or unlisted XAPK expansion".into());
    }
    let mut targets = BTreeSet::new();
    let prefix = format!("Android/obb/{}/", index.package_name);
    let mut extra = 0;
    let mut files = vec![];
    for item in index.expansions {
        let target = item.install_path.strip_prefix(&prefix).unwrap_or_default();
        if item.install_location != "EXTERNAL_STORAGE"
            || target.len() <= 4
            || target.len() > 255
            || target.contains(['/', ':', '\\'])
            || target.chars().any(char::is_control)
            || !target.to_ascii_lowercase().ends_with(".obb")
            || !targets.insert(target.to_ascii_lowercase())
            || !available.remove(&item.file)
            || item.file.len() > 1024
            || item.file.rsplit('/').next() != Some(target)
        {
            return Err("Invalid XAPK expansion path or target".into());
        }
        let mut entry = zip.by_name(&item.file).map_err(err)?;
        let len = entry.size();
        if len == 0 || len > MAX_BYTES - report["bytes"].as_u64().unwrap() - extra {
            return Err("Empty or oversized XAPK expansion".into());
        }
        let sha = obb(&mut entry, len)?;
        files.push(json!({"name":item.file,"target":item.install_path,"bytes":len,"sha256":sha}));
        extra += len;
    }
    report["skipped"] = json!(report["skipped"].as_u64().unwrap() - files.len() as u64);
    report["xapk"] = json!({"version":index.xapk_version,"declaredSplits":index.split_apks.len(),
        "minSdk":min_sdk,"targetSdk":target_sdk,"indexSha256":hash(data),
        "expansions":files,"expansionBytes":extra,"expansionsAuthenticated":false});
    Ok(report)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Cursor;
    const OBB: &str = "Android/obb/org.trim.lab0/main.100.org.trim.lab0.obb";
    #[test]
    fn sdk_fields_require_matching_manifest_values() {
        let report = json!({"files":[{"minSdk":"23","targetSdk":"34"}]});
        assert_eq!(check_sdk(None, &report, "minSdk").unwrap(), None);
        assert_eq!(
            check_sdk(Some(&json!(23)), &report, "minSdk").unwrap(),
            Some(23)
        );
        assert_eq!(
            check_sdk(Some(&json!("34")), &report, "targetSdk").unwrap(),
            Some(34)
        );
        for bad in [
            json!(-1),
            json!(0),
            json!("24"),
            json!([]),
            json!(4294967319u64),
        ] {
            assert!(check_sdk(Some(&bad), &report, "minSdk").is_err());
        }
        assert!(check_sdk(Some(&json!(34)), &Value::Null, "targetSdk").is_err());
    }
    #[test]
    fn rejects_disagreement() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("input.xapk");
        super::super::tests::write_zip(&path, &[(OBB, b"data")]);
        let mut zip = zip::ZipArchive::new(fs::File::open(&path).unwrap()).unwrap();
        let report = json!({"package":"org.trim.lab0","verification":{"versionCode":"100"},"files":[{"name":"base.apk","split":""},{"name":"fr.apk","split":"config.fr"}],"bytes":50,"skipped":1});
        let index = json!({"package_name":"org.trim.lab0","version_code":100,"split_apks":[{"file":"base.apk","id":"base"},{"file":"fr.apk","id":"config.fr"}],"expansions":[{"file":OBB,"install_location":"EXTERNAL_STORAGE","install_path":OBB}]});
        let mut check = |v: &Value| verify(&mut zip, v.to_string().as_bytes(), report.clone());
        assert_eq!(
            check(&index).unwrap()["xapk"]["expansions"][0]["sha256"],
            hash(b"data")
        );
        for (pointer, value) in [
            ("/package_name", json!("other.app")),
            ("/version_code", json!("101")),
            ("/split_apks/1/id", json!("config.en")),
            ("/split_apks/0/file", json!("fr.apk")),
            ("/split_apks", json!([])),
            ("/expansions", json!([])),
            ("/expansions/0/file", json!("no.obb")),
            ("/expansions/0/install_location", json!("OTHER")),
            (
                "/expansions/0/install_path",
                json!("Android/obb/org.trim.lab0/../main.100.org.trim.lab0.obb"),
            ),
            (
                "/expansions/0/install_path",
                json!("Android/obb/other.app/main.100.org.trim.lab0.obb"),
            ),
        ] {
            let mut bad = index.clone();
            *bad.pointer_mut(pointer).unwrap() = value;
            assert!(check(&bad).is_err(), "{pointer}");
        }
        let mut full = report.clone();
        full["bytes"] = json!(MAX_BYTES - 3);
        assert!(
            verify(&mut zip, index.to_string().as_bytes(), full)
                .unwrap_err()
                .contains("oversized")
        );
        assert!(
            verify(&mut zip, b"{}", report.clone())
                .unwrap_err()
                .contains("manifest.json")
        );
        let single = json!({"package":"org.trim.lab0","verification":{"versionCode":"100"},"files":[{"name":"base.apk","split":""}]});
        let mut minimal = json!({"package_name":"org.trim.lab0","version_code":"100"});
        check_parts(&serde_json::from_value(minimal.clone()).unwrap(), &single).unwrap();
        minimal["version_code"] = json!(1.5);
        assert!(check_parts(&serde_json::from_value(minimal).unwrap(), &single).is_err());
        assert!(obb(&mut Cursor::new(b"abc"), 2).is_err());
        assert!(obb(&mut Cursor::new(b"abc"), 4).is_err());
    }
    #[test]
    #[ignore = "requires generated XAPK Configurator index and Build Tools"]
    fn signed_xapk() {
        let path = Path::new(env!("CARGO_MANIFEST_DIR")).join("target/apk-corpus/lab.xapk");
        let dir = tempfile::tempdir().unwrap();
        let r = inspect(dir.path(), &[path]).unwrap();
        assert_eq!(r["package"], "org.trim.lab0");
        assert_eq!(r["xapk"]["declaredSplits"], 3);
        assert_eq!(r["xapk"]["version"], 2);
        assert_eq!(r["skipped"], 1);
        assert_eq!(
            r["xapk"]["expansions"][0]["sha256"],
            hash(b"droidtrim expansion fixture")
        );
        assert_eq!(r["xapk"]["expansionsAuthenticated"], false);
        assert_eq!(fs::read_dir(dir.path()).unwrap().count(), 0);
    }
}
