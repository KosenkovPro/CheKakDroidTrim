use serde::{Deserialize, Serialize};
use std::{
    collections::{BTreeMap, BTreeSet},
    io::{Read, Write},
    process::{Command, Stdio},
    thread,
    time::{Duration, Instant},
};
pub type R<T> = Result<T, String>;
pub type Rows = BTreeMap<String, Status>;
#[derive(Clone, Copy, Debug, Serialize, Deserialize, PartialEq, Eq)]
pub enum Status {
    Enabled,
    Disabled,
    Uninstalled,
    Unknown,
}
use Status::*;
pub trait Transport {
    fn run(&mut self, args: &[&str]) -> R<String>;
}
pub struct Adb<F, C> {
    pub path: String,
    pub report: F,
    pub cancelled: C,
}
// A process name can contain words such as "offline" or "failed".
// Exclude only numeric PID/RSS rows under the expected header from diagnostics.
fn process_table_failure(text: &str) -> Option<&'static str> {
    let mut lines = text.lines();
    let header = lines
        .next()
        .unwrap_or_default()
        .split_whitespace()
        .collect::<Vec<_>>();
    let with_uid = match header.as_slice() {
        ["UID", "PID", "RSS", "NAME"] => true,
        ["PID", "RSS", "NAME"] => false,
        _ => return failure(text),
    };
    for line in lines {
        let mut fields = line.split_whitespace();
        if (!with_uid || fields.next().and_then(|v| v.parse::<u32>().ok()).is_some())
            && fields.next().and_then(|v| v.parse::<u32>().ok()).is_some()
            && fields.next().and_then(|v| v.parse::<u64>().ok()).is_some()
            && fields.next().is_some()
        {
            continue;
        }
        if let Some(reason) = failure(line) {
            return Some(reason);
        }
    }
    None
}
#[test]
fn process_names_do_not_change_transport_status() {
    let rows = "PID RSS NAME\n 46 0 [kworker/3:0-cgroup_offline]\n 77 512 app.failed";
    assert_eq!(process_table_failure(rows), None);
    assert_eq!(
        process_table_failure("UID PID RSS NAME\n0 3 0 [cgroup_offline]"),
        None
    );
    assert_eq!(
        process_table_failure("error: device offline"),
        Some("offline")
    );
    assert_eq!(
        process_table_failure(&format!("{rows}\nerror: device offline")),
        Some("offline")
    );
    assert_eq!(
        process_table_failure("PID RSS NAME\nPermission Denial: ps"),
        Some("denied")
    );
    assert_eq!(failure("device offline"), Some("offline"));
}
fn package_dump_failure(s: &str) -> Option<&'static str> {
    // ART includes historical diagnostics in successful package dumps.
    let diagnostic = s
        .lines()
        .filter(|l| {
            !l.starts_with(char::is_whitespace)
                || l.trim_start().starts_with("Permission Denial")
                || l.contains("SecurityException")
        })
        .collect::<Vec<_>>()
        .join("\n");
    failure(&diagnostic)
}
#[test]
fn historical_art_warning() {
    assert_eq!(
        package_dump_failure(
            "Package [test]\n [location is Failed to create OatFileAssistant: old cache]"
        ),
        None
    );
    assert_eq!(
        package_dump_failure("Permission Denial: dumpsys"),
        Some("denied")
    );
    assert_eq!(
        package_dump_failure("Failed to dump service"),
        Some("failed")
    );
}
fn drain(mut pipe: impl Read + Send + 'static) -> thread::JoinHandle<Vec<u8>> {
    thread::spawn(move || {
        let mut b = vec![];
        let _ = pipe.read_to_end(&mut b);
        b
    })
}
pub fn failure(s: &str) -> Option<&'static str> {
    let s = s.to_lowercase();
    [
        ("unauthorized", "unauthorized"),
        ("offline", "offline"),
        ("not found", "not found"),
        ("securityexception", "denied"),
        ("permission denial", "denied"),
        ("not allowed", "denied"),
        ("unknown option", "unsupported"),
        ("unknown command", "unsupported"),
        (
            "install_failed_insufficient_storage",
            "INSTALL_FAILED_INSUFFICIENT_STORAGE",
        ),
        ("failure", "failure"),
        ("exception occurred", "exception"),
        ("error:", "error"),
        ("failed", "failed"),
    ]
    .into_iter()
    .find(|(k, _)| {
        s.lines()
            .any(|l| !l.trim().starts_with("package:") && l.contains(k))
    })
    .map(|x| x.1)
}
impl<F: FnMut(&str, u128, i32, usize, &str, &str), C: Fn() -> bool> Transport for Adb<F, C> {
    fn run(&mut self, a: &[&str]) -> R<String> {
        let start = Instant::now();
        let mut cmd = Command::new(&self.path);
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            cmd.creation_flags(0x08000000);
        }
        let stage = if a
            .get(2)
            .is_some_and(|x| matches!(*x, "install" | "install-multiple" | "pull"))
        {
            a[2].into()
        } else if a.first() == Some(&"pair") {
            "pair".into()
        } else if a.first() == Some(&"-s") {
            a[2..].join(" ")
        } else {
            a.join(" ")
        };
        let ps_table = a.ends_with(&["shell", "ps", "-A", "-o", "PID,RSS,NAME"])
            || a.ends_with(&["shell", "ps", "-A", "-o", "UID,PID,RSS,NAME"]);
        let sensitive = a.first() == Some(&"pair")
            || ps_table
            || a.contains(&"logcat")
            || a.get(3) == Some(&"base64");
        let mut code = -1;
        let mut lines = 0;
        let mut warn = String::new();
        let result = (|| {
            if (self.cancelled)() {
                return Err("cancelled".into());
            }
            // adb pair accepts the code on stdin. Never expose it in the child argv.
            let pin = match a {
                ["pair", address, value]
                    if value.len() == 6 && value.bytes().all(|b| b.is_ascii_digit()) =>
                {
                    cmd.args(["pair", address]).stdin(Stdio::piped());
                    Some(*value)
                }
                ["pair", ..] => return Err("invalid pairing arguments".into()),
                _ => {
                    cmd.args(a).stdin(Stdio::null());
                    None
                }
            };
            let mut child = cmd
                .stdout(Stdio::piped())
                .stderr(Stdio::piped())
                .spawn()
                .map_err(|e| format!("ADB: {e}"))?;
            let out = drain(child.stdout.take().unwrap());
            let err = drain(child.stderr.take().unwrap());
            if let Some(value) = pin
                && writeln!(child.stdin.take().unwrap(), "{value}").is_err()
            {
                let _ = child.kill();
                let _ = child.wait();
                return Err("ADB pairing input failed".into());
            }
            loop {
                if let Ok(Some(exit)) = child.try_wait() {
                    code = exit.code().unwrap_or(-1);
                    break;
                }
                if start.elapsed()
                    > Duration::from_secs(
                        if a.first() == Some(&"pair")
                            || a.get(2).is_some_and(|x| {
                                matches!(*x, "install" | "install-multiple" | "pull")
                            })
                        {
                            120
                        } else {
                            15
                        },
                    )
                    || (self.cancelled)()
                {
                    let _ = child.kill();
                    let _ = child.wait();
                    return Err(if (self.cancelled)() {
                        "cancelled"
                    } else {
                        "timeout"
                    }
                    .into());
                }
                thread::sleep(Duration::from_millis(12))
            }
            let s = String::from_utf8_lossy(&out.join().unwrap_or_default())
                .trim()
                .to_owned();
            warn = String::from_utf8_lossy(&err.join().unwrap_or_default())
                .trim()
                .to_owned();
            lines = s.lines().count();
            // Oreo pm prints usage to stderr and exits nonzero for "help".
            if a.ends_with(&["shell", "pm", "help"])
                && warn.contains("usage: pm ")
                && warn.contains("pm enable [--user")
                && !warn.contains("SecurityException")
            {
                let usage = warn
                    .lines()
                    .filter_map(|line| line.trim().strip_prefix("pm "))
                    .filter(|line| line.contains("--user"))
                    .collect::<Vec<_>>()
                    .join("\n");
                warn = "legacy pm usage on stderr".into();
                lines = usage.lines().count();
                return Ok(usage);
            }
            if let Some(e) = failure(&warn).or_else(|| {
                if a.first() == Some(&"devices") || a.last() == Some(&"help") {
                    None
                } else {
                    if ps_table {
                        process_table_failure(&s)
                    } else if a.get(3..5) == Some(&["dumpsys", "package"][..]) {
                        package_dump_failure(&s)
                    } else {
                        failure(&s)
                    }
                }
            }) {
                if !a.contains(&"dumpsys") && !sensitive {
                    warn.push_str(&s);
                }
                return Err(e.into());
            }
            // Some EMUI builds return 255 even for complete help output.
            // Never relax exit checks for inventory or mutations.
            if code == 255
                && a.last() == Some(&"help")
                && s.lines().count() > 10
                && s.contains("--user")
                && !s.contains("SecurityException")
            {
                warn.push_str("help: exit 255");
            } else if code != 0 {
                return Err(format!("exit {code}"));
            }
            Ok(match pin {
                Some(value) => s.replace(value, "******"),
                None => s,
            })
        })();
        (self.report)(
            &stage,
            start.elapsed().as_millis(),
            code,
            lines,
            result.as_ref().err().map(String::as_str).unwrap_or("ok"),
            if sensitive { "" } else { &warn },
        );
        result
    }
}
pub fn devices(t: &mut impl Transport) -> R<Vec<(String, String)>> {
    Ok(t.run(&["devices", "-l"])?
        .lines()
        .filter_map(|l| {
            let mut w = l.split_whitespace();
            let id = w.next()?;
            let status = w.next()?;
            if matches!(id, "List" | "*" | "adb:") {
                return None;
            }
            Some((id.into(), status.into()))
        })
        .collect())
}
pub fn shell(t: &mut impl Transport, s: &str, args: &str) -> R<String> {
    let mut a = vec!["-s", s, "shell"];
    a.extend(args.split_whitespace());
    t.run(&a)
}
pub fn valid(p: &str) -> bool {
    !p.is_empty()
        && p.len() <= 255
        && p.as_bytes()[0].is_ascii_alphanumeric()
        && p.bytes()
            .all(|c| c.is_ascii_alphanumeric() || b"._-".contains(&c))
}
/// Return only the requested user's state flags. Never persist raw dumpsys output.
pub fn package_flags(
    t: &mut impl Transport,
    s: &str,
    user: u32,
    package: &str,
) -> R<BTreeMap<String, String>> {
    if !valid(package) {
        return Err("package".into());
    }
    let data = shell(t, s, &format!("dumpsys package {package}"))?;
    let prefix = format!("User {user}:");
    let mut section = false;
    for line in data.lines().map(str::trim) {
        if line.starts_with("Package [") {
            section = line.starts_with(&format!("Package [{package}]"));
            continue;
        }
        if section && let Some(fields) = line.strip_prefix(&prefix) {
            let flags: BTreeMap<_, _> = fields
                .split_whitespace()
                .filter_map(|x| x.split_once('='))
                .filter(|(k, _)| {
                    matches!(
                        *k,
                        "installed" | "enabled" | "hidden" | "stopped" | "suspended" | "blocked"
                    )
                })
                .map(|(k, v)| (k.to_owned(), v.to_owned()))
                .collect();
            if flags.contains_key("installed") {
                return Ok(flags);
            }
        }
    }
    Err("dumpsys: unknown".into())
}
#[derive(Serialize, Clone, Default, Debug)]
pub struct Profile {
    pub id: Option<u32>,
    pub name: String,
    pub work: bool,
    pub rows: Rows,
    pub issues: Vec<String>,
    pub counts: Vec<usize>,
    #[serde(skip_serializing_if = "BTreeMap::is_empty")]
    pub conflicts: BTreeMap<String, usize>,
}
#[derive(Serialize, Clone, Default, Debug)]
pub struct Scan {
    pub serial: String,
    pub props: BTreeMap<String, String>,
    pub current: Option<u32>,
    pub users: Vec<Profile>,
    pub issues: Vec<String>,
    pub sdk: Option<u32>,
}
pub fn inventory(t: &mut impl Transport, s: &str, u: &mut Profile) {
    u.rows.clear();
    u.counts.clear();
    u.issues.clear();
    u.conflicts.clear();
    let suffix = u.id.map(|v| format!(" --user {v}")).unwrap_or_default();
    let mut lists = vec![];
    let mut union = BTreeSet::new();
    for flag in [" -u", "", " -e", " -d"] {
        let mut set = BTreeSet::new();
        let cmd = format!("pm list packages -s{flag}{suffix}");
        match shell(t, s, &cmd) {
            Err(e) => u.issues.push(format!("{cmd}: {e}")),
            Ok(data) => {
                for line in data.lines().map(str::trim).filter(|l| !l.is_empty()) {
                    if let Some(p) = line.strip_prefix("package:").filter(|p| valid(p)) {
                        set.insert(p.to_owned());
                        union.insert(p.to_owned());
                    } else if !line.starts_with("Warning:") {
                        u.issues.push(format!("{cmd}: malformed"))
                    }
                }
            }
        }
        if set.is_empty()
            && lists.len() < 2
            && !u.issues.last().is_some_and(|e| e.starts_with(&cmd))
        {
            u.issues.push(format!("{cmd}: empty"))
        }
        u.counts.push(set.len());
        lists.push(set);
    }
    for p in union {
        let state = match std::array::from_fn(|i| lists[i].contains(&p)) {
            [true, true, true, false] => Enabled,
            [true, true, false, true] => Disabled,
            [true, false, false, false] => Uninstalled,
            flags => {
                if u.issues.is_empty() {
                    // Counts only. Never include package names in diagnostics.
                    let key: String = flags
                        .map(|v| if v { '1' } else { '0' })
                        .into_iter()
                        .collect();
                    *u.conflicts.entry(key).or_default() += 1;
                }
                Unknown
            }
        };
        u.rows
            .insert(p, if u.issues.is_empty() { state } else { Unknown });
    }
}
pub fn scan(t: &mut impl Transport, s: &str) -> R<Scan> {
    if !devices(t)?.contains(&(s.into(), "device".into())) {
        return Err("offline".into());
    }
    let mut d = Scan {
        serial: s.into(),
        ..Default::default()
    };
    for key in [
        "ro.product.brand",
        "ro.product.manufacturer",
        "ro.product.model",
        "ro.build.version.release",
        "ro.build.version.sdk",
        "ro.build.fingerprint",
        "ro.build.version.emui",
        "ro.miui.ui.version.name",
        "ro.build.version.oneui",
        "ro.product.locale",
        "ro.build.version.incremental",
    ] {
        match shell(t, s, &format!("getprop {key}")) {
            Ok(v) if !v.is_empty() => {
                d.props.insert(key.into(), v);
            }
            _ if matches!(
                key,
                "ro.build.version.emui" | "ro.miui.ui.version.name" | "ro.build.version.oneui"
            ) => {}
            v => d
                .issues
                .push(format!("{key}: {}", v.err().unwrap_or("empty".into()))),
        }
    }
    d.sdk = d
        .props
        .get("ro.build.version.sdk")
        .and_then(|v| v.parse().ok());
    d.current = shell(t, s, "am get-current-user")
        .ok()
        .and_then(|v| v.parse().ok());
    match shell(t, s, "pm list users") {
        Ok(data) => {
            for line in data.lines() {
                if let Some((id, raw)) = line
                    .split_once("UserInfo{")
                    .and_then(|v| v.1.split_once(':'))
                    && let Ok(id) = id.parse::<u32>()
                    && !d.users.iter().any(|u| u.id == Some(id))
                {
                    let (name, flags) = raw
                        .split('}')
                        .next()
                        .unwrap_or("")
                        .rsplit_once(':')
                        .unwrap_or((raw, ""));
                    d.users.push(Profile {
                        id: Some(id),
                        name: name.into(),
                        work: u32::from_str_radix(flags, 16).unwrap_or(0) & 32 != 0,
                        ..Default::default()
                    })
                }
            }
        }
        Err(e) => d.issues.push(format!("pm list users: {e}")),
    }
    if d.users.is_empty() {
        d.issues.push("unknown scope".into());
        d.users.push(Profile::default())
    }
    for u in &mut d.users {
        inventory(t, s, u)
    }
    Ok(d)
}

pub mod actions;
pub mod analysis;
pub mod counters;
pub mod data;
pub mod dex;
pub mod firmware;
pub mod health;
pub mod identity;
pub mod knowledge_catalog;
pub mod links;
pub mod manifest;
pub mod metrics;
pub mod oem_catalog;
pub mod plan;
#[cfg(test)]
mod tests;

pub mod archive_manifest;
pub mod method_review;
pub mod recovery_source;
