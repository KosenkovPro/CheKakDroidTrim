//! Data-only updates. No client-supplied path, URL or catalog.
use super::*;
use trim_core::knowledge_catalog::{LIMIT, changes, validate, version};

const BUILTIN: &[u8] = include_bytes!("../knowledge/catalog.json");
const URL: &str =
    "https://raw.githubusercontent.com/KosenkovPro/CheKakDroidTrim/main/knowledge/catalog.json";
const FILE: &str = "knowledge-v1.json";
static PREVIEW: Mutex<Option<Vec<u8>>> = Mutex::new(None);

fn builtin() -> R<Value> {
    serde_json::from_slice(BUILTIN).map_err(err)
}
fn fingerprint(v: &Value) -> String {
    hash(v.to_string().as_bytes())
}

pub(super) fn active(dir: &Path) -> R<(Value, &'static str)> {
    CatalogStore::new(dir)?.active()
}

struct CatalogStore<'a> {
    dir: &'a Path,
    base: Value,
}
impl<'a> CatalogStore<'a> {
    fn new(dir: &'a Path) -> R<Self> {
        Ok(Self {
            dir,
            base: builtin()?,
        })
    }
    fn active(&self) -> R<(Value, &'static str)> {
        let base = &self.base;
        let path = self.dir.join(FILE);
        if !path.try_exists().map_err(err)? {
            return Ok((base.clone(), "builtin"));
        }
        let read = || -> R<Value> {
            use std::io::Read;
            let mut bytes = Vec::new();
            fs::File::open(path)
                .map_err(err)?
                .take(LIMIT as u64 + 1)
                .read_to_end(&mut bytes)
                .map_err(err)?;
            validate(&bytes, base)
        };
        match read() {
            Ok(v) if version(&v)? > version(base)? => Ok((v, "updated")),
            Ok(_) => Ok((base.clone(), "obsolete")),
            Err(_) => Ok((base.clone(), "invalid")),
        }
    }
    fn plan(&self, candidate: Option<&[u8]>, reset: bool) -> R<Value> {
        let (current, state) = self.active()?;
        let base = &self.base;
        let mut result = json!({"mode":"knowledge_update","state":state,"current":current["version"],
        "builtin":base["version"],"currentDigest":fingerprint(&current),"source":URL});
        if candidate.is_none() && !reset {
            return Ok(result);
        }
        let next = if let Some(bytes) = candidate {
            validate(bytes, base)?
        } else {
            base.clone()
        };
        if !reset && version(&next)? == version(&current)? && next != current {
            return Err("Conflicting catalog revision".into());
        }
        result["changes"] = changes(&current, &next)?;
        result["target"] = next["version"].clone();
        result["available"] = json!(if reset {
            state != "builtin"
        } else {
            version(&next)? > version(&current)?
        });
        result["digest"] = json!(fingerprint(&next));
        Ok(result)
    }
    fn commit(&self, bytes: Option<&[u8]>, reset: bool, approval: &Value) -> R<Value> {
        let _lease = acquire_device(self.dir)?;
        let preview = self.plan(bytes, reset)?;
        if preview["available"] != true || approval != &preview {
            return Err("Catalog changed. Check again.".into());
        }
        let path = self.dir.join(FILE);
        if reset {
            fs::remove_file(path).map_err(err)?;
        } else {
            save(&path, bytes.ok_or("Missing catalog")?)?;
        }
        let mut status = self.plan(None, false)?;
        let catalog = self.active()?.0;
        if status["currentDigest"] != preview["digest"] {
            return Err("Catalog verification failed".into());
        }
        status["catalog"] = catalog;
        Ok(status)
    }
}

