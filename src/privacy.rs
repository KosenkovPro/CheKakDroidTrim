//! Evidence from installed files and Android state, without network probes.
use super::*;
use std::collections::{BTreeMap, BTreeSet};

#[derive(Default)]
pub(super) struct Hosts {
    values: BTreeSet<String>,
    pub skipped: usize,
}
impl Hosts {
    pub fn url(&mut self, value: &str) {
        if !["https://", "http://", "wss://", "ws://"]
            .iter()
            .any(|prefix| {
                value
                    .get(..prefix.len())
                    .is_some_and(|s| s.eq_ignore_ascii_case(prefix))
            })
        {
            return;
        }
        if value.contains(char::is_whitespace) {
            return;
        }
        if let Ok(url) = tauri::Url::parse(value)
            && let Some(host) = url.host_str()
            && host.len() <= 253
            && !host.contains(['{', '}', '%'])
        {
            if self.values.len() < 512 {
                self.values.insert(host.to_owned());
            } else {
                self.skipped += 1;
            }
        }
    }
}

fn permissions(dump: &str, p: &str, user: u32) -> R<Value> {
    let mut active = false;
    let mut target = false;
    let mut profile = false;
    let mut seen = false;
    let mut section = None;
    let mut runtime = BTreeMap::new();
    let mut install = BTreeMap::new();
    let header = format!("Package [{p}]");
    for line in dump.lines() {
        let text = line.trim();
        if text.is_empty() {
            continue;
        }
        if !line.starts_with(char::is_whitespace) {
            if active {
                break;
            }
            active = text == "Packages:";
            continue;
        }
        if !active {
            continue;
        }
        if text.starts_with("Package [") {
            if target {
                break;
            }
            target = text.starts_with(&header);
            continue;
        }
        if !target {
            continue;
        }
        if let Some(id) = text.strip_prefix("User ").and_then(|s| s.split_once(':')) {
            profile = id.0.parse::<u32>() == Ok(user);
            seen |= profile;
            section = None;
        } else if text.ends_with(':') {
            section = match text {
                "install permissions:" => Some(false),
                "runtime permissions:" if profile => Some(true),
                _ => None,
            }
        } else if let Some(is_runtime) = section
            && let Some((name, rest)) = text.split_once(": granted=")
        {
            let granted = rest
                .split([',', ' '])
                .next()
                .and_then(|s| s.parse::<bool>().ok())
                .ok_or("Unknown permission status")?;
            let map = if is_runtime {
                &mut runtime
            } else {
                &mut install
            };
            map.insert(name, granted);
        }
    }
    if !seen {
        return Err("Active package profile not found".into());
    }
    Ok(json!({"install":install,"runtime":runtime}))
}

pub(super) fn appops(dump: &str) -> R<Value> {
    let mut modes = vec![];
    let mut events = vec![];
    let mut unknown = 0;
    let mut empty = false;
    for line in dump.lines().map(str::trim).filter(|s| !s.is_empty()) {
        if line.starts_with("No operations") {
            empty = true;
            continue;
        }
        let (prefix, text) = match line.strip_prefix("Uid mode: ") {
            Some(rest) => (true, rest),
            None => (false, line),
        };
        let Some((op, rest)) = text.split_once(": ") else {
            unknown += 1;
            continue;
        };
        let mut fields = rest.split(';').map(str::trim);
        let mode = fields.next().unwrap_or_default();
        if op.is_empty()
            || !op
                .bytes()
                .all(|c| c.is_ascii_uppercase() || c.is_ascii_digit() || c == b'_')
            || !matches!(
                mode,
                "allow" | "ignore" | "deny" | "default" | "foreground" | "errored" | "ask"
            )
        {
            unknown += 1;
            continue;
        }
        modes.push(json!({"op":op,"mode":mode,"uidPrefix":prefix}));
        for field in fields {
            if let Some((kind, when)) = field.split_once('=')
                && matches!(kind, "time" | "rejectTime")
                && !when.is_empty()
            {
                events.push(
                    json!({"op":op,"kind":if kind=="time"{"access"}else{"rejection"},"when":when}),
                );
            } else if field == "(running)" {
                events.push(json!({"op":op,"kind":"running"}));
            } else if !field.starts_with("duration=") {
                unknown += 1
            }
        }
    }
    if modes.is_empty() && !empty {
        return Err("AppOps unavailable or unsupported output".into());
    }
    Ok(json!({"modes":modes,"events":events,"unparsed":unknown}))
}

