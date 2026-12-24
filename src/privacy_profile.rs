//! A single reversible restriction per device, profile, package and preset.
use super::*;

#[derive(Deserialize, serde::Serialize, Clone, Copy)]
#[serde(rename_all = "snake_case")]
enum Preset {
    Background,
    Camera,
    Microphone,
    Notifications,
    Contacts,
}
impl Preset {
    fn name(self) -> &'static str {
        match self {
            Self::Background => "RUN_ANY_IN_BACKGROUND",
            Self::Camera => "android.permission.CAMERA",
            Self::Microphone => "android.permission.RECORD_AUDIO",
            Self::Notifications => "android.permission.POST_NOTIFICATIONS",
            Self::Contacts => "android.permission.READ_CONTACTS",
        }
    }
    fn values(self) -> (&'static str, &'static str) {
        if matches!(self, Self::Background) {
            ("allow", "ignore")
        } else {
            ("granted", "revoked")
        }
    }
}

#[derive(Deserialize, serde::Serialize)]
#[serde(deny_unknown_fields)]
pub struct Request {
    user: u32,
    package: String,
    preset: Preset,
    rollback: bool,
}

pub(super) fn uid(list: &str, p: &str) -> R<u32> {
    let mut rows = vec![];
    for line in list.lines().map(str::trim).filter(|s| !s.is_empty()) {
        let (name, id) = line
            .strip_prefix("package:")
            .and_then(|s| s.split_once(" uid:"))
            .ok_or("Malformed UID list")?;
        let number = id.parse::<u32>().map_err(err)?;
        if number.to_string() != id || name.is_empty() || name.contains(char::is_whitespace) {
            return Err("Malformed UID list".into());
        }
        rows.push((name, number));
    }
    let id = rows
        .iter()
        .find(|r| r.0 == p)
        .ok_or("Package UID missing")?
        .1;
    if rows.iter().filter(|r| r.0 == p).count() != 1 {
        return Err("Ambiguous package UID".into());
    }
    if id % 100000 < 10000 || rows.iter().filter(|r| r.1 == id).count() != 1 {
        return Err("Shared or privileged UID".into());
    }
    Ok(id)
}

fn package_section<'a>(dump: &'a str, p: &str) -> R<Vec<&'a str>> {
    let heading = format!("Package [{p}]");
    let mut sections = dump.lines().filter(|l| *l == "Packages:");
    if sections.next().is_none() || sections.next().is_some() {
        return Err("Missing or ambiguous packages section".into());
    }
    let mut lines = dump
        .lines()
        .skip_while(|l| *l != "Packages:")
        .skip(1)
        .take_while(|l| l.is_empty() || l.starts_with(char::is_whitespace))
        .map(str::trim);
    lines
        .find(|l| l.starts_with(&heading))
        .ok_or("Active package missing")?;
    let mut body = Vec::new();
    let mut active = true;
    for line in lines {
        if line.starts_with(&heading) {
            return Err("Ambiguous active package".into());
        }
        if line.starts_with("Package [") {
            active = false;
        }
        if active {
            body.push(line);
        }
    }
    Ok(body)
}

fn runtime(lines: &[&str], user: u32, name: &str) -> R<(&'static str, String)> {
    let header = format!("User {user}:");
    let mut section = lines
        .iter()
        .copied()
        .skip_while(|l| !l.starts_with(&header))
        .skip(1)
        .take_while(|l| !l.starts_with("User "))
        .skip_while(|l| *l != "runtime permissions:")
        .skip(1)
        .take_while(|l| !l.ends_with(':'))
        .filter_map(|l| l.strip_prefix(&format!("{name}: granted=")));
    let row = section.next().ok_or("Runtime permission unavailable")?;
    if section.next().is_some() {
        return Err("Ambiguous permission".into());
    }
    let (grant, flags) = row
        .split_once(", flags=[")
        .ok_or("Permission flags unavailable")?;
    let flags = flags
        .strip_suffix(']')
        .ok_or("Incomplete permission flags")?
        .trim();
    if flags.split('|').map(str::trim).any(|s| {
        !matches!(
            s,
            "" | "GRANTED_BY_DEFAULT"
                | "USER_SENSITIVE_WHEN_GRANTED"
                | "USER_SENSITIVE_WHEN_DENIED"
                | "USER_SET"
        )
    }) {
        return Err("Fixed, managed or unsupported permission flags".into());
    }
    Ok((
        match grant {
            "true" => "granted",
            "false" => "revoked",
            _ => return Err("Unknown grant".into()),
        },
        flags.to_owned(),
    ))
}