#[tauri::command]
pub async fn knowledge_update(app: AppHandle, action: String, approval: Option<Value>) -> R<Value> {
    let dir = root(&app)?;
    let store = CatalogStore::new(&dir)?;
    match action.as_str() {
        "status" => store.plan(None, false),
        "check" => {
            let bytes = updates::get(URL, LIMIT).await?;
            let result = store.plan(Some(&bytes), false)?;
            *PREVIEW.lock().map_err(err)? = Some(bytes);
            Ok(result)
        }
        "preview_reset" => store.plan(None, true),
        "install" => {
            let bytes = PREVIEW
                .lock()
                .map_err(err)?
                .take()
                .ok_or("Check the catalog first")?;
            store.commit(Some(&bytes), false, &approval.ok_or("Missing consent")?)
        }
        "reset" => store.commit(None, true, &approval.ok_or("Missing consent")?),
        _ => Err("Unknown catalog action".into()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    #[ignore = "requires the published catalog on GitHub main"]
    fn published_install_restart_reset() {
        let bytes = tauri::async_runtime::block_on(updates::get(URL, LIMIT)).unwrap();
        let published = validate(&bytes, &builtin().unwrap()).unwrap();
        let mut earlier = published.clone();
        // Simulate an older built-in revision without altering the remote bytes
        // or introducing a client-controlled URL or catalog into the app.
        earlier["version"] = json!("2026.12.20.1");
        for row in earlier["entries"].as_array_mut().unwrap() {
            row["updated"] = json!("2026-12-20");
        }
        earlier["entries"][0]["en"]["impact"] = json!("Earlier description");
        validate(&serde_json::to_vec(&earlier).unwrap(), &builtin().unwrap()).unwrap();
        let temp = tempfile::tempdir().unwrap();
        let dir = temp.path();
        let open = || CatalogStore {
            dir,
            base: earlier.clone(),
        };
        let preview = open().plan(Some(&bytes), false).unwrap();
        assert_eq!(preview["available"], true);
        assert_eq!(preview["digest"], fingerprint(&published));
        assert!(!preview["changes"].as_array().unwrap().is_empty());
        let mut stale = preview.clone();
        stale["digest"] = json!("0".repeat(64));
        assert!(open().commit(Some(&bytes), false, &stale).is_err());
        assert!(!dir.join(FILE).exists());
        let installed = open().commit(Some(&bytes), false, &preview).unwrap();
        assert_eq!(installed["state"], "updated");
        assert_eq!(fs::read(dir.join(FILE)).unwrap(), bytes);
        assert_eq!(open().active().unwrap(), (published, "updated"));
        assert_eq!(
            open().plan(Some(&bytes), false).unwrap()["available"],
            false
        );
        let reset = open().plan(None, true).unwrap();
        assert_eq!(
            open().commit(None, true, &reset).unwrap()["catalog"],
            earlier
        );
        assert!(!dir.join(FILE).exists());
        println!(
            "Verified published {} {}",
            preview["target"], preview["digest"]
        );
    }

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
        let store = CatalogStore::new(dir).unwrap();
        let base = builtin().unwrap();
        assert_eq!(validate(BUILTIN, &base).unwrap(), base);
        let v = next();
        let bytes = serde_json::to_vec(&v).unwrap();
        let preview = store.plan(Some(&bytes), false).unwrap();
        assert_eq!(preview["changes"].as_array().unwrap().len(), 1);
        assert_eq!(preview["changes"][0]["kind"], "changed");
        assert_eq!(preview["changes"][0]["fields"], json!(["en.impact"]));
        assert!(store.commit(Some(&bytes), false, &Value::Null).is_err());
        let installed = store.commit(Some(&bytes), false, &preview).unwrap();
        assert_eq!(installed["state"], "updated");
        assert_eq!(active(dir).unwrap().0, v);
        assert_eq!(
            store.plan(Some(BUILTIN), false).unwrap()["available"],
            false
        );
        assert!(store.commit(Some(&bytes), false, &preview).is_err());
        let reset = store.plan(None, true).unwrap();
        let restored = store.commit(None, true, &reset).unwrap();
        assert_eq!(restored["catalog"], base);
        assert_eq!(restored["state"], "builtin");
        assert!(!dir.join(FILE).exists());
    }
    #[test]
    fn deny_changed_approval_or_same_version_rewrite() {
        let temp = tempfile::tempdir().unwrap();
        let dir = temp.path();
        let store = CatalogStore::new(dir).unwrap();
        let mut v = next();
        let bytes = serde_json::to_vec(&v).unwrap();
        let approval = store.plan(Some(&bytes), false).unwrap();
        v["entries"][0]["en"]["impact"] = json!("Changed after consent");
        let other = serde_json::to_vec(&v).unwrap();
        assert!(store.commit(Some(&other), false, &approval).is_err());
        assert!(!dir.join(FILE).exists());
        store.commit(Some(&bytes), false, &approval).unwrap();
        assert!(store.plan(Some(&other), false).is_err());
        assert_eq!(fs::read(dir.join(FILE)).unwrap(), bytes);
    }
    #[test]
    fn ambiguous_update_is_rejected_before_preview_and_cache_falls_back() {
        let temp = tempfile::tempdir().unwrap();
        let store = CatalogStore::new(temp.path()).unwrap();
        let candidate = next().to_string();
        let bytes = candidate.replacen(r#""impact":"#, r#""impact":"shadow","impact":"#, 1);
        assert!(store.plan(Some(candidate.as_bytes()), false).unwrap()["available"] == true);
        assert!(store.plan(Some(bytes.as_bytes()), false).is_err());
        let path = temp.path().join(FILE);
        assert!(!path.exists());
        fs::write(&path, bytes).unwrap();
        assert_eq!(store.active().unwrap(), (builtin().unwrap(), "invalid"));
    }
    #[test]
    fn malformed_cache_never_prevents_startup() {
        let temp = tempfile::tempdir().unwrap();
        let dir = temp.path();
        let store = CatalogStore::new(dir).unwrap();
        for (contents, state) in [(b"{".as_slice(), "invalid"), (BUILTIN, "obsolete")] {
            fs::write(dir.join(FILE), contents).unwrap();
            assert_eq!(active(dir).unwrap(), (builtin().unwrap(), state));
            let reset = store.plan(None, true).unwrap();
            assert_eq!(
                store.commit(None, true, &reset).unwrap()["state"],
                "builtin"
            );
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
