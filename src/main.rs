#![cfg_attr(all(windows, not(debug_assertions)), windows_subsystem = "windows")]
use serde::Deserialize;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{
    fs,
    io::Write,
    path::{Path, PathBuf},
    sync::{
        Mutex,
        atomic::{AtomicBool, Ordering},
    },
    time::{SystemTime, UNIX_EPOCH},
};
use tauri::{AppHandle, Emitter, Manager};
use trim_core::{actions::*, data::*, *};
mod apk_manifest;
mod apk_view;
mod archive;
mod containers;
mod decompile;
mod dispatch;
use dispatch::Job;
mod guard;
mod knowledge;
mod lab;
mod mcp;
mod oem;
#[cfg(test)]
mod oem_lab;
mod performance;
#[cfg(windows)]
mod picker;
mod privacy;
mod privacy_scan;
mod privacy_watch;
mod privacy_profile;
mod profile_links;
mod reactivation;
mod recovery;
mod safe;
mod selection;
mod transfer;
mod updates;
mod registry;
mod vault;
static BUSY: Mutex<()> = Mutex::new(());
static STOP: AtomicBool = AtomicBool::new(false);
static ADB: Mutex<String> = Mutex::new(String::new());
fn err(e: impl ToString) -> String {
    e.to_string()
}
fn now() -> u128 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis()
}
fn hash(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}
fn root(app: &AppHandle) -> R<PathBuf> {
    let p = app.path().app_local_data_dir().map_err(err)?;
    for d in ["logs", "backups"] {
        fs::create_dir_all(p.join(d)).map_err(err)?
    }
    Ok(p)
}
fn log(p: &Path, v: &Value) -> R<()> {
    writeln!(
        fs::OpenOptions::new()
            .append(true)
            .create(true)
            .open(p.join("logs/history.jsonl"))
            .map_err(err)?,
        "{v}"
    )
    .map_err(err)
}
fn save(p: &Path, b: &[u8]) -> R<()> {
    #[cfg(windows)]
    let p = fs::canonicalize(p.parent().ok_or("path")?)
        .map_err(err)?
        .join(p.file_name().ok_or("filename")?);
    let mut f = tempfile::NamedTempFile::new_in(p.parent().ok_or("path")?).map_err(err)?;
    f.write_all(b).map_err(err)?;
    f.as_file().sync_all().map_err(err)?;
    f.persist(p).map_err(err)?;
    Ok(())
}
fn inventory_meta(t: &mut impl Transport, d: &Scan, dir: &Path) -> Value {
    let mut versions = json!({});
    let mut ratings = json!({});
    let cats = catalogs(dir);
    for u in &d.users {
        if let Some(id) = u.id
            && u.issues.is_empty()
        {
            if d.sdk.unwrap_or_default() >= 28
                && let Ok(v) = shell(
                    t,
                    &d.serial,
                    &format!("pm list packages -s -u --show-versioncode --user {id}"),
                )
            {
                let mut entries = json!({});
                for line in v.lines() {
                    if let Some((p, code)) = line
                        .strip_prefix("package:")
                        .and_then(|x| x.split_once(" versionCode:"))
                        && u.rows.contains_key(p)
                        && code.parse::<u64>().is_ok()
                    {
                        entries[p] = json!(code);
                    }
                }
                versions[id.to_string()] = entries;
            }
            for p in u.rows.keys() {
                let values: Vec<_> = cats
                    .iter()
                    .filter_map(|c| c["data"][p]["removal"].as_str())
                    .collect();
                ratings[p] = json!(values.join("/"));
            }
        }
    }
    let generations = identity::generations(t, &d.serial).ok();
    // Keep only an equality marker. An unreadable boot UUID is not a reboot.
    let boot = shell(t, &d.serial, "cat /proc/sys/kernel/random/boot_id")
        .ok()
        .map(|s| s.trim().to_ascii_lowercase())
        .filter(|s| {
            s.len() == 36
                && s.bytes().enumerate().all(|(i, b)| {
                    if matches!(i, 8 | 13 | 18 | 23) {
                        b == b'-'
                    } else {
                        b.is_ascii_hexdigit()
                    }
                })
                && s.bytes().any(|b| b != b'0' && b != b'-')
        })
        .map(|s| hash(s.as_bytes()));
    let slot = shell(t, &d.serial, "getprop ro.boot.slot_suffix")
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| matches!(s.as_str(), "_a" | "_b"));
    json!({"versions":versions,"ratings":ratings,"firmware":firmware::read(t,d),"profileGenerations":generations,
        "bootDigest":boot,"bootSlot":slot})
}
fn backup(dir: &Path, d: &Scan, meta: Value) -> R<String> {
    let p = dir.join("backups").join(hash(d.serial.as_bytes()));
    fs::create_dir_all(&p).map_err(err)?;
    let mut v = snapshot(d, now());
    v["meta"] = meta;
    validate(&v)?;
    let mut f = tempfile::Builder::new()
        .prefix(&format!("{}-", now()))
        .suffix(".json")
        .tempfile_in(p)
        .map_err(err)?;
    f.write_all(v.to_string().as_bytes()).map_err(err)?;
    f.as_file().sync_all().map_err(err)?;
    Ok(f.keep().map_err(err)?.1.display().to_string())
}
fn snapshots(dir: &Path, serial: &str) -> R<Vec<String>> {
    let p = dir.join("backups").join(hash(serial.as_bytes()));
    if !p.exists() {
        return Ok(vec![]);
    }
    let mut ids = Vec::new();
    for entry in fs::read_dir(p).map_err(err)? {
        let entry = entry.map_err(err)?;
        if entry.file_type().map_err(err)?.is_file()
            && let Some(id) = entry.file_name().to_str()
            && id.ends_with(".json")
        {
            ids.push(id.to_owned())
        }
    }
    ids.sort_unstable_by(|a, b| b.cmp(a));
    Ok(ids)
}
fn load_snapshot(dir: &Path, serial: &str, id: &str) -> R<Value> {
    if !snapshots(dir, serial)?.iter().any(|x| x == id) {
        return Err("Unknown snapshot".into());
    }
    let p = dir.join("backups").join(hash(serial.as_bytes())).join(id);
    let v: Value = serde_json::from_slice(&fs::read(p).map_err(err)?).map_err(err)?;
    validate(&v)?;
    if v["device_id"] != serial {
        return Err("Device mismatch".into());
    }
    Ok(v)
}
#[tauri::command]
fn cancel() {
    STOP.store(true, Ordering::Relaxed)
}
fn stopped() -> bool {
    STOP.load(Ordering::Relaxed)
}
fn path() -> String {
    let v = ADB.lock().unwrap().clone();
    if !v.is_empty() {
        return v;
    }
    let exe = if cfg!(windows) { "adb.exe" } else { "adb" };
    let mut paths: Vec<_> =
        std::env::split_paths(&std::env::var_os("PATH").unwrap_or_default()).collect();
    if let Some(sdk) = std::env::var_os("ANDROID_HOME") {
        paths.push(PathBuf::from(sdk).join("platform-tools"));
    }
    if cfg!(target_os = "macos") {
        paths.extend(["/opt/homebrew/bin", "/usr/local/bin"].map(PathBuf::from));
    }
    paths
        .into_iter()
        .filter(|p| p.is_absolute())
        .map(|p| p.join(exe))
        .find(|p| p.is_file())
        .map(|p| p.display().to_string())
        .unwrap_or_default()
}
#[tauri::command]
async fn run(app: AppHandle, id: u64, serial: String, job: Job) -> R<Value> {
    tauri::async_runtime::spawn_blocking(move || dispatch_job(app, id, serial, job))
        .await
        .map_err(err)?
}
fn acquire_device(dir: &Path) -> R<fs::File> {
    // LockFileEx needs a handle opened for reading or writing, not append only.
    let f = fs::OpenOptions::new()
        .create(true)
        .truncate(false)
        .read(true)
        .write(true)
        .open(dir.join("device.lock"))
        .map_err(err)?;
    f.try_lock().map_err(|e| format!("device lock: {e}"))?;
    Ok(f)
}
fn dispatch_job(app: AppHandle, id: u64, serial: String, job: Job) -> R<Value> {
    let _guard = BUSY.try_lock().map_err(|_| "busy")?;
    STOP.store(false, Ordering::Relaxed);
    let dir = root(&app)?;
    let s = serial.as_str();
    let adb_path = path();
    let event = |v: Value| {
        let serial = if v.get("transfer").is_some() { "" } else { s };
        let v = json!({"id":id,"serial":serial,"time":now(),"entry":v});
        let _ = app.emit("progress", &v);
        let _ = log(&dir, &v);
    };
    let mut t = Adb {
        path: adb_path.clone(),
        cancelled: stopped,
        report: |stage: &str, ms: u128, code: i32, lines: usize, status: &str, warning: &str| {
            event(
                json!({"stage":stage,"ms":ms,"code":code,"lines":lines,"status":status,"warning":warning.chars().take(1000).collect::<String>()}),
            )
        },
    };
    // Compensation must use the same binary and continue after cancellation.
    let mut rollback = Adb {
        path: adb_path.clone(),
        cancelled: || false,
        report: |_: &str, _: u128, _: i32, _: usize, _: &str, _: &str| {},
    };
    dispatch::run(
        dispatch::Context {
            id,
            dir: &dir,
            serial: s,
            adb_path: &adb_path,
            event: &event,
            confirm: &|user, ids, point| safe::ask(&app, id, s, user, ids, point),
        },
        job,
        &mut t,
        &mut rollback,
    )
}
fn read_cache(p: &Path, k: &str) -> Option<Value> {
    for ext in ["json", "bak"] {
        if let Ok(bytes) = fs::read(p.join(format!("{k}.{ext}")))
            && let Ok(v) = serde_json::from_slice::<Value>(&bytes)
            && v["format"] == k
            && v["rejected"].is_array()
            && v["data"].is_object()
            && v["checksum"] == hash(v["data"].to_string().as_bytes())
        {
            return Some(v);
        }
    }
    None
}
fn catalogs(p: &Path) -> Vec<Value> {
    ["NG", "UAD"]
        .iter()
        .filter_map(|k| read_cache(p, k))
        .collect()
}
fn cache(p: &Path, b: &[u8], source: &str) -> R<Value> {
    let mut v = catalog(b)?;
    v["hash"] = json!(hash(b));
    v["time"] = json!(now());
    v["source"] = json!(source);
    v["checksum"] = json!(hash(v["data"].to_string().as_bytes()));
    let k = v["format"].as_str().unwrap();
    if let Some(prev) = read_cache(p, k) {
        save(&p.join(format!("{k}.bak")), prev.to_string().as_bytes())?;
    }
    save(
        &p.join(format!("{}.json", v["format"].as_str().unwrap())),
        v.to_string().as_bytes(),
    )?;
    Ok(json!(catalogs(p)))
}
#[tauri::command]
async fn files(app: AppHandle, op: String, value: String) -> R<Value> {
    tauri::async_runtime::spawn_blocking(move || {
        let dir = root(&app)?;
        file_action(dir, op, value, |dialog, save| {
            if save {
                dialog.save_file()
            } else {
                dialog.pick_file()
            }
            .ok_or("cancelled".to_string())
        })
    })
    .await
    .map_err(err)?
}

