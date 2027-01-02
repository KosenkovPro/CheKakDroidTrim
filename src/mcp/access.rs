//! Immutable process policy. Never derive privileges from clientInfo or tool arguments.
use super::{TOOLS, Value, json, valid_args};
use std::collections::BTreeSet;

pub(super) struct Access {
    pub mode: &'static str,
    pub tools: Vec<Value>,
    restricted: bool,
}
fn inspect(tool: &mut Value) -> bool {
    let Some(name) = tool["name"].as_str() else {
        return false;
    };
    let (remove, actions): (&str, &[&str]) = match name {
        "status"
        | "build_compare"
        | "dex_engines_status"
        | "sync"
        | "profile"
        | "packages"
        | "preview"
        | "cancel"
        | "analyze_device"
        | "assess_risk"
        | "dependencies"
        | "explain_package"
        | "recommend"
        | "compare_packages"
        | "permissions"
        | "storage"
        | "health_check"
        | "changes"
        | "ota_report"
        | "trash"
        | "privacy_watch"
        | "privacy_scan"
        | "privacy_registry"
        | "demo"
        | "knowledge"
        | "archive_versions"
        | "verify_apk"
        | "privacy_report"
        | "dex_scan"
        | "firmware"
        | "graph"
        | "package_links"
        | "oem_catalog"
        | "oem_profile"
        | "oem_audit"
        | "dependency_tree"
        | "dependency_paths"
        | "apk_manifest"
        | "apk_components"
        | "predict_impact"
        | "simulate_removal"
        | "validate_plan"
        | "system_health"
        | "profile_dependencies" => return true,
        "recovery_kit" => {
            tool["inputSchema"]["required"] =
                json!(["serial", "user", "packages", "snapshot", "verifyKit"]);
            tool["description"] = json!(
                "Inspect mode. Require verifyKit and original arguments. Compare local files against the saved snapshot and current recovery templates. No execution or kit creation."
            );
            return true;
        }
        "details" => ("note", &[]),
        "scenario" => ("select", &[]),
        "policy" => ("mode", &[]),
        "reactivation_history" => ("acknowledge", &[]),
        "knowledge_update" => ("", &["status"]),
        "snapshot" => ("", &["list"]),
        "performance" => ("", &["history", "show", "compare"]),
        "restore_selected" => ("", &["preview"]),
        "rollback" => ("", &["list", "preview"]),
        "privacy_profile" => ("", &["preview", "preview_rollback"]),
        _ => return false,
    };
    let props = &mut tool["inputSchema"]["properties"];
    let restriction = if !remove.is_empty() {
        if props
            .as_object_mut()
            .and_then(|o| o.remove(remove))
            .is_none()
        {
            return false;
        }
        format!("No {remove} argument.")
    } else {
        let Some(choices) = props["action"]["enum"].as_array() else {
            return false;
        };
        if !actions.iter().all(|a| choices.iter().any(|c| c == a)) {
            return false;
        }
        props["action"]["enum"] = json!(actions);
        format!("Allowed actions: {}.", actions.join(", "))
    };
    tool["description"] = json!(format!(
        "Inspect mode. {restriction} {}",
        tool["description"].as_str().unwrap_or_default()
    ));
    true
}
impl Access {
    pub fn parse(args: &[String]) -> Result<Self, &'static str> {
        let mut mode = None;
        let mut allow = None;
        for pair in args.chunks(2) {
            let [key, value] = pair else {
                return Err("Missing permission option value");
            };
            match key.as_str() {
                "--access" if mode.is_none() => {
                    mode = Some(match value.as_str() {
                        "inspect" => "inspect",
                        "reference" => "reference",
                        "full" => "full",
                        _ => return Err("Unknown access mode"),
                    })
                }
                "--allow-tools" if allow.is_none() => {
                    let mut names = BTreeSet::new();
                    for name in value.split(',') {
                        if name.is_empty() || !names.insert(name) {
                            return Err("Empty or duplicate tool name");
                        }
                    }
                    allow = Some(names);
                }
                _ => return Err("Invalid or repeated permission option"),
            }
        }
        let mode = mode.unwrap_or("full");
        let mut tools: Vec<Value> = serde_json::from_str(TOOLS).expect("bundled tool registry");
        match mode {
            "inspect" => tools.retain_mut(inspect),
            "reference" => tools.clear(),
            _ => {}
        }
        let restricted = allow.is_some();
        if let Some(mut names) = allow {
            tools.retain(|t| names.remove(t["name"].as_str().unwrap_or_default()));
            if !names.is_empty() {
                return Err("Tool unknown or unavailable in this access mode");
            }
        }
        Ok(Self {
            mode,
            tools,
            restricted,
        })
    }
    pub fn summary(&self) -> Value {
        json!({"mode":self.mode,"allowList":self.restricted,"tools":self.tools.iter().map(|t|&t["name"]).collect::<Vec<_>>()})
    }
    pub fn validate(&self, name: &Value, args: &Value) -> Result<(), &'static str> {
        let Some(tool) = self.tools.iter().find(|t| t["name"] == *name) else {
            return Err("Unknown or unavailable tool");
        };
        if !valid_args(&tool["inputSchema"], args) {
            return Err("Invalid arguments");
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::mcp::dispatch;
    fn parse(s: &str) -> Result<Access, &'static str> {
        Access::parse(&s.split_whitespace().map(str::to_owned).collect::<Vec<_>>())
    }
    fn rejected(policy: &Access, name: &str, args: Value) {
        let r=dispatch(json!({"jsonrpc":"2.0","id":9,"method":"tools/call","params":{"name":name,"arguments":args}}),policy,|_|panic!("restricted call reached UI")).unwrap();
        assert_eq!(r["error"]["code"], -32602, "{name}");
    }
    #[test]
    fn permission_flags_fail_closed() {
        for s in [
            "--access",
            "--access write",
            "--access full --access inspect",
            "--access inspect --allow-tools apply",
            "--allow-tools unknown",
            "--allow-tools status,",
            "--allow-tools status,status",
            "--allow-tools sync --allow-tools sync",
            "--access reference --allow-tools status",
            "--allow status",
        ] {
            assert!(parse(s).is_err(), "{s}");
        }
        assert!(Access::parse(&["--allow-tools".to_owned(), String::new()]).is_err());
        let p = parse("--allow-tools knowledge,status --access inspect").unwrap();
        assert_eq!(
            p.summary(),
            json!({"mode":"inspect","allowList":true,"tools":["status","knowledge"]})
        );
        rejected(&p, "sync", json!({}));
        rejected(&p, "status", json!({"mode":"full"}));
        assert!(p.validate(&json!("status"), &json!({})).is_ok());
        assert!(parse("--access reference").unwrap().tools.is_empty());
    }
    #[test]
    fn inspect_denials_cover_registry_and_argument_variants() {
        let p = parse("--access inspect").unwrap();
        let original = parse("").unwrap();
        let blocked = [
            "select",
            "apply",
            "reboot",
            "settings",
            "navigate",
            "files",
            "history",
            "update",
            "compare_devices",
            "backup_apk",
            "presets",
            "wireless",
            "metadata",
            "view",
            "activity",
            "privacy_file",
            "inspect_archive",
            "archive_transfer",
            "install_apk",
            "jadx_setup",
            "dex_engines_setup",
            "decompile_dex",
            "dex_classes",
            "dex_methods",
            "dex_compare",
            "dex_references",
            "dex_sources",
            "dex_quality_report",
            "dex_search",
            "dex_export",
            "apk_certificates",
            "apk_resources",
            "safe_apply",
            "emergency_restore",
        ];
        assert_eq!(original.tools.len(), blocked.len() + p.tools.len());
        for name in blocked {
            assert!(original.tools.iter().any(|t| t["name"] == name));
            assert!(!p.tools.iter().any(|t| t["name"] == name));
            rejected(&p, name, json!({}));
        }
        for (name, args) in [
            (
                "recovery_kit",
                json!({"serial":"test","user":0,"packages":["org.app"],"snapshot":"s"}),
            ),
            ("policy", json!({"mode":"expert"})),
            ("knowledge_update", json!({"action":"check"})),
            ("knowledge_update", json!({"action":"reset"})),
            (
                "knowledge_update",
                json!({"action":"install","digest":"abc"}),
            ),
            ("scenario", json!({"select":true})),
            ("details", json!({"package":"org.app","note":"abc"})),
            (
                "reactivation_history",
                json!({"serial":"test","acknowledge":"abc"}),
            ),
            ("snapshot", json!({"serial":"test","action":"restore"})),
            ("rollback", json!({"action":"apply"})),
            ("performance", json!({"serial":"test","action":"record"})),
            (
                "restore_selected",
                json!({"serial":"test","user":0,"packages":["org.app"],"action":"apply"}),
            ),
            (
                "privacy_profile",
                json!({"serial":"test","user":0,"package":"org.app","preset":"camera","action":"rollback"}),
            ),
        ] {
            assert!(original.validate(&json!(name), &args).is_ok(), "{name}");
            rejected(&p, name, args);
        }
        let mut emitted = false;
        let result = dispatch(
            json!({"jsonrpc":"2.0","id":"a","method":"tools/call","params":{"name":"privacy_profile","arguments":{"serial":"test","user":0,"package":"org.app","preset":"camera","action":"preview"}}}),
            &p,
            |_| {
                emitted = true;
                true
            },
        );
        assert!(emitted && result.is_none());
    }
    #[test]
    fn malformed_cancel_cannot_interrupt_local_work() {
        let p = parse("--access inspect").unwrap();
        for id in [Value::Null, json!(false), json!([])] {
            assert!(dispatch(json!({"jsonrpc":"2.0","method":"notifications/cancelled","params":{"requestId":id}}),&p,|_|panic!()).is_none());
        }
    }
}
