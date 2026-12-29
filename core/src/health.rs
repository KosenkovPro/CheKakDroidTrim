//! Read-only system checks. Never return raw event messages or logcat lines.
use crate::{Profile, Scan, Status, Transport, shell, valid};
use serde::Serialize;
use std::collections::{BTreeMap, BTreeSet};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum State {
    Ok,
    Failed,
    Unknown,
    NotApplicable,
}
#[derive(Debug, Serialize)]
pub struct Check {
    pub key: &'static str,
    pub state: State,
    pub detail: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub recheck: Option<State>,
}
#[derive(Debug, Serialize)]
pub struct Report {
    pub mode: &'static str,
    pub profile: u32,
    pub current: Option<u32>,
    pub verdict: State,
    pub checks: Vec<Check>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub inventory: Vec<InventoryEvidence>,
}
#[derive(Debug, Serialize)]
pub struct InventoryEvidence {
    profile: Option<u32>,
    counts: Vec<usize>,
    conflicts: BTreeMap<String, usize>,
    #[serde(skip_serializing_if = "Option::is_none")]
    recheck: Option<&'static str>,
}
impl Report {
    fn new(profile: u32, current: Option<u32>) -> Self {
        Self {
            mode: "system_health",
            profile,
            current,
            verdict: State::Ok,
            checks: vec![],
            inventory: vec![],
        }
    }
    fn add(&mut self, key: &'static str, state: State, detail: impl Into<String>) {
        if state == State::Failed || state == State::Unknown && self.verdict == State::Ok {
            self.verdict = state
        }
        self.checks.push(Check {
            key,
            state,
            detail: detail.into(),
            recheck: None,
        });
    }
    pub fn disconnected(profile: u32) -> Self {
        let mut r = Self::new(profile, None);
        r.add("adb", State::Failed, "offline");
        r
    }
}
fn service(t: &mut impl Transport, s: &str, r: &mut Report, key: &'static str, name: &str) {
    r.add(key, service_state(t, s, name), name)
}
fn service_state(t: &mut impl Transport, s: &str, name: &str) -> State {
    match shell(t, s, &format!("service check {name}")) {
        Ok(v) if v == format!("Service {name}: found") => State::Ok,
        Ok(v) if v == format!("Service {name}: not found") => State::Failed,
        Err(e) if e == "not found" => State::Failed,
        _ => State::Unknown,
    }
}
fn enabled(raw: &str) -> Option<BTreeSet<&str>> {
    let mut list = BTreeSet::new();
    for line in raw.lines() {
        let id = line.trim().strip_prefix("package:")?;
        if !valid(id) {
            return None;
        }
        list.insert(id);
    }
    (!list.is_empty()).then_some(list)
}
fn component(raw: Option<&str>, apps: Option<&BTreeSet<&str>>) -> (State, String) {
    let Some(text) = raw else {
        return (State::Unknown, "unavailable".into());
    };
    if matches!(text, "No activity found" | "null") {
        return (State::Failed, "unresolved".into());
    }
    let Some((id, class)) = text.lines().last().and_then(|l| l.trim().split_once('/')) else {
        return (State::Unknown, "unresolved".into());
    };
    if !valid(id) || class.is_empty() || class.contains("ResolverActivity") {
        return (State::Unknown, "unresolved".into());
    }
    let state = match apps {
        Some(list) if list.contains(id) => State::Ok,
        Some(_) => State::Failed,
        None => State::Unknown,
    };
    (state, id.into())
}
fn profile_check(u: &Profile) -> State {
    if u.id.is_none()
        || !u.issues.is_empty()
        || u.rows.is_empty()
        || u.rows.values().any(|s| *s == Status::Unknown)
    {
        State::Unknown
    } else {
        State::Ok
    }
}

