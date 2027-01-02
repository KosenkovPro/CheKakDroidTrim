//! Locked, recoverable operations for enabled system packages in one profile.
use super::*;
use crate::dispatch::PlanContext;
use Status::{Disabled, Enabled, Uninstalled};
use std::collections::BTreeSet;
use std::sync::mpsc::{self, Sender};
use std::time::{Duration, Instant};

static PENDING: Mutex<Option<(u64, Sender<bool>)>> = Mutex::new(None);

#[tauri::command]
pub fn safe_decision(id: u64, accept: bool) {
    if let Ok(mut pending) = PENDING.lock()
        && pending.as_ref().is_some_and(|(key, _)| *key == id)
        && let Some((_, tx)) = pending.take()
    {
        let _ = tx.send(accept);
    }
}
pub fn ask(
    app: &AppHandle,
    id: u64,
    serial: &str,
    user: u32,
    packages: &[String],
    point: &str,
) -> R<()> {
    wait_for_decision(id, Duration::from_secs(180), || {
        app.emit_to(
            mcp::target(),
            "safe-confirm",
            json!({"id":id,"serial":serial,"user":user,"packages":packages,"point":point}),
        )
        .is_ok()
    })
}
fn wait_for_decision(id: u64, timeout: Duration, send: impl FnOnce() -> bool) -> R<()> {
    let (tx, rx) = mpsc::channel();
    {
        let mut pending = PENDING.lock().map_err(err)?;
        if pending.is_some() {
            return Err("Confirmation already pending".into());
        }
        *pending = Some((id, tx));
    }
    let start = Instant::now();
    let sent = send();
    let mut approved = false;
    while sent && !stopped() && start.elapsed() < timeout {
        match rx.recv_timeout(Duration::from_millis(200)) {
            Ok(v) => {
                approved = v;
                break;
            }
            Err(mpsc::RecvTimeoutError::Disconnected) => break,
            Err(mpsc::RecvTimeoutError::Timeout) => {}
        }
    }
    {
        let mut pending = PENDING.lock().map_err(err)?;
        if pending.as_ref().is_some_and(|(key, _)| *key == id) {
            *pending = None;
        }
    }
    if approved && !stopped() {
        Ok(())
    } else {
        Err("Removal cancelled or timed out".into())
    }
}