fn manifest(part: &Value) -> Value {
    let mut requested = BTreeSet::new();
    let mut startup = vec![];
    let mut hosts = BTreeSet::new();
    for d in part["declarations"].as_array().into_iter().flatten() {
        if matches!(
            d["tag"].as_str(),
            Some("uses-permission" | "uses-permission-sdk-23" | "uses-permission-sdk-m")
        ) && let Some(n) = d["attrs"]["android:name"].as_str()
        {
            requested.insert(n);
        }
    }
    for c in part["components"].as_array().into_iter().flatten() {
        for filter in c["filters"].as_array().into_iter().flatten() {
            for item in filter["children"].as_array().into_iter().flatten() {
                let attrs = &item["attrs"];
                if item["tag"] == "data"
                    && let Some(host) = attrs["android:host"].as_str()
                    && !host.contains(['@', '/', '?', '#'])
                    && host.len() <= 253
                {
                    hosts.insert(host);
                }
                if c["kind"] == "receiver"
                    && item["tag"] == "action"
                    && matches!(
                        attrs["android:name"].as_str(),
                        Some(
                            "android.intent.action.BOOT_COMPLETED"
                                | "android.intent.action.LOCKED_BOOT_COMPLETED"
                                | "android.intent.action.MY_PACKAGE_REPLACED"
                                | "android.intent.action.QUICKBOOT_POWERON"
                        )
                    )
                {
                    startup.push(json!({"receiver":c["name"],"action":attrs["android:name"],"enabledAttribute":c["attrs"]["android:enabled"]}));
                }
            }
        }
    }
    json!({"file":part["file"],"split":part["split"],"requested":requested,"intentHosts":hosts,"startup":startup})
}

// Only exact, known pairs. A declared permission, its current grant and an
// AppOps event have different meanings. Never infer activity from a grant.
fn permission_evidence(parts: &[Value], device: &Value) -> Vec<Value> {
    let mut rows = vec![];
    let ops = &device["appOps"];
    for (permission, op) in [
        ("CAMERA", "CAMERA"),
        ("RECORD_AUDIO", "RECORD_AUDIO"),
        ("READ_CONTACTS", "READ_CONTACTS"),
        ("WRITE_CONTACTS", "WRITE_CONTACTS"),
        ("READ_CALENDAR", "READ_CALENDAR"),
        ("WRITE_CALENDAR", "WRITE_CALENDAR"),
        ("ACCESS_FINE_LOCATION", "FINE_LOCATION"),
        ("ACCESS_COARSE_LOCATION", "COARSE_LOCATION"),
        ("READ_SMS", "READ_SMS"),
        ("SEND_SMS", "SEND_SMS"),
    ] {
        let name = format!("android.permission.{permission}");
        let mut sources = BTreeSet::new();
        for part in parts {
            if part["requested"]
                .as_array()
                .is_some_and(|values| values.iter().any(|p| p.as_str() == Some(name.as_str())))
            {
                sources.insert(
                    part["split"]
                        .as_str()
                        .filter(|s| !s.is_empty())
                        .unwrap_or("base"),
                );
            }
        }
        let grant = device["permissions"]["runtime"][name.as_str()].as_bool();
        let modes = ops["modes"]
            .as_array()
            .into_iter()
            .flatten()
            .filter(|m| m["op"] == op)
            .collect::<Vec<_>>();
        let events = ops["events"]
            .as_array()
            .into_iter()
            .flatten()
            .filter(|e| e["op"] == op)
            .collect::<Vec<_>>();
        if sources.is_empty() && grant.is_none() && modes.is_empty() && events.is_empty() {
            continue;
        }
        rows.push(json!({
            "permission": name, "op": op, "declaredBy": sources,
            "runtimeGranted": grant, "modes": modes, "events": events,
            "eventsReadable": ops["events"].is_array(),
        }));
    }
    rows
}