// Android event tags am_crash and am_anr both start with user, pid, process.
// Count each kind separately. Discard stack traces, reasons and user content.
fn recent(raw: &str, now: u64, user: u32) -> (State, String) {
    let mut counts = BTreeMap::new();
    let mut malformed = false;
    for line in raw
        .lines()
        .map(str::trim)
        .filter(|x| !x.is_empty() && !x.starts_with("---------"))
    {
        let Some((header, payload)) = line.split_once(": [") else {
            malformed = true;
            continue;
        };
        let mut fields = header.split_whitespace();
        let Some(when) = fields
            .next()
            .and_then(|t| t.split('.').next()?.parse::<u64>().ok())
        else {
            malformed = true;
            continue;
        };
        if when > now.saturating_add(5) {
            malformed = true;
            continue;
        }
        if now.saturating_sub(when) > 120 {
            continue;
        }
        let Some(kind @ ("am_crash" | "am_anr")) = fields.next_back() else {
            malformed = true;
            continue;
        };
        let mut parts = payload.split(',');
        let Some(uid) = parts.next().and_then(|x| x.trim().parse::<i32>().ok()) else {
            malformed = true;
            continue;
        };
        if uid != -1 && u32::try_from(uid) != Ok(user) {
            continue;
        }
        let Some(process) = parts
            .nth(1)
            .map(str::trim)
            .filter(|s| s.split(':').all(valid))
        else {
            malformed = true;
            continue;
        };
        *counts.entry((kind, process)).or_insert(0usize) += 1;
    }
    if let Some(((kind, p), n)) = counts.iter().max_by_key(|(_, n)| *n) {
        return (
            if *n >= 3 {
                State::Failed
            } else {
                State::Unknown
            },
            format!("{kind} · {p} × {n} / 120 s"),
        );
    }
    if malformed {
        (State::Unknown, "unreadable".into())
    } else {
        (State::Ok, "0 / 120 s".into())
    }
}

// An explicit diagnostic can collect one additional observation. Never replace
// the original verdict or retry inside a write/recovery precondition.
pub fn diagnose(t: &mut impl Transport, d: &Scan, user: u32) -> Report {
    let mut report = inspect(t, d, user);
    // Diagnostic evidence only. Recovery and write guards call inspect directly.
    if report
        .checks
        .iter()
        .any(|c| c.key == "adb" && c.state == State::Ok)
    {
        for check in &mut report.checks {
            if check.state != State::Failed {
                continue;
            }
            let name = match check.key {
                "packageManager" => "package",
                "activityManager" => "activity",
                "inputManager" => "input_method",
                "telephony" => "phone",
                _ => continue,
            };
            check.recheck = Some(service_state(t, &d.serial, name));
        }
    }
    if report.inventory.is_empty() || report.verdict == State::Failed {
        return report;
    }
    let next = crate::scan(t, &d.serial);
    for evidence in &mut report.inventory {
        evidence.recheck = Some(match &next {
            Err(_) => "unavailable",
            Ok(fresh) => compare_inventory(d, fresh, evidence.profile),
        });
    }
    report
}

fn compare_inventory(d: &Scan, fresh: &Scan, profile: Option<u32>) -> &'static str {
    let fingerprint = d.props.get("ro.build.fingerprint");
    if profile.is_none() || fingerprint.is_none() || d.current.is_none() {
        return "unavailable";
    }
    if d.serial != fresh.serial
        || d.current != fresh.current
        || fingerprint != fresh.props.get("ro.build.fingerprint")
    {
        return "contextChanged";
    }
    let Some(before) = d.users.iter().find(|p| p.id == profile) else {
        return "unavailable";
    };
    let Some(after) = fresh.users.iter().find(|p| p.id == profile) else {
        return "contextChanged";
    };
    if before.name != after.name || before.work != after.work {
        "contextChanged"
    } else if !after.conflicts.is_empty() {
        "conflicting"
    } else if profile_check(after) == State::Ok {
        "consistent"
    } else {
        "unavailable"
    }
}