fn background(output: &str) -> R<&'static str> {
    let rows = output
        .lines()
        .map(str::trim)
        .filter(|l| !l.is_empty())
        .collect::<Vec<_>>();
    match rows.as_slice() {
        ["No operations.", "Default mode: allow"] => Ok("allow"),
        [line] => match line.split(';').next() {
            Some("RUN_ANY_IN_BACKGROUND: allow") => Ok("allow"),
            Some("RUN_ANY_IN_BACKGROUND: ignore") => Ok("ignore"),
            _ => Err("Unknown background mode".into()),
        },
        _ => Err("Ambiguous background mode or UID override".into()),
    }
}

fn observe(t: &mut impl Transport, d: &Scan, r: &Request) -> R<Value> {
    let p = &r.package;
    let user = r.user;
    let generation = identity::generations(t, &d.serial)?
        .get(&user)
        .copied()
        .ok_or("Missing profile identity")?;
    let build = d
        .props
        .get("ro.build.fingerprint")
        .filter(|v| !matches!(v.as_str(), "" | "?" | "unknown"))
        .ok_or("Unknown build")?;
    let id = uid(
        &shell(t, &d.serial, &format!("pm list packages -U --user {user}"))?,
        p,
    )?;
    if id / 100000 != user {
        return Err("UID profile mismatch".into());
    }
    let dump = shell(t, &d.serial, &format!("dumpsys package {p}"))?;
    let lines = package_section(&dump, p)?;
    let value = |key: &str| {
        let mut values = lines.iter().filter_map(|l| l.strip_prefix(key));
        let first = values
            .next()
            .filter(|s| !s.is_empty())
            .ok_or("Incomplete package identity")?;
        if values.next().is_some() {
            return Err("Ambiguous package identity");
        }
        Ok(first)
    };
    let version = value("versionCode=")?
        .split_whitespace()
        .next()
        .ok_or("Missing version")?;
    let updated = value("lastUpdateTime=")?;
    let installed = value(&format!("User {user}:"))?;
    if !installed
        .split_whitespace()
        .filter(|v| v.starts_with("installed="))
        .eq(["installed=true"])
    {
        return Err("Not installed".into());
    }
    let (state, flags) = if matches!(r.preset, Preset::Background) {
        (
            background(&shell(
                t,
                &d.serial,
                &format!("cmd appops get --user {user} {p} RUN_ANY_IN_BACKGROUND"),
            )?)?,
            String::new(),
        )
    } else {
        runtime(&lines, user, r.preset.name())?
    };
    Ok(
        json!({"identity":{"serial":d.serial,"build":build,"package":p,"user":user,"profileGeneration":generation,"uid":id,"version":version,"updated":updated,"preset":r.preset,"flags":flags},"state":state}),
    )
}

fn plan(r: &Request, live: &Value, saved: Option<&Value>, mode: &str) -> R<Value> {
    let (allowed, restricted) = r.preset.values();
    let (from, to) = if r.rollback {
        let record = saved.ok_or("No saved restriction")?;
        if record["identity"] != live["identity"] || record["state"] != allowed {
            return Err("Rollback identity or baseline changed".into());
        }
        (restricted, allowed)
    } else {
        (allowed, restricted)
    };
    if live["state"] != from {
        return Err("Already changed or unexpected state".into());
    }
    let mut v = json!({"mode":"privacy_profile","profile":r.user,"package":r.package,"preset":r.preset,"rollback":r.rollback,"setting":r.preset.name(),"from":from,"to":to,"identity":live["identity"],"verified":false});
    v["policy"] = json!(mode);
    v["command"] = json!(command(r));
    v["digest"] = json!(hash(v.to_string().as_bytes()));
    Ok(v)
}

fn command(r: &Request) -> String {
    let user = r.user;
    let p = &r.package;
    let name = r.preset.name();
    if matches!(r.preset, Preset::Background) {
        let mode = if r.rollback { "allow" } else { "ignore" };
        format!("cmd appops set --user {user} {p} {name} {mode}")
    } else {
        let verb = if r.rollback { "grant" } else { "revoke" };
        format!("pm {verb} --user {user} {p} {name}")
    }
}