#[derive(Deserialize)]
pub struct Request {
    #[serde(default)]
    pub once: bool,
    #[serde(default, rename = "trialDays")]
    pub trial_days: Option<u32>,
    #[serde(default)]
    pub resume: Option<String>,
    pub user: u32,
    pub packages: Vec<String>,
    pub to: Status,
    pub snapshot: Option<String>,
}
fn profile(d: &Scan, user: u32) -> R<&Profile> {
    d.users
        .iter()
        .find(|u| u.id == Some(user) && u.issues.is_empty())
        .ok_or_else(|| "Profile unavailable".into())
}
fn build(d: &Scan) -> R<&str> {
    d.props
        .get("ro.build.fingerprint")
        .and_then(|v| firmware::readable(v))
        .ok_or_else(|| "Build unavailable".into())
}
fn check_scope(d: &Scan, req: &Request) -> R<()> {
    let mut seen = BTreeSet::new();
    if req.packages.is_empty() || req.packages.iter().any(|id| !valid(id) || !seen.insert(id)) {
        return Err("Select distinct packages".into());
    }
    let rows = &profile(d, req.user)?.rows;
    build(d)?;
    if let Some(days) = req.trial_days
        && (req.to != Disabled || !(1..=30).contains(&days))
    {
        return Err("Trial requires disabling for 1 to 30 days".into());
    }
    if req.resume.is_some() {
        if req.to != Uninstalled
            || req.snapshot.is_some()
            || req
                .packages
                .iter()
                .any(|id| rows.get(id) != Some(&Disabled))
        {
            return Err("Only disabled trial packages can continue".into());
        }
    } else if req.snapshot.is_some() {
        if req.once {
            return Err("One-time approval cannot restore snapshots".into());
        }
        if req.to != Enabled {
            return Err("Restore can only enable".into());
        }
    } else if !matches!(req.to, Disabled | Uninstalled)
        || req.packages.iter().any(|p| rows.get(p) != Some(&Enabled))
    {
        return Err("Safe changes require enabled packages".into());
    }
    Ok(())
}
fn goal(user: u32, id: &str, from: Status, to: Status) -> Goal {
    Goal {
        user,
        package: id.into(),
        from,
        to,
        stop: false,
        clear: false,
    }
}
fn original(d: &Scan, req: &Request, point: &Value) -> R<()> {
    if point["device_id"] != d.serial
        || point["props"]["ro.build.fingerprint"] != build(d)?
        || point["sdk"] != d.sdk.ok_or("SDK unavailable")?
        || point["meta"]["safe"]["user"] != req.user
    {
        return Err("Device, build or profile mismatch".into());
    }
    let saved = point["users"]
        .as_array()
        .and_then(|u| u.iter().find(|x| x["id"] == req.user))
        .ok_or("Missing saved profile")?;
    let targets = point["meta"]["safe"]["packages"]
        .as_array()
        .ok_or("Not a safe snapshot")?;
    let rows = saved["packages"].as_array().ok_or("Missing saved states")?;
    if saved["issues"] != json!([])
        || req.packages.iter().any(|p| {
            !targets.iter().any(|x| x == p)
                || !rows
                    .iter()
                    .any(|x| x["name"] == *p && x["state"] == "Enabled")
        })
    {
        return Err("Package not enabled in safe snapshot or outside plan".into());
    }
    Ok(())
}
fn refresh(t: &mut impl Transport, d: &Scan, user: u32, context: &PlanContext) -> R<Scan> {
    // Recovery may span install-existing and enable. Never carry the second
    // write over to another profile or firmware after the first command.
    context.generation(user)?;
    context.check_profiles(&identity::generations(t, &d.serial)?)?;
    let fresh = scan(t, &d.serial)?;
    context.check_scan(&fresh)?;
    context.check_profiles(&identity::generations(t, &d.serial)?)?;
    profile(&fresh, user)?;
    Ok(fresh)
}
// A change anywhere in the batch invalidates the plan, even if the current
// target still matches. In particular, re-check the trial after confirmation.
fn check_batch(initial: &Scan, live: &Scan, req: &Request, to: Status, done: usize) -> R<()> {
    if live.current != initial.current {
        return Err("Foreground profile changed".into());
    }
    let rows = &profile(live, req.user)?.rows;
    let from = if to == Disabled { Enabled } else { Disabled };
    for (index, id) in req.packages.iter().enumerate() {
        let expected = if index < done { to } else { from };
        if rows.get(id) != Some(&expected) {
            return Err(format!("Batch state changed: {id}"));
        }
    }
    Ok(())
}
fn enabled_setting(t: &mut impl Transport, d: &Scan, user: u32, id: &str) -> Option<u8> {
    let flags = trim_core::package_flags(t, &d.serial, user, id).ok()?;
    if flags.get("installed")? != "true" {
        return None;
    }
    flags.get("enabled")?.parse().ok()
}
fn restore_one(
    t: &mut impl Transport,
    d: &Scan,
    user: u32,
    context: &PlanContext,
    id: &str,
    caps: &Caps,
    default_state: bool,
) -> R<()> {
    let mut state = refresh(t, d, user, context)?;
    for _ in 0..2 {
        let from = *profile(&state, user)?
            .rows
            .get(id)
            .ok_or("System APK unavailable")?;
        if from == Enabled {
            return Ok(());
        }
        let g = goal(user, id, from, Enabled);
        let result = if default_state && from == Disabled && caps.supports_default_state() {
            plan(&state, &g, caps)?;
            if enabled_setting(t, d, user, id) != Some(3) {
                return Err("Disabled setting changed".into());
            }
            context.check_profiles(&identity::generations(t, &d.serial)?)?;
            shell(
                t,
                &d.serial,
                &format!("pm default-state --user {user} {id}"),
            )
            .map(|_| ())
        } else {
            execute(t, &state, &g, caps).map(|_| ())
        };
        state = refresh(t, d, user, context)?;
        let observed = profile(&state, user)?.rows.get(id).copied();
        if observed == Some(Enabled) {
            return Ok(());
        }
        // install-existing can preserve the disabled state from the trial.
        if from != Uninstalled || observed != Some(Disabled) {
            return Err(result
                .err()
                .unwrap_or_else(|| "Restore not verified".into()));
        }
    }
    Err("Restore not verified".into())
}
fn restore(
    t: &mut impl Transport,
    d: &Scan,
    user: u32,
    context: &PlanContext,
    packages: &[String],
    settings: &Value,
) -> Value {
    let caps = Caps::read(t, &d.serial);
    let mut rows = vec![];
    for id in packages.iter().rev() {
        let saved = settings[id].as_u64().filter(|v| *v <= 1);
        let result = restore_one(t, d, user, context, id, &caps, saved == Some(0));
        rows.push(json!({"package":id,"verified":result.is_ok(),"error":result.err(),"savedEnabled":saved}));
    }
    let health = refresh(t, d, user, context).map(|fresh| health::inspect(t, &fresh, user));
    // A package can change again while we restore the rest of the batch.
    // Re-read the complete profile after diagnostics, even if a command failed.
    let final_scan = refresh(t, d, user, context);
    let observed = final_scan
        .as_ref()
        .map_err(Clone::clone)
        .and_then(|state| profile(state, user));
    for row in &mut rows {
        let id = row["package"].as_str().unwrap();
        let current = observed
            .as_ref()
            .ok()
            .and_then(|_| enabled_setting(t, d, user, id));
        row["finalEnabled"] = json!(current);
        row["enabledSettingVerified"] = json!(
            row["savedEnabled"]
                .as_u64()
                .map(|saved| current.map(u64::from) == Some(saved))
        );
    }
    recovery_report(rows, observed, health)
}
fn recovery_report(
    mut rows: Vec<Value>,
    observed: R<&Profile>,
    health: R<health::Report>,
) -> Value {
    for row in &mut rows {
        let id = row["package"].as_str().unwrap_or_default();
        let state = observed.as_ref().ok().and_then(|u| u.rows.get(id)).copied();
        row["finalState"] = json!(state);
        row["stepVerified"] = row["verified"].clone();
        if state != Some(Enabled) {
            row["verified"] = json!(false);
            if row["error"].is_null() {
                row["error"] = json!(
                    observed
                        .as_ref()
                        .err()
                        .cloned()
                        .unwrap_or_else(|| "Package not enabled in final scan".into())
                );
            }
        }
    }
    let verified = !rows.is_empty() && rows.iter().all(|x| x["verified"] == true);
    let complete = verified
        && rows
            .iter()
            .all(|row| row["enabledSettingVerified"] != false)
        && health
            .as_ref()
            .is_ok_and(|h| h.verdict == health::State::Ok);
    json!({"verified":verified,"complete":complete,"items":rows,"health":health,"finalScanError":observed.err()})
}
fn healthy(t: &mut impl Transport, d: &Scan, user: u32) -> R<health::Report> {
    let h = health::inspect(t, d, user);
    if stopped() {
        return Err("cancelled".into());
    }
    if h.verdict != health::State::Ok {
        let keys: Vec<_> = h
            .checks
            .iter()
            .filter(|x| matches!(x.state, health::State::Failed | health::State::Unknown))
            .map(|x| x.key)
            .collect();
        return Err(format!("System health: {}", keys.join(", ")));
    }
    Ok(h)
}
fn permitted(
    t: &mut impl Transport,
    d: &Scan,
    user: u32,
    packages: &[String],
    to: Status,
    dir: &Path,
    caps: &Caps,
    once: Option<&str>,
) -> R<()> {
    let (roles, missing) = guard::role_report(t, &d.serial, user);
    if !missing.is_empty() {
        return Err(format!("Unavailable roles: {}", missing.join(", ")));
    }
    let cats = catalogs(dir);
    let mode = once
        .map(str::to_owned)
        .unwrap_or_else(|| guard::mode(dir, &d.serial));
    for id in packages {
        let from = *profile(d, user)?.rows.get(id).ok_or("Missing package")?;
        let g = goal(user, id, from, to);
        guard::check(&mode, &g, &cats, &roles)?;
        plan(d, &g, caps)?;
    }
    Ok(())
}

