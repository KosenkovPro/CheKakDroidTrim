//! Data-only updates. No client-supplied path, URL or catalog.
use super::*;
use std::collections::{BTreeMap, BTreeSet};

const BUILTIN: &[u8] = include_bytes!("../knowledge/catalog.json");
const URL: &str =
    "https://raw.githubusercontent.com/KosenkovPro/CheKakDroidTrim/main/knowledge/catalog.json";
const FILE: &str = "knowledge-v1.json";
const LIMIT: usize = 2 << 20;
static PREVIEW: Mutex<Option<Vec<u8>>> = Mutex::new(None);

fn date(s: &str) -> R<u32> {
    let b = s.as_bytes();
    if b.len() != 10
        || b[4] != b'-'
        || b[7] != b'-'
        || b.iter()
            .enumerate()
            .any(|(i, c)| i != 4 && i != 7 && !c.is_ascii_digit())
    {
        return Err("Invalid catalog date".into());
    }
    let n: u32 = s.replace('-', "").parse().map_err(err)?;
    let (year, month, day) = (n / 10000, n / 100 % 100, n % 100);
    let leap = year.is_multiple_of(4) && (!year.is_multiple_of(100) || year.is_multiple_of(400));
    let max = match month {
        2 if leap => 29,
        2 => 28,
        4 | 6 | 9 | 11 => 30,
        1..=12 => 31,
        _ => 0,
    };
    if year < 2000 || day == 0 || day > max {
        return Err("Invalid catalog date".into());
    }
    Ok(n)
}
fn version(v: &Value) -> R<(u32, u32)> {
    let (day, revision) = v["version"]
        .as_str()
        .and_then(|s| s.rsplit_once('.'))
        .ok_or("Catalog version")?;
    let n: u32 = revision.parse().map_err(err)?;
    if n == 0 || n.to_string() != revision || day.contains('-') {
        return Err("Catalog revision".into());
    }
    Ok((date(&day.replace('.', "-"))?, n))
}
fn fields(v: &Value, keys: &[&str]) -> R<()> {
    if v.as_object()
        .is_some_and(|o| o.len() == keys.len() && keys.iter().all(|k| o.contains_key(*k)))
    {
        Ok(())
    } else {
        Err("Unexpected catalog fields".into())
    }
}
fn text(v: &Value) -> R<&str> {
    v.as_str()
        .filter(|s| {
            !s.is_empty()
                && s.trim() == *s
                && s.len() <= 1024
                && !s.chars().any(|c| {
                    c.is_control() || matches!(c,'\u{202a}'..='\u{202e}'|'\u{2066}'..='\u{2069}')
                })
        })
        .ok_or_else(|| "Invalid catalog text".into())
}
fn entries(v: &Value) -> R<BTreeMap<&str, &Value>> {
    let mut map = BTreeMap::new();
    for row in v["entries"].as_array().ok_or("Missing entries")? {
        let pkg = text(&row["package"])?;
        if !valid(pkg) || map.insert(pkg, row).is_some() {
            return Err("Invalid or duplicate package".into());
        }
    }
    Ok(map)
}
fn guards(v: &Value) -> R<BTreeSet<&str>> {
    Ok(entries(v)?
        .into_iter()
        .filter_map(|(p, row)| (row["evidence"] == "guard").then_some(p))
        .collect())
}
fn validate(bytes: &[u8], builtin: &Value) -> R<Value> {
    if bytes.len() > LIMIT {
        return Err("Catalog too large".into());
    }
    let v: Value = serde_json::from_slice(bytes).map_err(err)?;
    fields(&v, &["schema", "version", "entries", "sources"])?;
    if v["schema"] != 1 || v["sources"] != builtin["sources"] || guards(&v)? != guards(builtin)? {
        return Err("Catalog sources or protection rules require a compatible application".into());
    }
    let release = version(&v)?.0;
    let rows = entries(&v)?;
    if rows.len() > 4096 {
        return Err("Too many entries".into());
    }
    for row in rows.values() {
        fields(
            row,
            &["package", "ru", "en", "updated", "source", "evidence"],
        )?;
        if !matches!(text(&row["source"])?, "original" | "project")
            || !matches!(text(&row["evidence"])?, "guard" | "editorial")
            || date(text(&row["updated"])?)? > release
        {
            return Err("Invalid catalog metadata".into());
        }
        for lang in ["ru", "en"] {
            fields(&row[lang], &["name", "impact"])?;
            text(&row[lang]["name"])?;
            text(&row[lang]["impact"])?;
        }
    }
    Ok(v)
}
fn builtin() -> R<Value> {
    serde_json::from_slice(BUILTIN).map_err(err)
}
pub(super) fn active(dir: &Path) -> R<(Value, &'static str)> {
    let base = builtin()?;
    let path = dir.join(FILE);
    if !path.try_exists().map_err(err)? {
        return Ok((base, "builtin"));
    }
    let read = || -> R<Value> {
        use std::io::Read;
        let mut bytes = Vec::new();
        fs::File::open(path)
            .map_err(err)?
            .take(LIMIT as u64 + 1)
            .read_to_end(&mut bytes)
            .map_err(err)?;
        validate(&bytes, &base)
    };
    match read() {
        Ok(v) if version(&v)? > version(&base)? => Ok((v, "updated")),
        Ok(_) => Ok((base, "obsolete")),
        Err(_) => Ok((base, "invalid")),
    }
}
fn fingerprint(v: &Value) -> String {
    hash(v.to_string().as_bytes())
}
fn plan(dir: &Path, candidate: Option<&[u8]>, reset: bool) -> R<Value> {
    let (current, state) = active(dir)?;
    let base = builtin()?;
    let mut result = json!({"mode":"knowledge_update","state":state,"current":current["version"],
        "builtin":base["version"],"currentDigest":fingerprint(&current),"source":URL});
    if candidate.is_none() && !reset {
        return Ok(result);
    }
    let next = if let Some(bytes) = candidate {
        validate(bytes, &base)?
    } else {
        base
    };
    if !reset && version(&next)? == version(&current)? && next != current {
        return Err("Conflicting catalog revision".into());
    }
    let old = entries(&current)?;
    let new = entries(&next)?;
    let mut changes = vec![];
    for p in old.keys().chain(new.keys()).collect::<BTreeSet<_>>() {
        let kind = match (old.get(p), new.get(p)) {
            (None, Some(_)) => "added",
            (Some(_), None) => "removed",
            (Some(a), Some(b)) if a != b => "changed",
            _ => continue,
        };
        changes.push(json!({"package":p,"kind":kind}));
    }
    result["changes"] = json!(changes);
    result["target"] = next["version"].clone();
    result["available"] = json!(if reset {
        state != "builtin"
    } else {
        version(&next)? > version(&current)?
    });
    result["digest"] = json!(fingerprint(&next));
    Ok(result)
}
fn commit(dir: &Path, bytes: Option<&[u8]>, reset: bool, approval: &Value) -> R<Value> {
    let _lease = acquire_device(dir)?;
    let preview = plan(dir, bytes, reset)?;
    if preview["available"] != true || approval != &preview {
        return Err("Catalog changed. Check again.".into());
    }
    let path = dir.join(FILE);
    if reset {
        fs::remove_file(path).map_err(err)?;
    } else {
        save(&path, bytes.ok_or("Missing catalog")?)?;
    }
    let mut status = plan(dir, None, false)?;
    let catalog = active(dir)?.0;
    if status["currentDigest"] != preview["digest"] {
        return Err("Catalog verification failed".into());
    }
    status["catalog"] = catalog;
    Ok(status)
}