fn file_action(
    dir: PathBuf,
    op: String,
    value: String,
    pick: impl FnOnce(rfd::FileDialog, bool) -> R<PathBuf>,
) -> R<Value> {
    let dialog = rfd::FileDialog::new();
    match op.as_str() {
        "init" => {
            let v = fs::read_to_string(dir.join("adb.txt")).unwrap_or_default();
            *ADB.lock().unwrap() = v;
            let knowledge = knowledge::active(&dir)?.0;
            let registry = registry::active(&dir)?;
            return Ok(json!({"path":path(),"cats":catalogs(&dir),"knowledge":knowledge,"registry":registry,"registryScheduler":true}));
        }
        "registry_source" => {
            let registry = registry::active(&dir)?;
            let allowed = ["sources", "publishers"].iter().any(|key| {
                registry[*key].as_object().is_some_and(|entries| {
                    entries.values().any(|entry| entry["url"] == value)
                })
            });
            if !allowed || !value.starts_with("https://") {
                return Err("Unknown registry source".into());
            }
            open::that(value).map_err(err)?;
        }
        "adb" | "reset" => {
            let _guard = BUSY.try_lock().map_err(|_| "busy")?;
            let v = if op == "reset" {
                String::new()
            } else {
                let p = pick(dialog, false)?;
                if !p
                    .file_name()
                    .unwrap_or_default()
                    .to_string_lossy()
                    .eq_ignore_ascii_case(if cfg!(windows) { "adb.exe" } else { "adb" })
                {
                    return Err("ADB ?".into());
                }
                p.display().to_string()
            };
            save(&dir.join("adb.txt"), v.as_bytes())?;
            *ADB.lock().unwrap() = v;
            return Ok(json!(path()));
        }
        "logs" | "backups" => open::that(dir.join(op)).map_err(err)?,
        "recoveryHistory" => {
            let (serial,user):(String,u32)=serde_json::from_str(&value).map_err(err)?;
            let records=safe::trial_history(&dir,&serial,user);
            return Ok(json!(records.into_iter().map(|r|json!({
                "time":r["time"],"to":r["to"],"generation":r["generation"],"build":r["build"],
                "bootDigest":r["bootDigest"],"snapshot":r["snapshot"],"applied":r["applied"],
                "reviewAfter":r["reviewAfter"],"archives":r["archives"].as_array().map(|a|a.iter().map(|v|json!({"package":v["package"],"archiveId":v["archiveId"],"digest":v["digest"]})).collect::<Vec<_>>())
            })).collect::<Vec<_>>()));
        }
        "batches" => return Ok(json!(selection::history(&dir, &value))),
        "rollbackDigest" => return Ok(json!(hash(value.as_bytes()))),
        "history" => {
            return Ok(json!(
                fs::read_to_string(dir.join("logs/history.jsonl"))
                    .unwrap_or_default()
                    .lines()
                    .rev()
                    .take(500)
                    .filter_map(|l| serde_json::from_str::<Value>(l).ok())
                    .collect::<Vec<_>>()
            ));
        }
        "snapshots" => return Ok(json!(snapshots(&dir, &value)?)),
        "saved" => {
            let (serial, id): (String, String) = serde_json::from_str(&value).map_err(err)?;
            return load_snapshot(&dir, &serial, &id);
        }
        "snapshot" | "restoreSource" => {
            let serial = if op == "restoreSource" {
                let (serial, id): (String, Option<String>) =
                    serde_json::from_str(&value).map_err(err)?;
                if let Some(id) = id {
                    return selection::snapshot_source(&load_snapshot(&dir, &serial, &id)?);
                }
                serial
            } else {
                value
            };
            let p = pick(
                dialog
                    .set_directory(dir.join("backups").join(hash(serial.as_bytes())))
                    .add_filter("JSON", &["json"]),
                false,
            )?;
            let bytes = fs::read(p).map_err(err)?;
            let v = serde_json::from_slice(bytes.strip_prefix(&[239, 187, 191]).unwrap_or(&bytes))
                .map_err(err)?;
            if op == "restoreSource" {
                return selection::snapshot_source(&v);
            }
            validate(&v)?;
            return Ok(v);
        }
        "catalog" => {
            let p = pick(dialog.add_filter("JSON", &["json"]), false)?;
            return cache(&dir, &fs::read(&p).map_err(err)?, &p.display().to_string());
        }
        "txt" => {
            let p = pick(dialog.add_filter("TXT", &["txt"]), false)?;
            let content = fs::read_to_string(&p).map_err(err)?;
            save(
                &dir.join(format!("{}.txt", hash(value.as_bytes()))),
                p.display().to_string().as_bytes(),
            )?;
            return Ok(json!(content));
        }
        "auto" => {
            return Ok(json!(
                fs::read_to_string(
                    fs::read_to_string(dir.join(format!("{}.txt", hash(value.as_bytes()))))
                        .map_err(err)?
                )
                .map_err(err)?
            ));
        }
        "observation_json" | "observation_html" | "observation_pdf" => {
            use base64::{Engine, engine::general_purpose::STANDARD};
            let ext = &op["observation_".len()..];
            if value.len() > 32 * 1024 * 1024 {
                return Err("Report too large".into());
            }
            let bytes = match ext {
                "pdf" => STANDARD.decode(value).map_err(err)?,
                "json" => {
                    serde_json::from_str::<Value>(&value).map_err(err)?;
                    value.into_bytes()
                }
                _ => value.into_bytes(),
            };
            if (ext == "pdf" && !bytes.starts_with(b"%PDF-"))
                || (ext == "html" && !bytes.starts_with(b"<!doctype html>"))
            {
                return Err("Invalid observation export".into());
            }
            let p = pick(dialog.set_file_name(format!("observation.{ext}"))
                .add_filter(ext.to_uppercase(), &[ext]), true)?;
            if p.extension().and_then(|v| v.to_str()) != Some(ext) {
                return Err(format!("Expected .{ext}"));
            }
            save(&p, &bytes)?;
        }
        "export" | "report" => {
            let p = pick(
                dialog
                    .set_file_name(if op == "export" {
                        "uad_exported_selection.txt"
                    } else {
                        "diagnostics.txt"
                    })
                    .add_filter("TXT", &["txt"]),
                true,
            )?;
            if p.extension().and_then(|x| x.to_str()) != Some("txt") {
                return Err(".txt".into());
            }
            save(&p, value.as_bytes())?
        }
        "store" => open::that("https://chekak.store/").map_err(err)?,
        "github" => open::that("https://github.com/KosenkovPro/CheKakDroidTrim").map_err(err)?,
        "telegram" => open::that("https://t.me/chekakstore").map_err(err)?,
        "mail" => open::that("mailto:support@chekak.store").map_err(err)?,
        _ => return Err("operation".into()),
    }
    Ok(Value::Null)
}
fn main() {
    mcp::configure();
    tauri::Builder::default()
        .setup(|_app| {
            mcp::milestone(mcp::Milestone::Setup);
            #[cfg(windows)]
            if let Some(window) = _app.get_webview_window("main") {
                mcp::browser::watch(window);
            }
            Ok(())
        })
        .on_page_load(|_window, payload| {
            use tauri::webview::PageLoadEvent;
            mcp::milestone(match payload.event() {
                PageLoadEvent::Started => mcp::Milestone::Navigation,
                PageLoadEvent::Finished => mcp::Milestone::Loaded,
            });
            #[cfg(windows)]
            if matches!(payload.event(), PageLoadEvent::Finished) {
                match _window.label() {
                    mcp::browser::RECOVERY => mcp::milestone(mcp::Milestone::RecoveryLoaded),
                    mcp::browser::LAST => mcp::milestone(mcp::Milestone::FinalLoaded),
                    _ => {}
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            files,
            lab::preview_media,
            run,
            cancel,
            safe::safe_decision,
            mcp::mcp_preflight,
            mcp::mcp_ready,
            mcp::mcp_reference,
            mcp::mcp_access,
            mcp::mcp_permissions,
            mcp::mcp_result_ready,
            mcp::mcp_reply,
            mcp::mcp_accept_delivery,
            mcp::mcp_waiting,
            mcp::mcp_status_stage,
            mcp::mcp_task_reply,
            knowledge::knowledge_update,
            registry::registry_update,
            updates::update
        ])
        .run(tauri::generate_context!())
        .unwrap()
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn write_lease() {
        let tmp = tempfile::tempdir().unwrap();
        let first = acquire_device(tmp.path()).unwrap();
        assert!(acquire_device(tmp.path()).is_err());
        drop(first);
        assert!(acquire_device(tmp.path()).is_ok())
    }
    #[test]
    fn corrupted_cache() {
        let tmp = tempfile::tempdir().unwrap();
        let p = tmp.path();
        cache(p, br#"{"org.demo":{"list":"Pending"}}"#, "test").unwrap();
        assert!(cache(p, b"{}", "test").is_err());
        cache(p, br#"{"org.demo":{"list":"Oem"}}"#, "test").unwrap();
        fs::write(p.join("NG.json"), b"broken").unwrap();
        assert_eq!(catalogs(p)[0]["data"]["org.demo"]["list"], "Pending");
    }
    #[test]
    fn file_dialog_contracts() {
        let tmp = tempfile::tempdir().unwrap();
        let dir = tmp.path();
        fs::create_dir(dir.join("logs")).unwrap();
        let run = |op: &str, value: &str, name: &str| {
            file_action(dir.into(), op.into(), value.into(), |_, save| {
                assert_eq!(save, matches!(op, "export" | "report"));
                if name.is_empty() {
                    Err("cancelled".into())
                } else {
                    Ok(dir.join(name))
                }
            })
        };
        assert!(run("adb", "", "malformed.exe").is_err());
        assert!(run("adb", "", "").is_err());
        assert!(run("export", "bad", "out.json").is_err());
        assert!(!dir.join("out.json").exists());
        assert!(run("auto", "serial", "").is_err());
        for op in ["export", "report"] {
            run(op, "app.demo\n", "list.txt").unwrap();
            assert_eq!(run("txt", "serial", "list.txt").unwrap(), "app.demo\n");
            assert_eq!(run("auto", "serial", "").unwrap(), "app.demo\n");
            assert!(run("auto", "other", "").is_err());
        }
        fs::write(
            dir.join("catalog.json"),
            br#"{"org.demo":{"list":"Pending"}}"#,
        )
        .unwrap();
        assert_eq!(
            run("catalog", "", "catalog.json").unwrap()[0]["data"]["org.demo"]["list"],
            "Pending"
        );
        assert!(run("snapshot", "serial", "catalog.json").is_err());
        assert!(run("saved", "[", "").is_err());
        assert!(run("unknown", "", "").is_err());
        for i in 0..510 {
            log(dir, &json!({"i":i})).unwrap();
        }
        let rows = run("history", "", "").unwrap();
        assert_eq!(rows.as_array().unwrap().len(), 500);
        assert_eq!(rows[0]["i"], 509);
        assert_eq!(rows[499]["i"], 10);
        let d = Scan {
            serial: "sim".into(),
            users: vec![Profile {
                id: Some(10),
                rows: [("org.demo".into(), Status::Enabled)].into(),
                ..Default::default()
            }],
            ..Default::default()
        };
        let snapshot = backup(dir, &d, Value::Null).unwrap();
        let ids = run("snapshots", "sim", "").unwrap();
        let saved = run("saved", &json!(["sim", ids[0]]).to_string(), "").unwrap();
        let mut bytes = vec![239, 187, 191];
        bytes.extend(fs::read(snapshot).unwrap());
        fs::write(dir.join("import.json"), bytes).unwrap();
        assert_eq!(run("snapshot", "sim", "import.json").unwrap(), saved);
        let native = run("restoreSource", r#"["sim",null]"#, "import.json").unwrap();
        let stored = run("restoreSource", &json!(["sim", ids[0]]).to_string(), "").unwrap();
        assert_eq!(native, stored);
        assert_eq!(stored["generations"], json!({}));
        assert_eq!(stored["raw"], saved.to_string());
        assert_eq!(stored["digest"], hash(saved.to_string().as_bytes()));
    }
    #[test]
    fn backups_are_distinct() {
        let tmp = tempfile::tempdir().unwrap();
        let d = Scan {
            serial: "127.0.0.1:5555".into(),
            users: vec![Profile {
                id: Some(10),
                rows: [("org.demo".into(), Status::Enabled)].into(),
                ..Default::default()
            }],
            ..Default::default()
        };
        let a = backup(tmp.path(), &d, Value::Null).unwrap();
        let b = backup(tmp.path(), &d, Value::Null).unwrap();
        assert_ne!(a, b);
        let ids = snapshots(tmp.path(), &d.serial).unwrap();
        assert_eq!(ids.len(), 2);
        assert!(load_snapshot(tmp.path(), &d.serial, &ids[0]).is_ok());
        assert!(load_snapshot(tmp.path(), "other", &ids[0]).is_err());
        assert!(load_snapshot(tmp.path(), &d.serial, "../other.json").is_err());
        for path in [a, b] {
            validate(&serde_json::from_slice(&fs::read(path).unwrap()).unwrap()).unwrap()
        }
    }
}