fn check_apks(current: &Value, archive: &Value) -> R<()> {
    let files = current["parts"]
        .as_array()
        .ok_or("Missing APKs")?
        .iter()
        .map(|x| &x["file"])
        .collect::<Vec<_>>();
    if files.is_empty() || archive["digest"] != hash(json!(files).to_string().as_bytes()) {
        return Err("Installed APK set changed since backup".into());
    }
    Ok(())
}

pub fn run(
    t: &mut impl Transport,
    rollback: &mut impl Transport,
    d: &Scan,
    dir: &Path,
    req: Request,
    context: &PlanContext,
    confirm: impl Fn(&str) -> R<()>,
) -> R<Value> {
    check_scope(d, &req)?;
    let user = req.user;
    let ids = &req.packages;
    if !req.once && guard::mode(dir, &d.serial) == "read" {
        return Err("Read only".into());
    }
    let expected = context.generation(user)?;
    context.check_scan(d)?;
    context.check_profiles(&identity::generations(t, &d.serial)?)?;
    if let Some(point) = &req.snapshot {
        let saved = load_snapshot(dir, &d.serial, point)?;
        original(d, &req, &saved)?;
        if recovery::saved_generation(&saved, user)? != expected {
            return Err("Android profile was replaced".into());
        }
        let recovery = restore(
            t,
            d,
            user,
            context,
            ids,
            &saved["meta"]["safe"]["enabledSettings"],
        );
        let _ = log(
            dir,
            &json!({"time":now(),"serial":d.serial,"entry":{"emergency":point,"user":user,"recovery":recovery}}),
        );
        return Ok(
            json!({"mode":"emergency_restore","snapshot":point,"recovery":recovery,"profile":user}),
        );
    }
    let caps = Caps::read(t, &d.serial);
    // This grant exists only inside this locked call. No policy file is
    // modified, even if the operation is cancelled or the process crashes.
    let once = req.once.then_some(if req.to == Disabled {
        "safe"
    } else {
        "advanced"
    });
    permitted(t, d, user, ids, req.to, dir, &caps, once)?;
    if req.once {
        confirm(if req.to == Disabled {
            "once-disable"
        } else {
            "once-remove"
        })?;
        if stopped() {
            return Err("cancelled".into());
        }
        let current = refresh(t, d, user, context)?;
        check_batch(
            d,
            &current,
            &req,
            if req.resume.is_some() {
                Uninstalled
            } else {
                Disabled
            },
            0,
        )?;
    }
    let before = healthy(t, d, user)?;
    let mut meta = inventory_meta(t, d, dir);
    if meta["profileGenerations"][user.to_string()] != expected {
        return Err("Profile identity changed during backup".into());
    }
    let boot = meta["bootDigest"].clone();
    let (point_id, settings) = if let Some(source) = &req.resume {
        let saved = load_snapshot(dir, &d.serial, source)?;
        original(d, &req, &saved)?;
        if recovery::saved_generation(&saved, user)? != expected
            || saved["meta"]["safe"]["to"] != "Disabled"
            || saved["meta"]["safe"]["trialDays"].as_u64().is_none()
        {
            return Err("Not a trial for this profile".into());
        }
        let history = trial_history(dir, &d.serial, user);
        let trial = history
            .iter()
            .find(|row| {
                row["snapshot"] == *source && row["applied"] == true && row["to"] == "Disabled"
            })
            .ok_or("Trial report missing")?;
        for id in ids {
            let latest = history.iter().find(|row| {
                row["applied"] == true
                    && row["generation"] == expected
                    && row["archives"]
                        .as_array()
                        .is_some_and(|a| a.iter().any(|entry| entry["package"] == *id))
            });
            if latest != Some(trial) {
                return Err("Trial superseded by another operation".into());
            }
            let archive = trial["archives"]
                .as_array()
                .and_then(|list| list.iter().find(|a| a["package"] == *id))
                .ok_or("Missing trial archive")?;
            let checked = archive::verify(
                t,
                dir,
                d,
                user,
                id,
                Some(archive["archiveId"].as_str().ok_or("Archive ID")?),
                None,
            )?;
            if checked["archiveDigest"] != archive["digest"] {
                return Err("Trial archive changed".into());
            }
            check_apks(&lab::inspect(t, d, user, id, dir, "apk_manifest")?, archive)?;
        }
        (
            source.clone(),
            saved["meta"]["safe"]["enabledSettings"].clone(),
        )
    } else {
        let mut settings = json!({});
        for id in ids {
            if let Some(mode) = enabled_setting(t, d, user, id) {
                if mode > 1 {
                    return Err(format!("Unexpected enabled setting: {id}"));
                }
                settings[id] = json!(mode);
            }
        }
        meta["safe"] = json!({"user":user,"packages":ids,"to":req.to,"enabledSettings":settings,"trialDays":req.trial_days});
        let path = backup(dir, d, meta)?;
        let point = Path::new(&path)
            .file_name()
            .and_then(|x| x.to_str())
            .ok_or("Snapshot id")?;
        original(d, &req, &load_snapshot(dir, &d.serial, point)?)?;
        (point.to_owned(), settings)
    };
    let point = point_id.as_str();
    let mut archives = vec![];
    for id in ids {
        // Prove both trial and recovery commands exist before the first write.
        if req.resume.is_none() {
            plan(d, &goal(user, id, Enabled, Disabled), &caps)?;
        }
        let mut simulated = d.clone();
        for from in [Disabled, req.to] {
            let u = simulated
                .users
                .iter_mut()
                .find(|x| x.id == Some(user))
                .ok_or("Missing profile")?;
            *u.rows.get_mut(id).ok_or("Missing package")? = from;
            plan(&simulated, &goal(user, id, from, Enabled), &caps)?;
        }
        let saved = lab::backup(t, d, user, id, dir, expected)?;
        let checked = archive::verify(t, dir, d, user, id, saved["archiveId"].as_str(), None)?;
        if checked["folder"] != saved["folder"]
            || checked["archiveDigest"] != hash(saved["files"].to_string().as_bytes())
            || [
                "packageMatches",
                "sameBuild",
                "sdkSupported",
                "abiSupported",
            ]
            .iter()
            .any(|k| checked[*k] != true)
        {
            return Err(format!("Archive verification failed: {id}"));
        }
        archives.push(json!({"package":id,"archiveId":checked["archiveId"],"digest":checked["archiveDigest"],"files":checked["verifiedFiles"]}));
    }
    let kit = recovery::create(dir, &d.serial, user, point, ids)?;
    let mut touched = vec![];
    let mut steps = vec![];
    let result = (|| -> R<()> {
        for to in [Disabled, Uninstalled] {
            if req.resume.is_some() && to == Disabled {
                continue;
            }
            if to == Uninstalled {
                if req.to == Disabled {
                    break;
                }
                if stopped() {
                    return Err("cancelled".into());
                }
                confirm(point)?;
            }
            let from = if to == Disabled { Enabled } else { Disabled };
            for (index, (id, archive)) in ids.iter().zip(&archives).enumerate() {
                if stopped() {
                    return Err("cancelled".into());
                }
                let state = refresh(t, d, user, context)?;
                check_batch(d, &state, &req, to, index)?;
                let current = lab::inspect(t, &state, user, id, dir, "apk_manifest")?;
                check_apks(&current, archive)?;
                healthy(t, &state, user)?;
                permitted(
                    t,
                    &state,
                    user,
                    std::slice::from_ref(id),
                    to,
                    dir,
                    &caps,
                    once,
                )?;
                // Manifest and health probes may take seconds. Never use the
                // pre-probe scan to authorize a write or mark a target touched.
                let state = refresh(t, d, user, context)?;
                check_batch(d, &state, &req, to, index)?;
                let g = goal(user, id, from, to);
                plan(&state, &g, &caps)?;
                if to == Disabled
                    && let Some(saved) = settings[id].as_u64()
                    && enabled_setting(t, d, user, id).map(u64::from) != Some(saved)
                {
                    return Err(format!("Enabled setting changed: {id}"));
                }
                if stopped() {
                    return Err("cancelled".into());
                }
                log(
                    dir,
                    &json!({"time":now(),"serial":d.serial,"entry":{"start":g,"safePoint":point}}),
                )?;
                if to == Disabled || req.resume.is_some() {
                    touched.push(id.clone())
                }
                execute(t, &state, &g, &caps)?;
                std::thread::sleep(Duration::from_secs(2));
                let next = refresh(t, d, user, context)?;
                check_batch(d, &next, &req, to, index + 1)?;
                let health = healthy(t, &next, user)?;
                steps.push(json!({"package":id,"to":to,"health":health}));
            }
        }
        Ok(())
    })();
    let mut report = json!({"mode":"safe_apply","kit":kit,"snapshot":point,"profile":user,"before":before,"archives":archives,"steps":steps,"applied":result.is_ok(),"error":result.err()});
    report["to"] = json!(req.to);
    report["generation"] = json!(expected);
    report["build"] = json!(build(d)?);
    report["bootDigest"] = boot;
    if report["applied"] == true
        && let Some(days) = req.trial_days
    {
        report["reviewAfter"] = json!(now() + u128::from(days) * 86400000);
    }
    if report["applied"] == false && !touched.is_empty() {
        report["recovery"] = restore(rollback, d, user, context, &touched, &settings);
    }
    if let Err(e) = log(
        dir,
        &json!({"time":now(),"serial":d.serial,"entry":{"safe":report}}),
    ) {
        report["historyError"] = json!(e);
    }
    Ok(report)
}

