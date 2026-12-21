use super::*;
use std::collections::BTreeSet;

#[derive(Default, Deserialize, serde::Serialize)]
#[serde(default, deny_unknown_fields)]
struct Request {
    mode: String,
    query: String,
    kind: String,
    offset: u32,
    run: String,
}

fn request(raw: &str, pin: &str) -> R<Request> {
    let q: Request = serde_json::from_str(raw).map_err(err)?;
    if !matches!(q.mode.as_str(), "apk_resources" | "apk_certificates")
        || q.query.len() > 4096
        || q.kind.len() > 128
        || q.offset > 100_000_000
        || (q.mode == "apk_certificates"
            && (!q.query.is_empty() || !q.kind.is_empty() || q.offset != 0))
    {
        return Err("Invalid APK query".into());
    }
    if (q.offset != 0 || !q.run.is_empty()) && q.run != pin {
        return Err("Missing or stale APK fingerprint".into());
    }
    Ok(q)
}

fn verified_set(part: &Value) -> Option<BTreeSet<&str>> {
    if part["verified"] != true || !part["failure"].is_null() {
        return None;
    }
    let signers = part["signers"].as_array()?;
    let set: BTreeSet<_> = signers
        .iter()
        .map(|signer| {
            signer["sha256"]
                .as_str()
                .filter(|s| s.len() == 64 && s.bytes().all(|c| c.is_ascii_hexdigit()))
        })
        .collect::<Option<_>>()?;
    (!set.is_empty() && set.len() == signers.len()).then_some(set)
}

fn agreement(parts: &[Value]) -> Option<bool> {
    let base = verified_set(parts.first()?)?;
    let mut matching = true;
    for part in &parts[1..] {
        matching &= verified_set(part)? == base;
    }
    Some(matching)
}

pub fn inspect(
    dir: &Path,
    input: &Path,
    files: Vec<Value>,
    serial: &str,
    user: u32,
    p: &str,
    raw: &str,
) -> R<Value> {
    let pin = hash(json!([serial, user, p, files]).to_string().as_bytes());
    let q = request(raw, &pin)?;
    let count = files.len();
    let identity = apk_manifest::inspect(input, files, p, user, "apk_identity")?;
    let jar = decompile::checked(dir)?;
    let mut out = decompile::run_helper(
        input,
        &jar,
        &input.join("reader.log"),
        &q,
        count,
        decompile::Reader::Apk,
    )?;
    if stopped() {
        return Err("cancelled".into());
    }
    let parts = out["parts"]
        .as_array_mut()
        .filter(|v| v.len() == count)
        .ok_or("Missing APK results")?;
    for (i, part) in parts.iter_mut().enumerate() {
        part["split"] = identity["parts"][i]["split"].clone();
        part["file"] = identity["parts"][i]["file"].clone();
    }
    let complete = parts.iter().all(|v| v["failure"].is_null());
    if q.mode == "apk_certificates" {
        let same = agreement(parts);
        out["sameSigners"] = json!(same);
        out["allVerified"] = json!(same.is_some());
    } else {
        let next =
            q.offset as u64 + out["rows"].as_array().ok_or("Missing resources")?.len() as u64;
        if out["matches"].as_u64().ok_or("Missing resource count")? > next {
            out["next"] = json!(next);
        }
        out["offset"] = json!(q.offset);
        out["query"] = json!(q.query);
        out["kind"] = json!(q.kind);
    }
    out["complete"] = json!(complete);
    out["mode"] = json!(q.mode);
    out["package"] = json!(p);
    out["profile"] = json!(user);
    out["run"] = json!(pin);
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn compare_sets_only_after_successful_verification() {
        let a = json!({"sha256":"a".repeat(64)});
        let b = json!({"sha256":"b".repeat(64)});
        let part = json!({"verified":true,"signers":[a,b]});
        let reversed = json!({"verified":true,"signers":[b,a]});
        let missing = json!({"verified":true,"signers":[a]});
        assert_eq!(agreement(&[part.clone(), reversed]), Some(true));
        assert_eq!(agreement(&[part.clone(), missing.clone()]), Some(false));
        for bad in [
            json!({"verified":false,"signers":[a]}),
            json!({"verified":true,"signers":[]}),
            json!({"verified":true,"signers":[a,a]}),
            json!({"verified":true,"signers":[{"sha256":"short"}]}),
            json!({"failure":"IOException"}),
        ] {
            assert_eq!(agreement(&[part.clone(), missing.clone(), bad]), None);
        }
        assert_eq!(agreement(&[]), None);
    }

    #[test]
    fn resource_queries_are_pinned() {
        assert!(request(r#"{"mode":"apk_resources","offset":80,"run":"p"}"#, "p").is_ok());
        for raw in [
            r#"{"mode":"apk_resources","offset":80}"#,
            r#"{"mode":"apk_resources","run":"old"}"#,
            r#"{"mode":"apk_resources","offset":-1}"#,
            r#"{"mode":"apk_certificates","query":"x"}"#,
            r#"{"mode":"apk_resources","path":".."}"#,
        ] {
            assert!(request(raw, "p").is_err());
        }
    }
}