pub fn run(
    t: &mut impl Transport,
    dir: &Path,
    d: &Scan,
    r: Request,
    digest: Option<String>,
) -> R<Value> {
    let p = &r.package;
    if !valid(p)
        || d.serial.is_empty()
        || guard::critical(p)
        || !d.users.iter().any(|u| {
            u.id == Some(r.user) && u.issues.is_empty() && u.rows.get(p) == Some(&Status::Enabled)
        })
    {
        return Err("Requires a noncritical enabled package in a complete profile".into());
    }
    let mode = guard::mode(dir, &d.serial);
    if digest.is_some() && !matches!(mode.as_str(), "advanced" | "expert") {
        return Err("Requires advanced mode".into());
    }
    if !r.rollback {
        let (roles, missing) = guard::role_report(t, &d.serial, r.user);
        if !missing.is_empty() || roles.contains_key(p) {
            return Err("Protected or unknown system roles".into());
        }
        if mode != "expert" && guard::conflict(&catalogs(dir), p) {
            return Err("Conflicting package rating".into());
        }
    }
    let scope = hash(
        json!([d.serial, r.user, p, r.preset])
            .to_string()
            .as_bytes(),
    );
    let file = dir.join(format!("privacy-{scope}.json"));
    let mut saved: Option<Value> = if r.rollback {
        Some(
            serde_json::from_slice(&fs::read(&file).map_err(|_| "No saved restriction")?)
                .map_err(err)?,
        )
    } else {
        None
    };
    let live = observe(t, d, &r)?;
    if r.user == 0
        && let Some(identity) = saved
            .as_mut()
            .and_then(|v| v.get_mut("identity"))
            .and_then(Value::as_object_mut)
    {
        identity.entry("profileGeneration").or_insert(json!(0));
    }
    let mut result = plan(&r, &live, saved.as_ref(), &mode)?;
    let Some(expected) = digest else {
        return Ok(result);
    };
    if result["digest"] != expected {
        return Err("Privacy plan changed since confirmation".into());
    }
    if stopped() {
        return Err("cancelled".into());
    }
    if !r.rollback {
        save(&file, live.to_string().as_bytes())?;
    }
    if stopped() {
        return Err("cancelled".into());
    }
    let ids = identity::generations(t, &d.serial)?;
    if ids.get(&r.user).copied().map(u64::from) != live["identity"]["profileGeneration"].as_u64() {
        return Err("Android profile was replaced".into());
    }
    if shell(t, &d.serial, "getprop ro.build.fingerprint")? != live["identity"]["build"] {
        return Err("Android build changed before privacy change".into());
    }
    if guard::mode(dir, &d.serial) != mode {
        return Err("Access policy changed before privacy change".into());
    }
    if stopped() {
        return Err("cancelled".into());
    }
    let out = shell(t, &d.serial, &command(&r))?;
    if !out.trim().is_empty() {
        return Err(format!(
            "Unexpected privacy command response: {}",
            out.chars().take(180).collect::<String>()
        ));
    }
    let after = observe(t, d, &r)?;
    if after["identity"] != live["identity"] || after["state"] != result["to"] {
        return Err("Privacy verification failed. Recheck state before retrying".into());
    }
    result["verified"] = json!(true);
    if r.rollback {
        fs::remove_file(file).map_err(err)?;
    }
    log(
        dir,
        &json!({"serial":d.serial,"time":now(),"entry":{"privacy":result}}),
    )?;
    Ok(result)
}

#[cfg(test)]
mod upgrade;