#[tauri::command]
pub async fn knowledge_update(app: AppHandle, action: String, approval: Option<Value>) -> R<Value> {
    let dir = root(&app)?;
    match action.as_str() {
        "status" => plan(&dir, None, false),
        "check" => {
            let bytes = updates::get(URL, LIMIT).await?;
            let result = plan(&dir, Some(&bytes), false)?;
            *PREVIEW.lock().map_err(err)? = Some(bytes);
            Ok(result)
        }
        "preview_reset" => plan(&dir, None, true),
        "install" => {
            let bytes = PREVIEW
                .lock()
                .map_err(err)?
                .take()
                .ok_or("Check the catalog first")?;
            commit(
                &dir,
                Some(&bytes),
                false,
                &approval.ok_or("Missing consent")?,
            )
        }
        "reset" => commit(&dir, None, true, &approval.ok_or("Missing consent")?),
        _ => Err("Unknown catalog action".into()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn next() -> Value {
        let mut v = builtin().unwrap();
        let (day, revision) = version(&v).unwrap();
        v["version"] = json!(format!(
            "{}.{:02}.{:02}.{}",
            day / 10000,
            day / 100 % 100,
            day % 100,
            revision + 1
        ));
        v["entries"][0]["en"]["impact"] = json!("Revised description");
        v
    }
    #[test]
    fn install_restart_and_reset() {
        let temp = tempfile::tempdir().unwrap();
        let dir = temp.path();
        let base = builtin().unwrap();
        assert_eq!(validate(BUILTIN, &base).unwrap(), base);
        let v = next();
        let bytes = serde_json::to_vec(&v).unwrap();
        let preview = plan(dir, Some(&bytes), false).unwrap();
        assert_eq!(preview["changes"].as_array().unwrap().len(), 1);
        assert_eq!(preview["changes"][0]["kind"], "changed");
        assert!(commit(dir, Some(&bytes), false, &Value::Null).is_err());
        let installed = commit(dir, Some(&bytes), false, &preview).unwrap();
        assert_eq!(installed["state"], "updated");
        assert_eq!(active(dir).unwrap().0, v);
        assert_eq!(plan(dir, Some(BUILTIN), false).unwrap()["available"], false);
        assert!(commit(dir, Some(&bytes), false, &preview).is_err());
        let reset = plan(dir, None, true).unwrap();
        let restored = commit(dir, None, true, &reset).unwrap();
        assert_eq!(restored["catalog"], base);
        assert_eq!(restored["state"], "builtin");
        assert!(!dir.join(FILE).exists());
    }
    #[test]
    fn deny_changed_approval_or_same_version_rewrite() {
        let temp = tempfile::tempdir().unwrap();
        let dir = temp.path();
        let mut v = next();
        let bytes = serde_json::to_vec(&v).unwrap();
        let approval = plan(dir, Some(&bytes), false).unwrap();
        v["entries"][0]["en"]["impact"] = json!("Changed after consent");
        let other = serde_json::to_vec(&v).unwrap();
        assert!(commit(dir, Some(&other), false, &approval).is_err());
        assert!(!dir.join(FILE).exists());
        commit(dir, Some(&bytes), false, &approval).unwrap();
        assert!(plan(dir, Some(&other), false).is_err());
        assert_eq!(fs::read(dir.join(FILE)).unwrap(), bytes);
    }
    #[test]
    fn malformed_cache_never_prevents_startup() {
        let temp = tempfile::tempdir().unwrap();
        let dir = temp.path();
        for (contents, state) in [(b"{".as_slice(), "invalid"), (BUILTIN, "obsolete")] {
            fs::write(dir.join(FILE), contents).unwrap();
            assert_eq!(active(dir).unwrap(), (builtin().unwrap(), state));
            let reset = plan(dir, None, true).unwrap();
            assert_eq!(commit(dir, None, true, &reset).unwrap()["state"], "builtin");
        }
    }
    #[test]
    fn invalid_entries_and_protection_drift() {
        let base = builtin().unwrap();
        let mut v = next();
        let duplicate = v["entries"][0].clone();
        v["entries"].as_array_mut().unwrap().push(duplicate);
        assert!(validate(v.to_string().as_bytes(), &base).is_err());
        for (path, bad) in [
            ("/version", "2026.02.29.1"),
            ("/version", "2026.12.20.01"),
            ("/entries/0/updated", "9999-12-31"),
            ("/entries/0/en/name", ""),
            ("/entries/0/ru/impact", "a\u{202e}b"),
            ("/entries/0/package", "../invalid"),
            ("/entries/0/evidence", "firmware"),
            ("/sources/guard", "https://example.org"),
        ] {
            let mut v = next();
            *v.pointer_mut(path).unwrap() = json!(bad);
            assert!(validate(v.to_string().as_bytes(), &base).is_err(), "{path}");
        }
        let mut v = next();
        let row = v["entries"]
            .as_array_mut()
            .unwrap()
            .iter_mut()
            .find(|r| r["evidence"] == "guard")
            .unwrap();
        row["evidence"] = json!("editorial");
        assert!(validate(v.to_string().as_bytes(), &base).is_err());
        assert!(validate(&vec![0; LIMIT + 1], &base).is_err());
    }
}