pub fn inspect(t: &mut impl Transport, d: &Scan, user: u32) -> Report {
    let s = &d.serial;
    let mut r = Report::new(user, d.current);
    for u in &d.users {
        if !u.conflicts.is_empty() {
            r.inventory.push(InventoryEvidence {
                profile: u.id,
                counts: u.counts.clone(),
                conflicts: u.conflicts.clone(),
                recheck: None,
            });
        }
    }
    let boot = match shell(t, s, "getprop sys.boot_completed").as_deref() {
        Ok("1") => State::Ok,
        Ok("0" | "") => State::Failed,
        _ => State::Unknown,
    };
    r.add("boot", boot, "sys.boot_completed");
    let known = d.users.iter().any(|u| u.id == Some(user));
    let state = if !known || d.current.is_none() || !d.users.iter().any(|u| u.id == d.current) {
        State::Failed
    } else if d.users.iter().any(|u| profile_check(u) != State::Ok) {
        State::Unknown
    } else {
        State::Ok
    };
    r.add(
        "profiles",
        state,
        d.users
            .iter()
            .map(|u| {
                format!(
                    "#{} {:?}",
                    u.id.map(|x| x.to_string()).unwrap_or_default(),
                    profile_check(u)
                )
            })
            .collect::<Vec<_>>()
            .join(", "),
    );
    for (key, name) in [
        ("packageManager", "package"),
        ("activityManager", "activity"),
        ("inputManager", "input_method"),
    ] {
        service(t, s, &mut r, key, name)
    }
    let features = shell(t, s, "pm list features").unwrap_or_default();
    if features.lines().any(|l| {
        l.trim() == "feature:android.hardware.telephony"
            || l.starts_with("feature:android.hardware.telephony.")
    }) {
        service(t, s, &mut r, "telephony", "phone");
    } else if features.lines().any(|l| l.starts_with("feature:android.")) {
        r.add("telephony", State::NotApplicable, "no telephony feature");
    } else {
        r.add("telephony", State::Unknown, "features unavailable")
    }
    let process = match shell(t, s, "pidof com.android.systemui") {
        Ok(value)
            if !value.is_empty()
                && value
                    .split_whitespace()
                    .all(|v| v.parse::<u32>().is_ok_and(|pid| pid > 0)) =>
        {
            State::Ok
        }
        Err(e) if e == "exit 1" => State::Failed,
        _ => State::Unknown,
    };
    r.add("systemUi", process, "com.android.systemui");
    // Include third-party launchers and keyboards, but do not return the list.
    let packages = shell(t, s, &format!("pm list packages -e --user {user}")).ok();
    let apps = packages.as_deref().and_then(enabled);
    for (key, action) in [
        (
            "launcher",
            "android.intent.action.MAIN -c android.intent.category.HOME",
        ),
        ("settings", "android.settings.SETTINGS"),
        (
            "permissionController",
            "android.intent.action.MANAGE_PERMISSIONS",
        ),
        ("keyboard", ""),
    ] {
        let cmd = if action.is_empty() {
            format!("settings --user {user} get secure default_input_method")
        } else {
            format!("cmd package resolve-activity --brief --user {user} -a {action}")
        };
        let value = shell(t, s, &cmd).ok();
        let (state, detail) = component(value.as_deref(), apps.as_ref());
        r.add(key, state, detail)
    }
    let raw = shell(
        t,
        s,
        "logcat -b events -d -v epoch -t 500 -s am_crash:I am_anr:I",
    );
    let time = shell(t, s, "date +%s")
        .ok()
        .and_then(|v| v.parse::<u64>().ok());
    let (state, detail) = match (raw, time) {
        (Ok(text), Some(now)) => recent(&text, now, user),
        _ => (State::Unknown, "events unavailable".into()),
    };
    r.add("crashLoop", state, detail);
    let online = t.run(&["-s", s, "get-state"]).as_deref() == Ok("device");
    r.add(
        "adb",
        if online { State::Ok } else { State::Failed },
        "get-state",
    );
    r
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn crash_window_ignores_other_profiles_and_private_text() {
        let one = "991.001 102 200 I am_crash: [0,127,com.example:remote,0,PRIVATE]\n";
        let other = "991.001 102 200 I am_crash: [10,127,com.example:remote,0,PRIVATE]\n";
        let old = "860.001 102 200 I am_crash: [0,127,com.example:remote,0,PRIVATE]\n";
        assert_eq!(recent(&format!("{other}{old}"), 1000, 0).0, State::Ok);
        assert_eq!(
            recent(&format!("{one}{one}{other}{old}"), 1000, 0).0,
            State::Unknown
        );
        let (state, detail) = recent(&one.repeat(3), 1000, 0);
        assert_eq!(state, State::Failed);
        assert!(!detail.contains("PRIVATE"));
        assert_eq!(
            recent(&one.replace("am_crash", "am_anr  ").repeat(3), 1000, 0).0,
            State::Failed
        );
        assert_eq!(recent("unrecognized", 1000, 0).0, State::Unknown);
    }
    #[test]
    fn ambiguous_activity_and_unreadable_apps() {
        let apps = enabled("package:home\npackage:com.example");
        assert_eq!(
            component(Some("home/.Launcher"), apps.as_ref()).0,
            State::Ok
        );
        assert_eq!(component(Some("home/.Launcher"), None).0, State::Unknown);
        assert_eq!(
            component(Some("other/.Launcher"), apps.as_ref()).0,
            State::Failed
        );
        assert_eq!(
            component(Some("android/.ResolverActivity"), apps.as_ref()).0,
            State::Unknown
        );
        assert_eq!(component(Some("null"), apps.as_ref()).0, State::Failed);
        assert!(enabled("package:com.example\ninvalid").is_none());
    }
    #[test]
    fn contradictory_package_lists_require_a_fresh_snapshot() {
        struct Changing;
        impl Transport for Changing {
            fn run(&mut self, args: &[&str]) -> crate::R<String> {
                if args.ends_with(&["-d", "--user", "10"]) {
                    // The enabled package also appears in the later disabled list.
                    return Ok("package:a\npackage:b".into());
                }
                crate::tests::Fake.run(args)
            }
        }
        let first = crate::scan(&mut Changing, "A").unwrap();
        let profile = &first.users[0];
        assert!(profile.issues.is_empty());
        assert_eq!(profile.rows["a"], Status::Unknown);
        assert_eq!(profile.rows["b"], Status::Disabled);
        assert_eq!(profile.conflicts, [("1111".into(), 1)].into());
        assert_eq!(profile_check(profile), State::Unknown);
        let fresh = crate::scan(&mut crate::tests::Fake, "A").unwrap();
        assert_eq!(profile_check(&fresh.users[0]), State::Ok);
        assert_eq!(profile_check(profile), State::Unknown);
        assert_eq!(compare_inventory(&first, &fresh, Some(10)), "consistent");
        assert_eq!(compare_inventory(&first, &first, Some(10)), "conflicting");
        assert_eq!(compare_inventory(&first, &fresh, Some(999)), "unavailable");
        let mut other = fresh.clone();
        other.users[0].work = !other.users[0].work;
        assert_eq!(
            compare_inventory(&first, &other, Some(10)),
            "contextChanged"
        );
        other = fresh.clone();
        other.current = Some(999);
        assert_eq!(
            compare_inventory(&first, &other, Some(10)),
            "contextChanged"
        );
        other = fresh.clone();
        other.props.clear();
        assert_eq!(
            compare_inventory(&first, &other, Some(10)),
            "contextChanged"
        );
        let mut reused = profile.clone();
        crate::inventory(&mut crate::tests::Fake, "A", &mut reused);
        assert_eq!(reused.rows, fresh.users[0].rows);
        assert_eq!(reused.counts, fresh.users[0].counts);
        assert!(reused.conflicts.is_empty());
    }
    #[test]
    fn diagnostic_recheck_is_bounded_and_cannot_clear_the_first_warning() {
        struct Replay {
            reads: usize,
            offline: bool,
        }
        impl Transport for Replay {
            fn run(&mut self, a: &[&str]) -> crate::R<String> {
                if a == ["devices", "-l"] {
                    self.reads += 1;
                    assert_eq!(self.reads, 1);
                    if self.offline {
                        return Err("offline".into());
                    }
                }
                if self.reads == 0 {
                    return Device { fail: "" }.run(a);
                }
                crate::tests::Fake.run(a)
            }
        }
        let mut d = crate::scan(&mut crate::tests::Fake, "A").unwrap();
        d.users.truncate(1);
        let mut t = Replay {
            reads: 0,
            offline: false,
        };
        assert!(diagnose(&mut t, &d, 10).inventory.is_empty());
        d.users[0].rows.insert("secret.app".into(), Status::Unknown);
        d.users[0].conflicts.insert("1100".into(), 1);
        assert_eq!(inspect(&mut t, &d, 10).inventory[0].recheck, None);
        assert_eq!(t.reads, 0);
        for offline in [false, true] {
            let mut t = Replay { reads: 0, offline };
            let report = diagnose(&mut t, &d, 10);
            assert_eq!(t.reads, 1);
            assert_eq!(report.verdict, State::Unknown);
            assert_eq!(
                report.inventory[0].recheck,
                Some(if offline { "unavailable" } else { "consistent" })
            );
            let json = serde_json::to_string(&report).unwrap();
            assert!(!json.contains("secret.app"));
            assert!(json.contains("1100"));
        }
    }
    struct Device {
        fail: &'static str,
    }
    impl Transport for Device {
        fn run(&mut self, a: &[&str]) -> crate::R<String> {
            let cmd = a[2..].join(" ");
            if cmd == self.fail {
                return Err("denied".into());
            }
            if let Some(name) = cmd.strip_prefix("shell service check ") {
                return Ok(format!("Service {name}: found"));
            }
            let out = match cmd.as_str() {
                "get-state" => "device",
                "shell getprop sys.boot_completed" => "1",
                "shell pm list features" => "feature:android.hardware.camera",
                "shell pidof com.android.systemui" => "100",
                "shell pm list packages -e --user 10" => "package:com.demo",
                "shell settings --user 10 get secure default_input_method" => "com.demo/.Ime",
                "shell date +%s" => "1000",
                cmd if cmd.starts_with("shell cmd package resolve-activity --brief --user 10 ") => {
                    "com.demo/.Main"
                }
                cmd if cmd.starts_with("shell logcat -b events -d ") => "",
                _ => panic!("Unexpected command {cmd}"),
            };
            Ok(out.into())
        }
    }
    #[test]
    fn service_recheck_does_not_clear_failure_or_retry_in_write_guards() {
        struct Transient(u32);
        impl Transport for Transient {
            fn run(&mut self, args: &[&str]) -> crate::R<String> {
                if args[2..].join(" ") == "shell service check package" {
                    self.0 += 1;
                    if self.0 == 1 {
                        return Ok("Service package: not found".into());
                    }
                }
                Device { fail: "" }.run(args)
            }
        }
        let d = Scan::default();
        let mut device = Transient(0);
        let report = diagnose(&mut device, &d, 10);
        let pm = report
            .checks
            .iter()
            .find(|c| c.key == "packageManager")
            .unwrap();
        assert_eq!(device.0, 2);
        assert_eq!(pm.state, State::Failed);
        assert_eq!(pm.recheck, Some(State::Ok));
        assert_eq!(report.verdict, State::Failed);
        let mut guard = Transient(0);
        inspect(&mut guard, &d, 10);
        assert_eq!(guard.0, 1);
    }
    #[test]
    fn fresh_checks_non_phone_denial_and_disconnect() {
        let mut d = Scan {
            serial: "emulator".into(),
            current: Some(10),
            users: vec![Profile {
                id: Some(10),
                rows: [("com.demo".into(), Status::Enabled)].into(),
                ..Default::default()
            }],
            ..Default::default()
        };
        let mut t = Device { fail: "" };
        let report = inspect(&mut t, &d, 10);
        assert_eq!(report.verdict, State::Ok);
        assert_eq!(report.checks.len(), 13);
        assert!(
            report
                .checks
                .iter()
                .any(|c| c.key == "telephony" && c.state == State::NotApplicable)
        );
        for cmd in [
            "shell service check package",
            "shell date +%s",
            "shell pm list features",
            "shell pidof com.android.systemui",
            "shell settings --user 10 get secure default_input_method",
        ] {
            t.fail = cmd;
            assert_eq!(inspect(&mut t, &d, 10).verdict, State::Unknown, "{cmd}");
        }
        t.fail = "get-state";
        assert_eq!(inspect(&mut t, &d, 10).verdict, State::Failed);
        t.fail = "";
        d.users[0].issues.push("denied".into());
        assert_eq!(inspect(&mut t, &d, 10).verdict, State::Unknown);
        assert_eq!(Report::disconnected(10).verdict, State::Failed);
    }
}