pub(super) fn trial_history(dir: &Path, serial: &str, user: u32) -> Vec<Value> {
    fs::read_to_string(dir.join("logs/history.jsonl"))
        .unwrap_or_default()
        .lines()
        .rev()
        .filter(|l| l.contains("\"safe\""))
        .filter_map(|line| {
            let mut v: Value = serde_json::from_str(line).ok()?;
            if v["serial"] != serial || v["entry"]["safe"]["profile"] != user {
                return None;
            }
            let mut row = v["entry"]["safe"].take();
            row["time"] = v["time"].take();
            Some(row)
        })
        .take(500)
        .collect()
}
#[cfg(test)]
mod avd;

#[cfg(test)]
mod tests {
    use super::*;
    fn fixture() -> (Scan, Request, Value) {
        let d = Scan {
            serial: "emulator-5584".into(),
            sdk: Some(36),
            current: Some(10),
            props: [("ro.build.fingerprint".into(), "lab".into())].into(),
            users: vec![Profile {
                id: Some(10),
                rows: [
                    ("one".into(), Enabled),
                    ("two".into(), Enabled),
                    ("off".into(), Disabled),
                ]
                .into(),
                ..Default::default()
            }],
            ..Default::default()
        };
        let mut v = snapshot(&d, 0);
        v["meta"] = json!({"safe":{"user":10,"packages":["one","off"]}});
        let req = Request {
            trial_days: None,
            resume: None,
            once: false,
            user: 10,
            packages: vec!["one".into()],
            to: Enabled,
            snapshot: Some("point".into()),
        };
        (d, req, v)
    }
    #[test]
    fn batch_checks_processed_and_pending_packages_in_both_phases() {
        let (initial, mut req, _) = fixture();
        req.packages.push("two".into());
        req.snapshot = None;
        req.to = Uninstalled;
        let mut live = initial.clone();
        for to in [Disabled, Uninstalled] {
            if req.resume.is_some() && to == Disabled {
                continue;
            }
            for done in 0..=2 {
                if done > 0 {
                    live.users[0]
                        .rows
                        .insert(req.packages[done - 1].clone(), to);
                }
                check_batch(&initial, &live, &req, to, done).unwrap();
                for id in &req.packages {
                    let mut drift = live.clone();
                    let expected = drift.users[0].rows.remove(id).unwrap();
                    assert!(check_batch(&initial, &drift, &req, to, done).is_err());
                    for other in [Enabled, Disabled, Uninstalled, Status::Unknown] {
                        if other != expected {
                            drift.users[0].rows.insert(id.clone(), other);
                            assert!(check_batch(&initial, &drift, &req, to, done).is_err());
                        }
                    }
                }
            }
        }
    }
    #[test]
    fn updated_or_missing_split_stops_operation() {
        let mut current = json!({"parts":[{"file":{"sha256":"one"}},{"file":{"sha256":"two"}}]});
        let archive = json!({"digest":hash(json!([{"sha256":"one"},{"sha256":"two"}]).to_string().as_bytes())});
        check_apks(&current, &archive).unwrap();
        current["parts"][1]["file"]["sha256"] = json!("changed");
        assert!(check_apks(&current, &archive).is_err());
        current["parts"].as_array_mut().unwrap().pop();
        assert!(check_apks(&current, &archive).is_err());
    }
    #[test]
    fn restoration_is_scoped_to_previously_enabled_targets() {
        let (d, mut req, v) = fixture();
        assert!(original(&d, &req, &v).is_ok());
        for id in ["two", "off", "missing"] {
            req.packages = vec![id.into()];
            assert!(original(&d, &req, &v).is_err());
        }
        let (d, req, v) = fixture();
        let mut wrong_sdk = v.clone();
        wrong_sdk["sdk"] = json!(35);
        assert!(original(&d, &req, &wrong_sdk).is_err());
        for path in [
            "/device_id",
            "/sdk",
            "/meta/safe/user",
            "/props/ro.build.fingerprint",
            "/users/0/issues",
            "/meta/safe/packages",
        ] {
            let mut changed = v.clone();
            *changed.pointer_mut(path).unwrap() = Value::Null;
            assert!(original(&d, &req, &changed).is_err(), "{path}");
        }
    }
    #[test]
    fn reject_invalid_or_cross_profile_batches() {
        let (d, mut req, _) = fixture();
        assert!(check_scope(&d, &req).is_ok());
        req.to = Disabled;
        assert!(check_scope(&d, &req).is_err());
        req.snapshot = None;
        assert!(check_scope(&d, &req).is_ok());
        req.user = 0;
        assert!(check_scope(&d, &req).is_err());
        req.user = 10;
        for names in [
            vec![],
            vec!["one", "one"],
            vec!["one", "off"],
            vec!["unknown"],
            vec!["bad package"],
        ] {
            req.packages = names.into_iter().map(String::from).collect();
            assert!(check_scope(&d, &req).is_err());
        }
    }
    #[test]
    fn recovery_rechecks_approval_between_install_and_enable() {
        for drift in ["sdk", "switch", "replacement", "active_replacement"] {
            let (mut d, _, _) = fixture();
            if drift == "active_replacement" {
                d.current = Some(0);
            }
            let context = crate::dispatch::fixture_plan(&d, [(10, 42), (0, 0)].into());
            let mut t = RecoveryDevice {
                state: Uninstalled,
                online: true,
                writes: vec![],
                drift,
            };
            let caps = Caps::read(&mut t, &d.serial);
            let error = restore_one(&mut t, &d, 10, &context, "one", &caps, false).unwrap_err();
            assert_eq!(
                error,
                match drift {
                    "sdk" => "Firmware changed",
                    "switch" => "Active user changed or unavailable",
                    _ => "Android profile was replaced",
                }
            );
            assert_eq!(t.writes, ["pm install-existing --user 10 one"]);
        }
    }
    struct RecoveryDevice {
        drift: &'static str,
        state: Status,
        online: bool,
        writes: Vec<String>,
    }
    impl Transport for RecoveryDevice {
        fn run(&mut self, a: &[&str]) -> R<String> {
            if a == ["devices", "-l"] {
                return Ok(if self.online {
                    "emulator-5584 device"
                } else {
                    "emulator-5584 offline"
                }
                .into());
            }
            assert_eq!(a[..3], ["-s", "emulator-5584", "shell"]);
            let cmd = a[3..].join(" ");
            Ok(match cmd.as_str() {
                "pm help" => "install-existing --user USER PACKAGE\nenable --user USER PACKAGE",
                "cmd package help" | "cmd activity help" => "",
                "dumpsys user | grep 'UserInfo.*serialNo='" => match self.drift {
                    "replacement" if !self.writes.is_empty() => {
                        "UserInfo{0:Owner:13} serialNo=0\nUserInfo{10:Lab:10} serialNo=43"
                    }
                    "active_replacement" if !self.writes.is_empty() => {
                        "UserInfo{0:Owner:13} serialNo=1\nUserInfo{10:Lab:10} serialNo=42"
                    }
                    _ => "UserInfo{0:Owner:13} serialNo=0\nUserInfo{10:Lab:10} serialNo=42",
                },
                "am get-current-user"
                    if self.drift == "active_replacement"
                        || (self.drift == "switch" && !self.writes.is_empty()) =>
                {
                    "0"
                }
                "getprop ro.build.version.sdk"
                    if self.drift == "sdk" && !self.writes.is_empty() =>
                {
                    "35"
                }
                "am get-current-user" => "10",
                "getprop ro.build.version.sdk" => "36",
                "getprop ro.build.fingerprint" => "lab",
                s if s.starts_with("getprop ") => "test",
                "pm list users" => "UserInfo{10:Lab:10}",
                "pm list packages -s -u --user 10" => "package:android\npackage:one",
                "pm list packages -s --user 10" if self.state != Uninstalled => {
                    "package:android\npackage:one"
                }
                "pm list packages -s -e --user 10" if self.state == Enabled => {
                    "package:android\npackage:one"
                }
                "pm list packages -s --user 10" | "pm list packages -s -e --user 10" => {
                    "package:android"
                }
                "pm list packages -s -d --user 10" => {
                    if self.state == Disabled {
                        "package:one"
                    } else {
                        ""
                    }
                }
                "pm install-existing --user 10 one" => {
                    self.writes.push(cmd);
                    self.state = Disabled;
                    "Success"
                }
                "pm enable --user 10 one" => {
                    self.writes.push(cmd);
                    self.state = Enabled;
                    "Success"
                }
                _ => panic!("Unexpected command {cmd}"),
            }
            .into())
        }
    }
    #[test]
    fn offline_recovery_is_not_verified_and_disabled_install_is_reenabled() {
        let (d, _, _) = fixture();
        let mut t = RecoveryDevice {
            drift: "",
            state: Uninstalled,
            online: false,
            writes: vec![],
        };
        let context = crate::dispatch::fixture_plan(&d, [(10, 42)].into());
        let caps = Caps::read(&mut t, &d.serial);
        assert!(restore_one(&mut t, &d, 10, &context, "one", &caps, false).is_err());
        assert!(t.writes.is_empty());
        t.online = true;
        assert!(
            restore_one(
                &mut t,
                &d,
                10,
                &crate::dispatch::fixture_plan(&d, [(10, 41)].into()),
                "one",
                &caps,
                false
            )
            .is_err()
        );
        assert!(t.writes.is_empty());
        restore_one(&mut t, &d, 10, &context, "one", &caps, false).unwrap();
        assert_eq!(t.state, Enabled);
        assert_eq!(
            t.writes,
            [
                "pm install-existing --user 10 one",
                "pm enable --user 10 one"
            ]
        );
        restore_one(&mut t, &d, 10, &context, "one", &caps, false).unwrap();
        assert_eq!(t.writes.len(), 2);
    }
    #[test]
    fn final_batch_verification_requires_every_package_and_separates_health() {
        let (mut d, _, _) = fixture();
        let rows = || {
            vec![
                json!({"package":"one","verified":true,"error":null}),
                json!({"package":"two","verified":true,"error":null}),
            ]
        };
        let ok = || {
            Ok(health::Report {
                mode: "system_health",
                profile: 10,
                current: Some(10),
                verdict: health::State::Ok,
                checks: vec![],
                inventory: vec![],
            })
        };
        let result = recovery_report(rows(), profile(&d, 10), ok());
        assert_eq!(result["complete"], true);
        let mut mismatch = rows();
        mismatch[0]["enabledSettingVerified"] = json!(false);
        let partial = recovery_report(mismatch, profile(&d, 10), ok());
        assert_eq!(partial["verified"], true);
        assert_eq!(partial["complete"], false);
        let unhealthy = recovery_report(
            rows(),
            profile(&d, 10),
            Ok(health::Report::disconnected(10)),
        );
        assert_eq!(unhealthy["verified"], true);
        assert_eq!(unhealthy["complete"], false);
        for state in [Disabled, Uninstalled, Status::Unknown] {
            d.users[0].rows.insert("one".into(), state);
            let result = recovery_report(rows(), profile(&d, 10), ok());
            assert_eq!(result["verified"], false);
            assert_eq!(result["items"][0]["stepVerified"], true);
            assert_eq!(result["items"][0]["finalState"], json!(state));
            assert_eq!(result["items"][1]["verified"], true);
        }
        d.users[0].rows.remove("one");
        assert_eq!(
            recovery_report(rows(), profile(&d, 10), ok())["verified"],
            false
        );
        let lost = recovery_report(rows(), Err("offline".into()), ok());
        assert_eq!(lost["finalScanError"], "offline");
        assert_eq!(lost["items"][1]["error"], "offline");
        assert_eq!(lost["complete"], false);
    }
    #[test]
    fn offline_recovery_never_reports_a_verified_batch() {
        let (d, _, _) = fixture();
        let mut t = RecoveryDevice {
            drift: "",
            state: Enabled,
            online: false,
            writes: vec![],
        };
        let report = restore(
            &mut t,
            &d,
            10,
            &crate::dispatch::fixture_plan(&d, [(10, 42)].into()),
            &["one".into(), "two".into()],
            &Value::Null,
        );
        assert_eq!(report["items"][0]["package"], "two");
        assert_eq!(report["items"][1]["package"], "one");
        assert_eq!(report["verified"], false);
        assert_eq!(report["complete"], false);
        assert!(report["finalScanError"].is_string());
        assert!(t.writes.is_empty());
    }
    #[test]
    fn confirmation_matches_one_operation_only() {
        let (tx, rx) = mpsc::channel();
        *PENDING.lock().unwrap() = Some((17, tx));
        safe_decision(16, true);
        assert!(rx.try_recv().is_err());
        safe_decision(17, false);
        safe_decision(17, true);
        assert!(!rx.recv().unwrap());
        assert!(rx.try_recv().is_err());
        let duration = Duration::from_secs(2);
        assert!(wait_for_decision(42, duration, || false).is_err());
        assert!(wait_for_decision(43, Duration::ZERO, || true).is_err());
        safe_decision(43, true);
        assert!(
            wait_for_decision(44, duration, || {
                assert!(wait_for_decision(45, duration, || panic!("overlap")).is_err());
                safe_decision(45, true);
                safe_decision(44, false);
                safe_decision(44, true);
                true
            })
            .is_err()
        );
        wait_for_decision(46, duration, || {
            safe_decision(46, true);
            true
        })
        .unwrap();
        assert!(PENDING.lock().unwrap().is_none());
    }
}
