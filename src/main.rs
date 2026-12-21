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
mod dex;
mod firmware;
mod guard;
mod lab;
mod links;
mod mcp;
mod oem;
#[cfg(test)]
mod oem_lab;
mod performance;
mod privacy;
mod privacy_profile;
mod profile_links;
mod reactivation;
mod recovery;
mod safe;
mod selection;
mod transfer;
mod updates;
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
    json!({"versions":versions,"ratings":ratings,"firmware":firmware::read(t,d)})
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
#[derive(Deserialize)]
#[serde(tag = "kind")]
enum Job {
    Reactivations {
        acknowledge: Option<String>,
    },
    Performance {
        request: performance::Request,
    },
    PrivacyProfile {
        request: privacy_profile::Request,
        digest: Option<String>,
    },
    InspectArchive,
    OemAudit,
    OemCatalog,
    Transfer {
        request: transfer::Request,
    },
    RecoveryKit {
        user: u32,
        packages: Vec<String>,
        snapshot: String,
    },
    Guarded {
        request: safe::Request,
    },
    SystemHealth {
        user: u32,
    },
    SourceLibrary {
        request: decompile::library::Request,
    },
    Sources {
        browse: decompile::Browse,
    },
    ProfileLinks {
        user: u32,
        packages: Option<Vec<String>>,
    },
    Links {
        user: u32,
    },
    Policy {
        mode: String,
    },
    Probe {
        user: u32,
        package: String,
        op: String,
        approved: Option<String>,
        archive: Option<String>,
    },
    Wireless {
        op: String,
        addr: String,
        pin: String,
    },
    Storage,
    List,
    Scan,
    Inspect {
        user: u32,
        package: String,
    },
    Profile {
        user: u32,
    },
    Backup,
    Forecast {
        user: u32,
        goals: Vec<Goal>,
    },
    Preview {
        goals: Vec<Goal>,
    },
    RestorePlan {
        request: selection::Request,
    },
    Apply {
        goals: Vec<Goal>,
        selection: Option<selection::Confirmation>,
        expert: bool,
    },
    Reboot,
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
fn free_bytes(t: &mut impl Transport, s: &str) -> Option<i64> {
    let df = shell(t, s, "df -k /data").ok()?;
    let line = df.lines().last()?;
    if !line.ends_with("/data") {
        return None;
    }
    line.split_whitespace()
        .nth(3)?
        .parse::<i64>()
        .ok()?
        .checked_mul(1024)
}
fn dispatch_job(app: AppHandle, id: u64, serial: String, job: Job) -> R<Value> {
    let _guard = BUSY.try_lock().map_err(|_| "busy")?;
    STOP.store(false, Ordering::Relaxed);
    let dir = root(&app)?;
    let s = &serial;
    if let Job::Reactivations { acknowledge } = job {
        return reactivation::history(&dir, s, acknowledge.as_deref());
    }
    if let Job::InspectArchive = job {
        return containers::choose(&dir);
    }
    if let Job::Transfer { request } = job {
        let _lease = acquire_device(&dir)?;
        return transfer::run(&dir, s, request);
    }
    if let Job::RecoveryKit {
        user,
        packages,
        snapshot,
    } = job
    {
        return recovery::create(&dir, s, user, &snapshot, &packages);
    }
    if matches!(job, Job::OemCatalog) {
        return Ok(oem::catalog());
    }
    if let Job::SourceLibrary { request } = job {
        return decompile::library::run(&dir, s, request);
    }
    if let Job::Sources { browse } = job {
        return decompile::browse(&dir, s, browse);
    }
    // A concurrent write may change the inventory mid-scan. In that case
    // retain the previous watch baseline and still serve the inventory.
    let watch_lease = if matches!(job, Job::Scan) {
        acquire_device(&dir).ok()
    } else {
        None
    };
    // Independent MCP and desktop instances must not interleave writes.
    let _lease = if matches!(
        job,
        Job::PrivacyProfile { .. }
            | Job::Apply { .. }
            | Job::Reboot
            | Job::Policy { .. }
            | Job::Guarded { .. }
    ) || matches!(&job,Job::Probe{op,..} if op=="install_apk" || op=="backup_apk")
    {
        Some(acquire_device(&dir)?)
    } else {
        None
    };
    let event = |v: Value| {
        let v = json!({"id":id,"serial":s,"time":now(),"entry":v});
        let _ = app.emit("progress", &v);
        let _ = log(&dir, &v);
    };
    let mut t = Adb {
        path: path(),
        cancelled: stopped,
        report: |stage: &str, ms: u128, code: i32, lines: usize, status: &str, warning: &str| {
            event(
                json!({"stage":stage,"ms":ms,"code":code,"lines":lines,"status":status,"warning":warning.chars().take(1000).collect::<String>()}),
            )
        },
    };
    if t.path.is_empty() {
        return Err("ADB ?".into());
    }
    if let Job::Performance { request } = job {
        return performance::run(&mut t, &dir, s, request, |index, total| {
            event(
                json!({"stage":format!("Performance {index}/{total}"),"status":"sample","ms":0,"lines":0}),
            )
        });
    }
    if let Job::Wireless { op, addr, pin } = job {
        return lab::wireless(&mut t, &op, &addr, &pin);
    }
    if matches!(job, Job::List) {
        let version = t.run(&["version"])?;
        return Ok(json!({"path":t.path,"version":version,"devices":devices(&mut t)?}));
    }
    if let Job::Profile { user } = job {
        let mut u = Profile {
            id: Some(user),
            ..Default::default()
        };
        inventory(&mut t, s, &mut u);
        return Ok(json!(u));
    }
    if let Job::SystemHealth { user } = job {
        let report = match scan(&mut t, s) {
            Ok(d) => health::inspect(&mut t, &d, user),
            Err(e) if e == "offline" => health::Report::disconnected(user),
            Err(e) => return Err(e),
        };
        if stopped() {
            return Err("cancelled".into());
        }
        return Ok(json!(report));
    }
    let d = scan(&mut t, s)?;
    if stopped() {
        return Err("cancelled".into());
    }
    let policy = guard::mode(&dir, s);
    let mut roles = std::collections::BTreeMap::new();
    if matches!(job, Job::Scan | Job::Preview { .. } | Job::Apply { .. }) {
        for uid in d
            .users
            .iter()
            .filter(|u| u.issues.is_empty())
            .filter_map(|u| u.id)
        {
            roles.insert(uid, guard::roles(&mut t, s, uid));
        }
    }
    match job {
        Job::Performance { .. }
        | Job::SourceLibrary { .. }
        | Job::Sources { .. }
        | Job::Wireless { .. }
        | Job::SystemHealth { .. } => unreachable!(),
        Job::PrivacyProfile { request, digest } => {
            privacy_profile::run(&mut t, &dir, &d, request, digest)
        }
        Job::Guarded { request } => {
            let user = request.user;
            let ids = request.packages.clone();
            safe::run(&mut t, &d, &dir, request, |point| {
                safe::ask(&app, id, s, user, &ids, point)
            })
        }
        Job::Reactivations { .. }
        | Job::InspectArchive
        | Job::Transfer { .. }
        | Job::RecoveryKit { .. }
        | Job::OemCatalog => {
            unreachable!()
        }
        Job::OemAudit => Ok(oem::audit(&mut t, &d)),
        Job::ProfileLinks { user, packages } => {
            profile_links::read(&mut t, &d, &dir, user, packages, |i, n, p| {
                event(
                    json!({"stage":format!("APK {i}/{n} · {p}"),"ms":0,"lines":0,"status":"scan"}),
                )
            })
        }
        Job::Links { user } => links::read(&mut t, &d, user),
        Job::Policy { mode } => guard::change(&dir, s, &mode),
        Job::Storage => Ok(
            json!({"data":shell(&mut t,s,"df -k /data")?,"battery":shell(&mut t,s,"dumpsys battery").ok(),"boot":shell(&mut t,s,"getprop sys.boot_completed").ok()}),
        ),
        Job::Probe {
            user,
            package,
            op,
            approved,
            archive,
        } if op == "verify_apk" || op == "install_apk" => archive::verify(
            &mut t,
            &dir,
            &d,
            user,
            &package,
            archive.as_deref(),
            if op == "install_apk" {
                Some(approved.as_deref().ok_or("Archive confirmation missing")?)
            } else {
                None
            },
        ),
        Job::Probe {
            user, package, op, ..
        } if op == "archive_versions" => vault::list(&dir, &d, user, &package),
        Job::Probe {
            user, package, op, ..
        } => lab::inspect(&mut t, &d, user, &package, &dir, &op),
        Job::Profile { .. } | Job::List => unreachable!(),
        Job::Scan => {
            let mut v = json!(d);
            v["policy"] = json!(policy);
            v["reactivation"] = if watch_lease.is_some() {
                reactivation::observe(&mut t, &dir, &d).unwrap_or_else(|e| json!({"issue":e}))
            } else {
                json!({"issue":"busy"})
            };
            v["meta"] = inventory_meta(&mut t, &d, &dir);
            v["oem"] = oem::detect(&mut t, &d);
            v["oem"]["firmware"] = v["meta"]["firmware"].clone();
            v["roles"] = json!(roles);
            v["critical"] = json!(
                d.users
                    .iter()
                    .flat_map(|u| u.rows.keys())
                    .filter(|p| guard::critical(p))
                    .collect::<std::collections::BTreeSet<_>>()
            );
            Ok(v)
        }
        Job::Reboot if policy == "read" => Err("Read only".into()),
        Job::Inspect { user, package } => {
            let profile = d
                .users
                .iter()
                .find(|u| u.id == Some(user) && u.rows.contains_key(&package))
                .ok_or("Unknown target")?;
            if profile.issues.iter().any(|e| e.ends_with("denied")) {
                return Err("denied".into());
            }
            Ok(json!(package_flags(&mut t, s, user, &package)?))
        }
        Job::Backup => Ok(json!(backup(&dir, &d, inventory_meta(&mut t, &d, &dir))?)),
        Job::Reboot => Ok(json!(reboot(&mut t, s, stopped)?)),
        Job::Forecast { user, goals } => {
            let profile = d
                .users
                .iter()
                .find(|u| u.id == Some(user) && u.issues.is_empty())
                .ok_or("Incomplete profile")?;
            let mut seen = std::collections::BTreeSet::new();
            if goals.is_empty()
                || goals.iter().any(|g| {
                    g.user != user
                        || !valid(&g.package)
                        || !seen.insert(&g.package)
                        || profile.rows.get(&g.package) != Some(&g.from)
                        || g.from == Status::Unknown
                        || g.to == Status::Unknown
                        || g.stop
                        || g.clear
                })
            {
                return Err("Invalid or stale forecast targets".into());
            }
            let mut live = links::read(&mut t, &d, user)?;
            let (roles, missing) = guard::role_report(&mut t, s, user);
            let cats = catalogs(&dir);
            let caps = Caps::read(&mut t, s);
            let mut targets = vec![];
            let mut bytes = 0;
            for g in &goals {
                if stopped() {
                    return Err("cancelled".into());
                }
                let check =
                    guard::check(&policy, g, &cats, &roles).and_then(|_| plan(&d, g, &caps));
                let mut target = json!({"package":g.package,"from":g.from,"to":g.to,"critical":guard::critical(&g.package),"conflict":guard::conflict(&cats,&g.package),"check":check});
                match lab::inspect(&mut t, &d, user, &g.package, &dir, "apk_components") {
                    Ok(mut report) => {
                        bytes += serde_json::to_vec(&report).map_err(err)?.len();
                        if bytes > 32 * 1024 * 1024 {
                            return Err(
                                "Manifest batch exceeds 32 MiB. Select fewer packages.".into()
                            );
                        }
                        target["parts"] = report["parts"].take()
                    }
                    Err(e) => target["issue"] = json!(e),
                }
                targets.push(target);
            }
            if stopped() {
                return Err("cancelled".into());
            }
            let mut latest = Profile {
                id: Some(user),
                ..Default::default()
            };
            inventory(&mut t, s, &mut latest);
            if !latest.issues.is_empty() || latest.rows != profile.rows {
                return Err("Profile changed or stale during forecast".into());
            }
            match shell(&mut t, s, "dumpsys package providers")
                .and_then(|raw| links::authorities(&raw, &profile.rows))
            {
                Ok(providers) => live["providers"] = json!(providers),
                Err(issue) => live["providerIssue"] = json!(issue),
            }
            if stopped() {
                return Err("cancelled".into());
            }
            live["states"] = json!(profile.rows);
            live["roles"] = json!(roles);
            live["missingRoles"] = json!(missing);
            live["targets"] = json!(targets);
            live["policy"] = json!(policy);
            live["profile"] = json!(user);
            Ok(live)
        }
        Job::Preview { goals } => {
            let cats = catalogs(&dir);
            let caps = Caps::read(&mut t, s);
            Ok(json!(
                goals
                    .iter()
                    .map(|g| roles
                        .get(&g.user)
                        .ok_or_else(|| String::from("Profile unavailable"))
                        .and_then(|r| guard::check(&policy, g, &cats, r))
                        .and_then(|_| plan(&d, g, &caps)))
                    .collect::<Vec<_>>()
            ))
        }
        Job::RestorePlan { request } => selection::resolve(&dir, &d, &request),
        Job::Apply {
            goals,
            expert,
            selection,
        } => {
            let caps = Caps::read(&mut t, s);
            let cats = catalogs(&dir);
            if policy == "read" {
                return Err("Read only".into());
            }
            let effective = if policy == "expert" && !expert {
                "advanced"
            } else {
                &policy
            };
            if let Some(confirmation) = &selection {
                selection::recheck(&dir, &d, confirmation, &goals)?;
                for g in &goals {
                    guard::check(
                        effective,
                        g,
                        &cats,
                        roles.get(&g.user).ok_or("Profile unavailable")?,
                    )?;
                    plan(&d, g, &caps)?;
                }
            }
            let point = backup(&dir, &d, inventory_meta(&mut t, &d, &dir))?;
            let batch = now();
            log(
                &dir,
                &json!({"time":batch,"serial":s,"entry":{"batch":batch,"point":Path::new(&point).file_name().and_then(|x|x.to_str())}}),
            )?;
            let before = free_bytes(&mut t, s);
            let mut result = vec![];
            for g in goals {
                if stopped() {
                    break;
                }
                let restricted = roles
                    .get(&g.user)
                    .ok_or_else(|| String::from("Profile unavailable"))
                    .and_then(|r| guard::check(effective, &g, &cats, r));
                log(
                    &dir,
                    &json!({"time":now(),"id":id,"serial":s,"entry":{"start":g}}),
                )?;
                let res = if let Err(reason) = restricted {
                    Err(reason)
                } else {
                    match devices(&mut t) {
                        Ok(list) if list.contains(&(s.clone(), "device".into())) => {
                            if selection.is_some() {
                                let mut live = Profile {
                                    id: Some(g.user),
                                    ..Default::default()
                                };
                                inventory(&mut t, s, &mut live);
                                if !live.issues.is_empty()
                                    || live.rows.get(&g.package) != Some(&g.from)
                                {
                                    Err("Selected package changed before restore".into())
                                } else {
                                    let roles = guard::roles(&mut t, s, g.user);
                                    guard::check(effective, &g, &cats, &roles)
                                        .and_then(|_| execute(&mut t, &d, &g, &caps))
                                }
                            } else {
                                execute(&mut t, &d, &g, &caps)
                            }
                        }
                        Ok(_) => Err("offline".into()),
                        Err(e) => Err(e),
                    }
                };
                let row = json!({"goal":g,"result":res,"batch":batch});
                event(row.clone());
                result.push(row);
                if let Err(ref e) = res
                    && (selection.is_some()
                        || !matches!(e.as_str(), "denied" | "unsupported" | "failure" | "Unsafe"))
                {
                    break;
                }
            }
            if let (Some(a), Some(b), Some(row)) =
                (before, free_bytes(&mut t, s), result.last_mut())
            {
                row["observedDataFreeDeltaBytes"] = json!(b - a);
            }
            Ok(json!(result))
        }
    }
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
        let dialog = rfd::FileDialog::new();
        let pick = |d: rfd::FileDialog| d.pick_file().ok_or("cancelled".to_string());
        match op.as_str() {
            "init" => {
                let v = fs::read_to_string(dir.join("adb.txt")).unwrap_or_default();
                *ADB.lock().unwrap() = v;
                let knowledge: Value =
                    serde_json::from_str(include_str!("../knowledge/catalog.json")).map_err(err)?;
                return Ok(json!({"path":path(),"cats":catalogs(&dir),"knowledge":knowledge}));
            }
            "adb" | "reset" => {
                let _guard = BUSY.try_lock().map_err(|_| "busy")?;
                let v = if op == "reset" {
                    String::new()
                } else {
                    let p = pick(dialog)?;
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
            "batches" => return Ok(json!(selection::history(&dir, &value))),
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
            "snapshot" => {
                let p = pick(
                    dialog
                        .set_directory(dir.join("backups").join(hash(value.as_bytes())))
                        .add_filter("JSON", &["json"]),
                )?;
                let bytes = fs::read(p).map_err(err)?;
                let v =
                    serde_json::from_slice(bytes.strip_prefix(&[239, 187, 191]).unwrap_or(&bytes))
                        .map_err(err)?;
                validate(&v)?;
                return Ok(v);
            }
            "catalog" => {
                let p = pick(dialog.add_filter("JSON", &["json"]))?;
                return cache(&dir, &fs::read(&p).map_err(err)?, &p.display().to_string());
            }
            "txt" => {
                let p = pick(dialog.add_filter("TXT", &["txt"]))?;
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
            "export" | "report" => {
                let p = dialog
                    .set_file_name(if op == "export" {
                        "uad_exported_selection.txt"
                    } else {
                        "diagnostics.txt"
                    })
                    .add_filter("TXT", &["txt"])
                    .save_file()
                    .ok_or("cancelled")?;
                if p.extension().and_then(|x| x.to_str()) != Some("txt") {
                    return Err(".txt".into());
                }
                save(&p, value.as_bytes())?
            }
            "store" => open::that("https://chekak.store/").map_err(err)?,
            "github" => {
                open::that("https://github.com/KosenkovPro/CheKakDroidTrim").map_err(err)?
            }
            "telegram" => open::that("https://t.me/chekakstore").map_err(err)?,
            "mail" => open::that("mailto:support@chekak.store").map_err(err)?,
            _ => return Err("operation".into()),
        }
        Ok(Value::Null)
    })
    .await
    .map_err(err)?
}
fn main() {
    mcp::configure();
    mcp::reference_cli();
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![
            files,
            run,
            cancel,
            safe::safe_decision,
            mcp::mcp_ready,
            mcp::mcp_reference,
            mcp::mcp_access,
            mcp::mcp_permissions,
            mcp::mcp_reply,
            mcp::mcp_task_reply,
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
