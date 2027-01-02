//! The registry repository supplies data. The application repository independently pins reviewed bytes.
use super::*;
use std::io::Read;
const DATA: &str =
    "https://raw.githubusercontent.com/KosenkovPro/CheKakPrivacyRegistry/main/registry.json";
const PIN: &str =
    "https://raw.githubusercontent.com/KosenkovPro/CheKakDroidTrim/main/knowledge/privacy.sha256";
const ACTIVE: &str = "privacy-active.json";
const CACHE: &str = "privacy-preview.json";
const PREF: &str = "privacy-schedule.json";
const LIMIT: usize = 2 * 1024 * 1024;
static LOCK: Mutex<()> = Mutex::new(());
fn revision(v: &Value) -> R<[u32; 3]> {
    v["version"]
        .as_str()
        .ok_or("version")?
        .split('.')
        .map(|s| s.parse::<u32>().map_err(err))
        .collect::<R<Vec<_>>>()?
        .try_into()
        .map_err(|_| "version".into())
}
fn valid(v: &Value) -> R<()> {
    revision(v)?;
    let apps = v["apps"].as_array().ok_or("apps")?;
    if v["schema"] != 1 || apps.is_empty() || apps.len() > 5000 {
        return Err("registry".into());
    }
    for key in ["sources", "publishers"] {
        for entry in v[key].as_object().ok_or("sources")?.values() {
            let url = reqwest::Url::parse(entry["url"].as_str().ok_or("url")?).map_err(err)?;
            if url.scheme() != "https"
                || !url.username().is_empty()
                || url.password().is_some()
                || url.port().is_some()
                || !matches!(
                    url.host_str(),
                    Some(
                        "rks.global"
                            | "www.rustore.ru"
                            | "support.google.com"
                            | "play.google.com"
                            | "f-droid.org"
                            | "support.kaspersky.ru"
                    )
                )
            {
                return Err("source domain".into());
            }
        }
    }
    let mut ids = std::collections::BTreeSet::new();
    for a in apps {
        let id = a["package"].as_str().ok_or("package")?;
        if !id.contains('.')
            || !id
                .bytes()
                .all(|c| c.is_ascii_alphanumeric() || b"._".contains(&c))
            || !ids.insert(id)
            || !a["name"].is_string()
            || !matches!(
                a["category"].as_str(),
                Some(
                    "finance"
                        | "commerce"
                        | "communication"
                        | "utilities"
                        | "travel"
                        | "media"
                        | "security"
                        | "stores"
                )
            )
            || !v["publishers"][a["publisher"].to_string()].is_object()
        {
            return Err("app".into());
        }
        let history = a["history"].as_array().ok_or("history")?;
        if history.len() > 128 {
            return Err("history".into());
        }
        for h in history {
            let f = &v["findings"][h["finding"].as_str().ok_or("finding")?];
            if !v["sources"][f["source"].as_str().ok_or("source")?].is_object()
                || !matches!(
                    f["kind"].as_str(),
                    Some(
                        "static"
                            | "observed"
                            | "limited"
                            | "report"
                            | "declared"
                            | "correction"
                            | "reply"
                    )
                )
                || !matches!(
                    f["topic"].as_str(),
                    Some("vpn" | "clients" | "inventory" | "restriction")
                )
                || ["ru", "en", "zh"].iter().any(|k| !f[*k].is_string())
                || [&f["page"], &h["page"]]
                    .iter()
                    .any(|p| !p.is_null() && !p.is_u64())
            {
                return Err("finding".into());
            }
        }
    }
    Ok(())
}
fn read(dir: &Path, file: &str) -> R<Value> {
    let mut b = vec![];
    fs::File::open(dir.join(file))
        .map_err(err)?
        .take(LIMIT as u64 * 2 + 1)
        .read_to_end(&mut b)
        .map_err(err)?;
    if b.len() > LIMIT * 2 {
        return Err("size".into());
    }
    serde_json::from_slice(&b).map_err(err)
}
fn unpack(record: &Value) -> R<Value> {
    let raw = record["raw"].as_str().ok_or("missing data")?;
    if raw.len() > LIMIT || record["digest"] != hash(raw.as_bytes()) {
        return Err("digest".into());
    }
    let v = serde_json::from_str(raw).map_err(err)?;
    valid(&v)?;
    Ok(v)
}
fn builtin() -> R<Value> {
    serde_json::from_str(include_str!("../knowledge/privacy.json")).map_err(err)
}
pub(super) fn active(dir: &Path) -> R<Value> {
    let base = builtin()?;
    if let Ok(v) = read(dir, ACTIVE).and_then(|r| unpack(&r))
        && revision(&v)? > revision(&base)?
    {
        return Ok(v);
    }
    Ok(base)
}
fn diff(old: &Value, new: &Value) -> Value {
    fn index(v: &Value) -> std::collections::BTreeMap<&str, Value> {
        v["apps"]
            .as_array()
            .unwrap()
            .iter()
            .map(|a| {
                let evidence: Vec<_> = a["history"]
                    .as_array()
                    .unwrap()
                    .iter()
                    .map(|h| {
                        let f = &v["findings"][h["finding"].as_str().unwrap()];
                        json!([f, v["sources"][f["source"].as_str().unwrap()]])
                    })
                    .collect();
                (
                    a["package"].as_str().unwrap(),
                    json!([a, v["publishers"][a["publisher"].to_string()], evidence]),
                )
            })
            .collect()
    }
    let a = index(old);
    let b = index(new);
    let mut result = vec![];
    for id in a
        .keys()
        .chain(b.keys())
        .collect::<std::collections::BTreeSet<_>>()
    {
        if a.get(id) != b.get(id) {
            result.push(json!({"package":id,"change":if !a.contains_key(id){"added"}else if !b.contains_key(id){"removed"}else{"changed"}}))
        }
    }
    json!(result)
}
fn status(dir: &Path, reset: bool) -> R<Value> {
    let base = builtin()?;
    let current = active(dir)?;
    let pref = read(dir, PREF).unwrap_or_default();
    let days = pref["intervalDays"]
        .as_u64()
        .filter(|n| matches!(n, 1 | 7))
        .unwrap_or_default();
    let last = pref["checked"].as_u64().unwrap_or(0);
    let mut out = json!({"mode":"registry_update","source":DATA,"pin":PIN,"builtin":base["version"],"current":current["version"],"intervalDays":days,"checked":last,"due":days>0 && now().saturating_sub(last as u128)>=days as u128*86400000,"available":false,"invalid":dir.join(ACTIVE).exists()&&base==current,"changes":[]});
    let (target, digest) = if reset {
        (base, hash(include_bytes!("../knowledge/privacy.json")))
    } else {
        let Ok(cache) = read(dir, CACHE) else {
            return Ok(out);
        };
        let Ok(next) = unpack(&cache) else {
            out["invalidPreview"] = json!(true);
            return Ok(out);
        };
        (next, cache["digest"].as_str().ok_or("digest")?.to_owned())
    };
    if target != current && revision(&target)? == revision(&current)? {
        out["invalidPreview"] = json!(true);
        return Ok(out);
    }
    out["digest"] = json!(digest);
    out["target"] = target["version"].clone();
    out["changes"] = diff(&current, &target);
    out["available"] = json!(if reset {
        dir.join(ACTIVE).exists()
    } else {
        revision(&target)? > revision(&current)?
    });
    Ok(out)
}
fn commit(dir: &Path, action: &str, approval: Value) -> R<Value> {
    let _lease = acquire_device(dir)?;
    if action == "schedule" {
        let days = approval["intervalDays"]
            .as_u64()
            .filter(|x| matches!(x, 0 | 1 | 7))
            .ok_or("interval")?;
        save(
            &dir.join(PREF),
            json!({"intervalDays":days,"checked":status(dir,false)?["checked"]})
                .to_string()
                .as_bytes(),
        )?;
    } else {
        let reset = action == "reset";
        let plan = status(dir, reset)?;
        if plan["available"] != true
            || ["current", "target", "digest", "changes"]
                .iter()
                .any(|k| plan[*k] != approval[*k])
        {
            return Err("Check registry again".into());
        }
        if reset {
            fs::remove_file(dir.join(ACTIVE)).map_err(err)?
        } else {
            let record = read(dir, CACHE)?;
            unpack(&record)?;
            if record["digest"] != plan["digest"] {
                return Err("digest".into());
            }
            save(&dir.join(ACTIVE), record.to_string().as_bytes())?;
        }
        if active(dir)?["version"] != plan["target"] {
            return Err("Registry verification failed".into());
        }
    }
    let mut out = status(dir, false)?;
    out["catalog"] = active(dir)?;
    Ok(out)
}
fn verified(bytes: Vec<u8>, pin: &[u8]) -> R<Value> {
    let digest = hash(&bytes);
    if std::str::from_utf8(pin).map_err(err)?.trim() != digest {
        return Err("Unreviewed registry digest".into());
    }
    let record = json!({"raw":String::from_utf8(bytes).map_err(err)?,"digest":digest});
    unpack(&record)?;
    Ok(record)
}
#[tauri::command]
pub async fn registry_update(app: AppHandle, action: String, approval: Option<Value>) -> R<Value> {
    let dir = root(&app)?;
    if action == "check" || action == "tick" {
        if action == "tick" && status(&dir, false)?["due"] != true {
            return status(&dir, false);
        }
        let pin = updates::get(PIN, 128).await?;
        let record = verified(updates::get(DATA, LIMIT).await?, &pin)?;
        let _lock = LOCK.lock().map_err(err)?;
        let _lease = acquire_device(&dir)?;
        let s = status(&dir, false)?;
        if action == "tick" && s["due"] != true {
            return Ok(s);
        }
        let candidate = unpack(&record)?;
        let current = active(&dir)?;
        if revision(&candidate)? < revision(&current)?
            || (revision(&candidate)? == revision(&current)? && candidate != current)
        {
            return Err("Old or conflicting registry".into());
        }
        save(&dir.join(CACHE), record.to_string().as_bytes())?;
        save(
            &dir.join(PREF),
            json!({"intervalDays":s["intervalDays"],"checked":now()})
                .to_string()
                .as_bytes(),
        )?;
        return status(&dir, false);
    }
    let _lock = LOCK.lock().map_err(err)?;
    match action.as_str() {
        "status" => status(&dir, false),
        "preview_reset" => status(&dir, true),
        "install" | "reset" | "schedule" => commit(&dir, &action, approval.ok_or("approval")?),
        _ => Err("Unknown registry action".into()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn pin_and_data_constraints() {
        let bytes = include_bytes!("../knowledge/privacy.json").to_vec();
        let pin = include_bytes!("../knowledge/privacy.sha256");
        verified(bytes.clone(), pin).unwrap();
        assert!(verified(bytes, b"wrong").is_err());
        let mut base = builtin().unwrap();
        base["sources"]["rks"]["url"] = json!("https://example.com");
        assert!(valid(&base).is_err());
        let mut base = builtin().unwrap();
        base["apps"][0]["history"][0]["finding"] = json!("unknown");
        assert!(valid(&base).is_err());
    }
    #[test]
    fn opt_in_offline_install_and_reset() {
        let tmp = tempfile::tempdir().unwrap();
        let dir = tmp.path();
        assert_eq!(status(dir, false).unwrap()["due"], false);
        assert!(commit(dir, "schedule", json!({"intervalDays":3})).is_err());
        assert_eq!(
            commit(dir, "schedule", json!({"intervalDays":7})).unwrap()["due"],
            true
        );
        assert_eq!(
            commit(dir, "schedule", json!({"intervalDays":0})).unwrap()["due"],
            false
        );
        let mut candidate = builtin().unwrap();
        let [major, minor, patch] = revision(&candidate).unwrap();
        candidate["version"] = json!(format!("{major}.{minor}.{}", patch + 1));
        candidate["sources"]["rks"]["author"] = json!("Updated attribution");
        let data = candidate.to_string().into_bytes();
        let pin = hash(&data);
        let record = verified(data, pin.as_bytes()).unwrap();
        save(&dir.join(CACHE), record.to_string().as_bytes()).unwrap();
        let plan = status(dir, false).unwrap();
        save(&dir.join(CACHE), b"{}").unwrap();
        assert_eq!(status(dir, false).unwrap()["invalidPreview"], true);
        assert!(commit(dir, "install", plan.clone()).is_err());
        save(&dir.join(CACHE), record.to_string().as_bytes()).unwrap();
        assert!(plan["changes"].as_array().unwrap().len() > 1);
        let mut wrong = plan.clone();
        wrong["digest"] = json!("stale");
        assert!(commit(dir, "install", wrong).is_err());
        let installed = commit(dir, "install", plan).unwrap();
        assert_eq!(installed["catalog"], candidate);
        assert_eq!(installed["available"], false);
        let reset = status(dir, true).unwrap();
        let reverted = commit(dir, "reset", reset).unwrap();
        assert_eq!(reverted["catalog"], builtin().unwrap());
        assert_eq!(reverted["available"], true);
        save(&dir.join(ACTIVE), b"broken").unwrap();
        assert_eq!(status(dir, false).unwrap()["invalid"], true);
        assert_eq!(active(dir).unwrap(), builtin().unwrap());
    }
}
