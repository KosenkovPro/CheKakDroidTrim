use crate::R;
use serde_json::Value;
pub const MAX_BYTES: u64 = 16 * 1024 * 1024 * 1024;
pub const MAX_PARTS: usize = 1024;
pub fn parts(m: &Value) -> R<&Vec<Value>> {
    let files = m["files"]
        .as_array()
        .filter(|v| !v.is_empty() && v.len() <= MAX_PARTS)
        .ok_or("Invalid part count")?;
    let mut total = 0u64;
    for (i, f) in files.iter().enumerate() {
        let bytes = f["bytes"]
            .as_u64()
            .filter(|n| *n > 0)
            .ok_or("Invalid part size")?;
        total = total
            .checked_add(bytes)
            .filter(|n| *n <= MAX_BYTES)
            .ok_or("Archive too large")?;
        if f["name"] != format!("{i}.apk")
            || !f["sha256"]
                .as_str()
                .is_some_and(|s| s.len() == 64 && s.bytes().all(|c| c.is_ascii_hexdigit()))
        {
            return Err("Invalid part metadata".into());
        }
    }
    Ok(files)
}
pub fn required_bytes(m: &Value) -> R<u64> {
    Ok(parts(m)?
        .iter()
        .map(|f| f["bytes"].as_u64().unwrap_or_default())
        .sum())
}

#[cfg(test)]
use serde_json::json;
use std::collections::BTreeSet;
// Only parse successful apksigner verify output. Certificate and public-key
// fingerprints are different fields. Build Tools 37 prefixes the signing scheme.
pub fn signing_certificates(report: &str) -> R<BTreeSet<String>> {
    let mut counts = report
        .lines()
        .filter_map(|line| line.strip_prefix("Number of signers: "));
    let expected = counts
        .next()
        .and_then(|s| s.trim().parse::<usize>().ok())
        .filter(|n| *n > 0)
        .ok_or("Missing signer count")?;
    if counts.next().is_some() {
        return Err("Ambiguous signer count".into());
    }
    let mut certs = BTreeSet::new();
    let mut indices = BTreeSet::new();
    for line in report.lines() {
        let Some((label, digest)) = line.split_once(" certificate SHA-256 digest: ") else {
            continue;
        };
        if label.starts_with("Source Stamp") {
            continue;
        }
        let signer = if let Some(prefix) = label.strip_suffix(':') {
            let (scheme, signer) = prefix.split_once(' ').ok_or("Invalid signer")?;
            if !matches!(scheme, "V1" | "V2" | "V3" | "V3.0" | "V3.1" | "V3.2" | "V4") {
                return Err("Unknown signer scheme".into());
            }
            signer
        } else {
            label
        };
        let index = match signer {
            "Signer" if expected == 1 => 1,
            _ => signer
                .strip_prefix("Signer #")
                .and_then(|s| s.parse::<usize>().ok())
                .ok_or("Invalid signer number")?,
        };
        let digest = digest.trim();
        if !(1..=expected).contains(&index)
            || !indices.insert(index)
            || digest.len() != 64
            || !digest.bytes().all(|b| b.is_ascii_hexdigit())
            || !certs.insert(digest.to_ascii_lowercase())
        {
            return Err("Invalid or duplicate signing certificate".into());
        }
    }
    if certs.len() != expected {
        return Err("Incomplete signing certificate list".into());
    }
    Ok(certs)
}
#[test]
fn signer_reports_match_across_android_build_tools() {
    let a = "ae".repeat(32);
    let b = "03".repeat(32);
    let cert =
        |label: &str, digest: &str| format!("{label} certificate SHA-256 digest: {digest}\r\n");
    for label in ["Signer #1", "V2 Signer:", "V3.0 Signer:", "V3.1 Signer:"] {
        let report = format!(
            "Number of signers: 1\n{}Signer #1 public key SHA-256 digest: {b}\n",
            cert(label, &a.to_uppercase())
        );
        assert_eq!(
            signing_certificates(&report).unwrap(),
            BTreeSet::from([a.clone()])
        );
    }
    for (first, second) in [
        ("Signer #1", "Signer #2"),
        ("V2 Signer #1:", "V2 Signer #2:"),
    ] {
        let report = format!(
            "Number of signers: 2\n{}{}",
            cert(first, &a),
            cert(second, &b)
        );
        assert_eq!(
            signing_certificates(&report).unwrap(),
            BTreeSet::from([a.clone(), b.clone()])
        );
        for invalid in [
            String::new(),
            cert(first, &b),
            cert(second, &a),
            cert(second, "bad"),
            cert("Fake Signer #2:", &b),
            cert("Source Stamp Signer", &b),
        ] {
            assert!(
                signing_certificates(&format!(
                    "Number of signers: 2\n{}{invalid}",
                    cert(first, &a)
                ))
                .is_err()
            );
        }
    }
    assert!(signing_certificates(&cert("V2 Signer:", &a)).is_err());
    assert!(signing_certificates("Number of signers: 0").is_err());
}
pub fn verify_installed(manifest: &Value, hashes: &mut [String]) -> R<()> {
    let mut expected = manifest["files"]
        .as_array()
        .ok_or("files")?
        .iter()
        .map(|x| x["sha256"].as_str().unwrap_or_default().to_owned())
        .collect::<Vec<_>>();
    expected.sort();
    hashes.sort();
    if expected != hashes {
        return Err("Installed APK digest mismatch, sync required".into());
    }

    Ok(())
}
#[test]
fn installed_parts_must_match_exactly() {
    let manifest = json!({"files":[{"sha256":"a"},{"sha256":"b"}]});
    let check = |parts: &[&str]| {
        verify_installed(
            &manifest,
            &mut parts.iter().map(|s| s.to_string()).collect::<Vec<_>>(),
        )
    };
    assert!(check(&["b", "a"]).is_ok());
    assert!(check(&["a"]).is_err());
    assert!(check(&["a", "a"]).is_err());
    assert!(check(&["a", "c"]).is_err());
    assert!(check(&["a", "b", "c"]).is_err());
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    #[test]
    fn capacity_only_from_valid_parts() {
        let mut m = json!({"files":[{"name":"0.apk","bytes":3,"sha256":"a".repeat(64)},{"name":"1.apk","bytes":2,"sha256":"b".repeat(64)}]});
        assert_eq!(required_bytes(&m), Ok(5));
        for (field, val) in [
            ("bytes", json!(0)),
            ("bytes", json!(MAX_BYTES)),
            ("name", json!("../1.apk")),
            ("sha256", json!("z".repeat(64))),
        ] {
            let mut bad = m.clone();
            bad["files"][1][field] = val;
            assert!(required_bytes(&bad).is_err());
        }
        m["files"] = json!([]);
        assert!(parts(&m).is_err());
    }
}
