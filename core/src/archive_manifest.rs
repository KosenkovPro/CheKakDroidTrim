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