pub(super) fn inspect(
    t: &mut impl Transport,
    s: &str,
    dir: &Path,
    p: &str,
    user: u32,
    report: &Value,
) -> R<Value> {
    let mut parts = vec![];
    let mut issues = vec![];
    for (i, part) in report["parts"]
        .as_array()
        .ok_or("Missing parts")?
        .iter()
        .enumerate()
    {
        if stopped() {
            return Err("cancelled".into());
        }
        let mut summary = manifest(part);
        let mut hosts = Hosts::default();
        match archive::analyze_with_hosts(&dir.join(format!("{i}.apk")), true, Some(&mut hosts)) {
            Ok(analysis) => {
                summary["sdkHints"] = analysis["sdkHints"].clone();
                summary["dexCount"] = json!(analysis["dex"].as_array().map(Vec::len));
                summary["urlHosts"] = json!(hosts.values);
                summary["skippedStrings"] = json!(hosts.skipped);
            }
            Err(e) => issues.push(format!("DEX {i}: {e}")),
        }
        parts.push(summary);
    }
    if stopped() {
        return Err("cancelled".into());
    }
    let mut device = json!({});
    for (key, result) in [
        (
            "permissions",
            shell(t, s, &format!("dumpsys package {p}")).and_then(|out| permissions(&out, p, user)),
        ),
        (
            "appOps",
            shell(t, s, &format!("cmd appops get --user {user} {p}")).and_then(|out| appops(&out)),
        ),
    ] {
        match result {
            Ok(data) => device[key] = data,
            Err(e) => issues.push(format!("{key}: {e}")),
        }
    }
    if stopped() {
        return Err("cancelled".into());
    }
    let evidence = permission_evidence(&parts, &device);
    Ok(
        json!({"mode":"privacy_report","permissionEvidence":evidence,"package":p,"profile":user,"parts":parts,"android":device,"issues":issues,"observedAt":now()}),
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn only_selected_active_profile() {
        let dump = "Packages:\n  Package [a.demo] (123):\n    install permissions:\n      x: granted=true\n    User 0: installed=true\n      runtime permissions:\n        y: granted=true\n    User 10: installed=true\n      runtime permissions:\n        y: granted=false, flags=[ FIXED ]\nHidden system packages:\n  Package [a.demo] (321):\n    User 10: installed=false\n      runtime permissions:\n        y: granted=true";
        let result = permissions(dump, "a.demo", 10).unwrap();
        assert_eq!(result, json!({"install":{"x":true},"runtime":{"y":false}}));
        assert!(permissions(dump, "a.demo", 2).is_err());
        assert!(permissions(dump, "a", 0).is_err());
    }
    #[test]
    fn correlate_split_grants_and_events_without_inventing_access() {
        let parts = [json!({"split":"demo","requested":["android.permission.CAMERA"]})];
        let unknown = permission_evidence(&parts, &json!({}));
        assert_eq!(unknown[0]["eventsReadable"], false);
        assert!(unknown[0]["runtimeGranted"].is_null());
        let ops = appops("CAMERA: allow\nFINE_LOCATION: ignore; rejectTime=+1s ago").unwrap();
        let rows = permission_evidence(
            &parts,
            &json!({
                "permissions":{"runtime":{"android.permission.CAMERA":true}},
                "appOps":ops
            }),
        );
        assert_eq!(rows[0]["declaredBy"], json!(["demo"]));
        assert_eq!(rows[0]["runtimeGranted"], true);
        assert_eq!(rows[0]["events"], json!([]));
        assert_eq!(
            rows[1]["permission"],
            "android.permission.ACCESS_FINE_LOCATION"
        );
        assert_eq!(rows[1]["events"][0]["kind"], "rejection");
    }
    #[test]
    fn modes_are_not_events() {
        let report=appops("Uid mode: CAMERA: allow\nREAD_CONTACTS: ignore; rejectTime=+1s ago\nRECORD_AUDIO: foreground; time=+2s ago; duration=+1s\nother").unwrap();
        assert_eq!(report["modes"].as_array().unwrap().len(), 3);
        assert_eq!(
            report["events"],
            json!([{"op":"READ_CONTACTS","kind":"rejection","when":"+1s ago"},{"op":"RECORD_AUDIO","kind":"access","when":"+2s ago"}])
        );
        assert_eq!(report["unparsed"], 1);
        assert!(appops("Permission denied").is_err());
        assert!(appops("No operations.").is_ok());
    }
    #[test]
    fn redacts_url_secrets_and_keeps_startup_evidence() {
        let mut hosts = Hosts::default();
        for url in [
            "https://user:pass@Example.org:443/path?token=abc#more",
            "WSS://example.org/ws",
            "file:///tmp/test",
            "http://%s/",
            "not a URL",
        ] {
            hosts.url(url)
        }
        assert_eq!(hosts.values, BTreeSet::from(["example.org".to_owned()]));
        let result = manifest(
            &json!({"declarations":[{"tag":"uses-permission","attrs":{"android:name":"example.PERM"}}],"components":[{"kind":"receiver","name":"demo.Boot","filters":[{"children":[{"tag":"action","attrs":{"android:name":"android.intent.action.BOOT_COMPLETED"}},{"tag":"data","attrs":{"android:host":"demo.example"}}]}]}]}),
        );
        assert_eq!(result["startup"][0]["receiver"], "demo.Boot");
        assert_eq!(result["intentHosts"], json!(["demo.example"]));
        assert_eq!(result["requested"], json!(["example.PERM"]));
    }
}