#[cfg(test)]
mod tests {
    use super::*;
    fn request(preset: Preset) -> Request {
        Request {
            package: "org.example".into(),
            user: 10,
            preset,
            rollback: false,
        }
    }
    #[test]
    fn rechecks_live_plan_and_recovers_after_interrupted_verification() {
        struct Fake {
            generation: u32,
            mode: &'static str,
            version: u32,
            writes: usize,
            disconnect: bool,
            build: &'static str,
            change_policy: Option<std::path::PathBuf>,
        }
        impl Transport for Fake {
            fn run(&mut self, args: &[&str]) -> R<String> {
                let cmd = args[3..].join(" ");
                match cmd.as_str() {
                    "dumpsys user | grep 'UserInfo.*serialNo='" => Ok(format!(
                        "UserInfo{{10:Lab:10}} serialNo={}",
                        self.generation
                    )),
                    "getprop ro.build.fingerprint" => {
                        if let Some(dir) = self.change_policy.take() {
                            guard::change(&dir, "emulator-test", "expert")?;
                        }
                        Ok(self.build.into())
                    }
                    "pm list packages -U --user 10" => Ok("package:org.example uid:1010200".into()),
                    "dumpsys package org.example" => Ok(format!(
                        "Packages:\n  Package [org.example] (123):\n    versionCode={} minSdk=29\n    lastUpdateTime=2026-01-01\n    User 10: installed=true",
                        self.version
                    )),
                    "cmd appops get --user 10 org.example RUN_ANY_IN_BACKGROUND" => {
                        Ok(format!("RUN_ANY_IN_BACKGROUND: {}", self.mode))
                    }
                    "cmd appops set --user 10 org.example RUN_ANY_IN_BACKGROUND ignore" => {
                        self.writes += 1;
                        self.mode = "ignore";
                        if self.disconnect {
                            return Err("offline".into());
                        }
                        Ok(String::new())
                    }
                    "cmd appops set --user 10 org.example RUN_ANY_IN_BACKGROUND allow" => {
                        self.writes += 1;
                        self.mode = "allow";
                        Ok(String::new())
                    }
                    _ => {
                        assert!(!cmd.contains(" set ") && !cmd.starts_with("pm "));
                        Ok("null".into())
                    }
                }
            }
        }
        let tmp = tempfile::tempdir().unwrap();
        let dir = tmp.path();
        fs::create_dir(dir.join("logs")).unwrap();
        let mut d = Scan {
            serial: "emulator-test".into(),
            ..Default::default()
        };
        d.props
            .insert("ro.build.fingerprint".into(), "lab-build".into());
        let mut profile = Profile {
            id: Some(10),
            ..Default::default()
        };
        profile.rows.insert("org.example".into(), Status::Enabled);
        d.users.push(profile);
        let mut fake = Fake {
            generation: 42,
            mode: "allow",
            version: 1,
            writes: 0,
            disconnect: true,
            build: "lab-build",
            change_policy: None,
        };
        let call = |t: &mut Fake, rollback: bool, digest: Option<String>| {
            let mut r = request(Preset::Background);
            r.rollback = rollback;
            run(t, dir, &d, r, digest)
        };
        let preview = call(&mut fake, false, None).unwrap();
        let token = || Some(preview["digest"].as_str().unwrap().to_owned());
        assert!(call(&mut fake, false, token()).is_err());
        guard::change(dir, &d.serial, "advanced").unwrap();
        assert!(
            call(&mut fake, false, token())
                .unwrap_err()
                .contains("plan changed")
        );
        let preview = call(&mut fake, false, None).unwrap();
        let token = || Some(preview["digest"].as_str().unwrap().to_owned());
        fake.change_policy = Some(dir.to_owned());
        assert_eq!(
            call(&mut fake, false, token()).unwrap_err(),
            "Access policy changed before privacy change"
        );
        assert_eq!(fake.writes, 0);
        guard::change(dir, &d.serial, "advanced").unwrap();
        fake.build = "different";
        assert!(
            call(&mut fake, false, token())
                .unwrap_err()
                .contains("build changed")
        );
        fake.build = "lab-build";
        fake.generation = 43;
        assert!(
            call(&mut fake, false, token())
                .unwrap_err()
                .contains("plan changed")
        );
        assert_eq!(fake.writes, 0);
        fake.generation = 42;
        fake.version = 2;
        assert!(
            call(&mut fake, false, token())
                .unwrap_err()
                .contains("plan changed")
        );
        assert_eq!(fake.writes, 0);
        fake.version = 1;
        assert_eq!(call(&mut fake, false, token()).unwrap_err(), "offline");
        assert_eq!(fake.writes, 1);
        fake.disconnect = false;
        fake.generation = 43;
        assert_eq!(
            call(&mut fake, true, None).unwrap_err(),
            "Rollback identity or baseline changed"
        );
        assert_eq!(fake.writes, 1);
        fake.generation = 42;
        fake.version = 2;
        assert!(call(&mut fake, true, None).is_err());
        fake.version = 1;
        let rollback = call(&mut fake, true, None).unwrap();
        let reverse = || Some(rollback["digest"].as_str().unwrap().to_owned());
        fake.change_policy = Some(dir.to_owned());
        assert_eq!(
            call(&mut fake, true, reverse()).unwrap_err(),
            "Access policy changed before privacy change"
        );
        assert_eq!(fake.writes, 1);
        assert_eq!(fake.mode, "ignore");
        guard::change(dir, &d.serial, "advanced").unwrap();
        let result = call(&mut fake, true, reverse()).unwrap();
        assert_eq!(result["verified"], true);
        assert_eq!(fake.mode, "allow");
        assert_eq!(fake.writes, 2);
        assert!(call(&mut fake, true, None).is_err());
    }
    #[test]
    fn restricts_only_known_modes_and_unique_uids() {
        assert_eq!(
            background("No operations.\nDefault mode: allow").unwrap(),
            "allow"
        );
        assert_eq!(
            background("RUN_ANY_IN_BACKGROUND: ignore; time=+1s ago").unwrap(),
            "ignore"
        );
        for s in [
            "Uid mode: RUN_ANY_IN_BACKGROUND: allow",
            "RUN_ANY_IN_BACKGROUND: default",
            "No operations.",
            "RUN_ANY_IN_BACKGROUND: ignore\nRUN_ANY_IN_BACKGROUND: allow",
        ] {
            assert!(background(s).is_err())
        }
        let app = "package:org.example uid:1010200";
        assert_eq!(uid(app, "org.example").unwrap(), 1010200);
        assert!(
            uid(
                &format!("{app}\npackage:com.another uid:1010200"),
                "org.example"
            )
            .is_err()
        );
        assert!(uid("package:org.example uid:1000", "org.example").is_err());
        assert!(uid(app, "org").is_err());
        assert!(
            uid(
                &format!("{app}\npackage:org.example uid:1010201"),
                "org.example"
            )
            .is_err()
        );
        for malformed in ["0010200", "+10200", "10200 uid:10400"] {
            assert!(
                uid(
                    &format!("package:org.example uid:{malformed}"),
                    "org.example"
                )
                .is_err()
            );
        }
    }
    #[test]
    fn refuses_hidden_other_profile_and_fixed_grants() {
        let dump = "Packages:\n  Package [org.example] (123):\n    User 0: installed=true\n      runtime permissions:\n        PERM: granted=true, flags=[ USER_SET ]\n    User 10: installed=true\n      runtime permissions:\n        PERM: granted=true, flags=[ SYSTEM_FIXED ]\nHidden system packages:\n  Package [org.example] (222):\n    User 10: installed=true\n      runtime permissions:\n        PERM: granted=true, flags=[ ]";
        let lines = package_section(dump, "org.example").unwrap();
        assert_eq!(runtime(&lines, 0, "PERM").unwrap().0, "granted");
        assert!(runtime(&lines, 10, "PERM").is_err());
        assert!(runtime(&lines, 11, "PERM").is_err());
        assert!(package_section(dump, "org").is_err());
        assert!(package_section(&format!("{dump}\n{dump}"), "org.example").is_err());
        assert!(
            package_section(
                &dump.replace("Hidden system packages:", "  Package [other]:"),
                "org.example"
            )
            .is_err()
        );
    }
    #[test]
    fn rollback_requires_unchanged_target_and_previously_allowed_access() {
        for preset in [
            Preset::Camera,
            Preset::Microphone,
            Preset::Contacts,
            Preset::Notifications,
            Preset::Background,
        ] {
            let mut r = request(preset);
            let (prior, next) = preset.values();
            let before =
                json!({"identity":{"version":"1","user":10,"profileGeneration":42},"state":prior});
            let after = json!({"identity":before["identity"],"state":next});
            let first = plan(&r, &before, None, "advanced").unwrap();
            assert_eq!(first["to"], next);
            assert_eq!(first["command"], command(&r));
            assert_ne!(
                first["digest"],
                plan(&r, &before, None, "expert").unwrap()["digest"]
            );
            assert!(plan(&r, &after, None, "advanced").is_err());
            assert!(command(&r).contains("--user 10 org.example"));
            r.rollback = true;
            assert!(plan(&r, &after, None, "advanced").is_err());
            assert!(plan(&r, &before, Some(&before), "advanced").is_err());
            let reverse = plan(&r, &after, Some(&before), "advanced").unwrap();
            assert_eq!(reverse["to"], prior);
            assert_ne!(reverse["digest"], first["digest"]);
            let mut changed = after.clone();
            changed["identity"]["profileGeneration"] = json!(43);
            assert!(plan(&r, &changed, Some(&before), "advanced").is_err());
            changed = after.clone();
            changed["identity"]["version"] = json!("2");
            assert!(plan(&r, &changed, Some(&before), "advanced").is_err());
            assert!(plan(&r, &after, Some(&after), "advanced").is_err());
        }
    }
}
