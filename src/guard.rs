use super::*;
use std::collections::{BTreeMap, BTreeSet};

pub fn mode(dir: &Path, s: &str) -> String {
    fs::read_to_string(dir.join(format!("mode-{}", hash(s.as_bytes()))))
        .ok()
        .filter(|v| matches!(v.as_str(), "safe" | "advanced" | "expert"))
        .unwrap_or("read".into())
}
pub fn change(dir: &Path, s: &str, m: &str) -> R<Value> {
    if !matches!(m, "read" | "safe" | "advanced" | "expert") || s.is_empty() {
        return Err("policy".into());
    }
    save(
        &dir.join(format!("mode-{}", hash(s.as_bytes()))),
        m.as_bytes(),
    )?;
    Ok(json!(m))
}
pub fn roles(t: &mut impl Transport, s: &str, user: u32) -> BTreeMap<String, String> {
    role_report(t, s, user).0
}
pub fn role_report(
    t: &mut impl Transport,
    s: &str,
    user: u32,
) -> (BTreeMap<String, String>, Vec<String>) {
    let mut map = BTreeMap::new();
    let mut unavailable = vec![];
    for (role, cmd) in [
        (
            "always-on VPN",
            format!("settings --user {user} get secure always_on_vpn_app"),
        ),
        (
            "notification listener",
            format!("settings --user {user} get secure enabled_notification_listeners"),
        ),
        (
            "voice interaction",
            format!("settings --user {user} get secure voice_interaction_service"),
        ),
        (
            "autofill",
            format!("settings --user {user} get secure autofill_service"),
        ),
        (
            "keyboard",
            format!("settings --user {user} get secure default_input_method"),
        ),
        (
            "home",
            format!(
                "cmd package resolve-activity --brief --user {user} -a android.intent.action.MAIN -c android.intent.category.HOME"
            ),
        ),
        (
            "dialer",
            format!("cmd role get-role-holders --user {user} android.app.role.DIALER"),
        ),
        (
            "sms",
            format!("cmd role get-role-holders --user {user} android.app.role.SMS"),
        ),
        (
            "assistant",
            format!("settings --user {user} get secure assistant"),
        ),
        (
            "accessibility",
            format!("settings --user {user} get secure enabled_accessibility_services"),
        ),
        (
            "browser",
            format!("cmd role get-role-holders --user {user} android.app.role.BROWSER"),
        ),
        (
            "emergency",
            format!("cmd role get-role-holders --user {user} android.app.role.EMERGENCY"),
        ),
        (
            "wallet",
            format!("cmd role get-role-holders --user {user} android.app.role.WALLET"),
        ),
        (
            "call screening",
            format!("cmd role get-role-holders --user {user} android.app.role.CALL_SCREENING"),
        ),
    ] {
        let Ok(v) = shell(t, s, &cmd) else {
            unavailable.push(role.to_string());
            continue;
        };
        if v.lines().any(|line| {
            [
                "unknown command",
                "unknown option",
                "can't find service",
                "permission denial",
                "securityexception",
                "error:",
            ]
            .iter()
            .any(|e| line.trim().to_ascii_lowercase().starts_with(e))
        }) {
            unavailable.push(role.to_string());
            continue;
        }
        {
            for l in v.lines().flat_map(|x| x.split(':')) {
                let p = l.split('/').next().unwrap_or("").trim();
                if valid(p) && p.contains('.') {
                    let roles = map.entry(p.to_owned()).or_insert_with(String::new);
                    if !roles.split(", ").any(|r| r == role) {
                        if !roles.is_empty() {
                            roles.push_str(", ")
                        }
                        roles.push_str(role);
                    }
                }
            }
        }
    }
    (map, unavailable)
}
pub fn critical(p: &str) -> bool {
    if crate::oem::component(p).is_some() {
        return true;
    }
    matches!(
        p,
        "android"
            | "com.android.systemui"
            | "com.android.settings"
            | "com.android.phone"
            | "com.android.providers.settings"
            | "com.android.providers.telephony"
            | "com.android.providers.media"
            | "com.android.packageinstaller"
            | "com.google.android.packageinstaller"
            | "com.android.permissioncontroller"
            | "com.google.android.permissioncontroller"
            | "com.huawei.android.launcher"
            | "com.huawei.systemmanager"
            | "com.android.launcher3"
            | "com.google.android.apps.nexuslauncher"
            | "com.sec.android.app.launcher"
            | "com.miui.home"
            | "com.oppo.launcher"
            | "com.coloros.launcher"
            | "com.bbk.launcher2"
            | "com.hihonor.android.launcher"
            | "com.oneplus.launcher"
            | "com.transsion.XOSLauncher"
            | "com.asus.launcher"
            | "com.motorola.launcher3"
            | "com.sonyericsson.home"
            | "com.android.inputmethod.latin"
            | "com.android.bluetooth"
            | "com.android.networkstack"
            | "com.android.shell"
            | "com.miui.securitycenter"
            | "com.samsung.android.honeyboard"
    )
}
pub fn conflict(cats: &[Value], p: &str) -> bool {
    let mut ratings = BTreeSet::new();
    for c in cats {
        if c["conflicts"]
            .as_array()
            .is_some_and(|ids| ids.iter().any(|id| id == p))
        {
            return true;
        }
        if let Some(r) = c["data"][p]["removal"].as_str() {
            let r = r.to_ascii_lowercase();
            if matches!(r.as_str(), "unsafe" | "conflict" | "expert") {
                return true;
            }
            ratings.insert(r);
        }
    }
    ratings.len() > 1
}
pub fn check(mode: &str, g: &Goal, cats: &[Value], roles: &BTreeMap<String, String>) -> R<()> {
    if mode == "read" {
        return Err("Read only".into());
    }
    if g.to == Status::Enabled && !g.clear && !g.stop {
        return Ok(());
    }
    if critical(&g.package) || roles.contains_key(&g.package) {
        return Err("Critical system role".into());
    }
    if mode == "safe" && (g.to == Status::Uninstalled || g.clear) {
        return Err("Requires advanced mode".into());
    }
    if mode != "expert" && conflict(cats, &g.package) {
        return Err("Unsafe".into());
    }
    Ok(())
}
#[test]
fn unavailable_roles_are_not_empty_roles() {
    struct Roles;
    impl Transport for Roles {
        fn run(&mut self, args: &[&str]) -> R<String> {
            Ok(match args.last().copied().unwrap() {
                "enabled_notification_listeners" => {
                    "example.app/.A:example.app/.B:example.other/.C"
                }
                "autofill_service" => "example.app/.Fill",
                "always_on_vpn_app" => return Err("denied".into()),
                "voice_interaction_service" => "null",
                _ => "Unknown command: get-role-holders",
            }
            .into())
        }
    }
    let (roles, missing) = role_report(&mut Roles, "test", 0);
    assert_eq!(roles["example.app"], "notification listener, autofill");
    assert_eq!(roles["example.other"], "notification listener");
    assert!(missing.iter().any(|r| r == "always-on VPN"));
    assert!(!missing.iter().any(|r| r == "voice interaction"));
    let g = Goal {
        user: 0,
        package: "example.app".into(),
        from: Status::Enabled,
        to: Status::Disabled,
        stop: false,
        clear: false,
    };
    assert!(check("expert", &g, &[], &roles).is_err());
}
#[test]
fn protections() {
    let tmp = tempfile::tempdir().unwrap();
    let s = "emulator-1";
    assert_eq!(mode(tmp.path(), s), "read");
    change(tmp.path(), s, "safe").unwrap();
    assert_eq!(mode(tmp.path(), s), "safe");
    assert_eq!(mode(tmp.path(), "other"), "read");
    let mut g = Goal {
        user: 0,
        package: "com.test".into(),
        from: Status::Enabled,
        to: Status::Disabled,
        stop: false,
        clear: false,
    };
    let cats = [
        json!({"data":{"com.test":{"removal":"Recommended"}}}),
        json!({"data":{"com.test":{"removal":"Advanced"}}}),
    ];
    let r = BTreeMap::new();
    assert!(check("read", &g, &[], &r).is_err());
    assert!(check("safe", &g, &cats, &r).is_err());
    assert!(check("safe", &g, &[], &r).is_ok());
    g.to = Status::Uninstalled;
    assert!(check("safe", &g, &[], &r).is_err());
    g.package = "com.android.systemui".into();
    assert!(check("expert", &g, &[], &r).is_err());
}
