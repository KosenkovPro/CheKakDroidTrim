use crate::{R, valid};
use serde_json::{Value, json};
use std::collections::BTreeSet;
pub fn saved_generation(snapshot: &Value, user: u32) -> R<u32> {
    let Some(ids) = snapshot["meta"].get("profileGenerations") else {
        // Only Android's system user has a fixed serial on legacy snapshots.
        return if user == 0 {
            Ok(0)
        } else {
            Err("Snapshot lacks profile identity".into())
        };
    };
    let ids = ids.as_object().ok_or("Snapshot lacks profile identity")?;
    ids.get(&user.to_string())
        .and_then(Value::as_u64)
        .filter(|v| *v <= i32::MAX as u64 && (*v == 0) == (user == 0))
        .filter(|v| ids.values().filter(|n| n.as_u64() == Some(*v)).count() == 1)
        .map(|v| v as u32)
        .ok_or_else(|| "Snapshot lacks profile identity".into())
}

pub fn validate_source<'a>(
    v: &'a Value,
    serial: &str,
    user: u32,
    packages: &[String],
) -> R<&'a str> {
    if v["device_id"] != serial
        || serial.is_empty()
        || serial.starts_with('-')
        || !serial
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b".:_-[]%".contains(&b))
    {
        return Err("Invalid recovery target".into());
    }
    let build = v["props"]["ro.build.fingerprint"]
        .as_str()
        .filter(|s| {
            !matches!(*s, "" | "?" | "unknown")
                && s.bytes()
                    .all(|b| b.is_ascii_graphic() && b != 39 && b != b'@')
        })
        .ok_or("Unsupported or missing build fingerprint")?;
    if v["users"]
        .as_array()
        .is_none_or(|rows| rows.iter().filter(|x| x["id"] == user).count() != 1)
    {
        return Err("Missing or ambiguous snapshot profile".into());
    }
    let profile = v["users"]
        .as_array()
        .and_then(|u| u.iter().find(|x| x["id"] == user))
        .ok_or("Profile absent from snapshot")?;
    if profile["issues"] != json!([]) {
        return Err("Incomplete saved profile".into());
    }
    let mut names = BTreeSet::new();
    if profile["packages"].as_array().is_some_and(|rows| {
        rows.iter()
            .filter_map(|x| x["name"].as_str())
            .any(|name| !names.insert(name))
    }) {
        return Err("Ambiguous snapshot package".into());
    }
    let enabled = profile["packages"]
        .as_array()
        .ok_or("Missing saved packages")?
        .iter()
        .filter(|p| p["state"] == "Enabled")
        .filter_map(|p| p["name"].as_str())
        .collect::<BTreeSet<_>>();
    let safe = v["meta"].get("safe");
    let mut seen = BTreeSet::new();
    if packages.is_empty()
        || packages.iter().any(|id| {
            !valid(id)
                || !seen.insert(id)
                || !enabled.contains(id.as_str())
                || safe.is_some_and(|s| {
                    s["user"] != user
                        || !s["packages"]
                            .as_array()
                            .is_some_and(|a| a.iter().any(|p| p == id))
                })
        })
    {
        return Err(
            "Choose distinct packages enabled in the snapshot and within its saved plan".into(),
        );
    }
    Ok(build)
}

pub fn valid_kit_id(kit_id: &str) -> bool {
    let Some((time, suffix)) = kit_id.strip_prefix("kit-").and_then(|s| s.split_once('-')) else {
        return false;
    };
    !time.is_empty()
        && time.len() <= 20
        && time.bytes().all(|b| b.is_ascii_digit())
        && suffix.len() == 6
        && suffix.bytes().all(|b| b.is_ascii_alphanumeric())
}

pub struct KitPlan {
    pub manifest: Value,
    pub files: Vec<(&'static str, String)>,
}
pub fn kit_plan(
    v: &Value,
    serial: &str,
    user: u32,
    id: &str,
    packages: &[String],
    [sh, ps, readme]: [&str; 3],
) -> R<KitPlan> {
    let mut files = Vec::new();
    let build = validate_source(v, serial, user, packages)?;
    let generation = saved_generation(v, user)?;
    let sdk = v["sdk"]
        .as_u64()
        .filter(|n| (1..=i32::MAX as u64).contains(n))
        .ok_or("Snapshot lacks Android SDK")?;
    for (name, template) in [("restore.sh", sh), ("restore.ps1", ps)] {
        let text = template
            .replace("\r\n", "\n")
            .replace("@SERIAL@", serial)
            .replace("@USER@", &user.to_string())
            .replace("@GENERATION@", &generation.to_string())
            .replace("@SDK@", &sdk.to_string())
            .replace("@BUILD@", build)
            .replace("@PACKAGES@", &packages.join(" "));
        files.push((name, text));
    }
    files.push(("README.md", readme.replace("\r\n", "\n")));
    let info = json!({"format":1,"serial":serial,"profile":user,"profileGeneration":generation,"sdk":sdk,"snapshot":id,"fingerprint":build,"packages":packages,"target":"Enabled"});
    files.push(("manifest.json", info.to_string()));
    Ok(KitPlan {
        manifest: info,
        files,
    })
}
#[test]
fn plan_requires_sdk_and_valid_identity() {
    assert!(valid_kit_id("kit-123-123456"));
    assert!(!valid_kit_id("../kit-1-123456"));
    assert!(!valid_kit_id("kit-1-a"));
    let mut v = json!({"device_id":"emulator-5584","props":{"ro.build.fingerprint":"lab/test"},"users":[{"id":0,"issues":[],"packages":[{"name":"org.demo","state":"Enabled"}]}]});
    let run = |s: &Value| {
        kit_plan(
            s,
            "emulator-5584",
            0,
            "a.json",
            &["org.demo".into()],
            ["@SERIAL@ @USER@ @PACKAGES@", "@SDK@", "a\r\n"],
        )
    };
    assert!(run(&v).is_err());
    v["sdk"] = json!(36);
    let kit = run(&v).unwrap();
    assert_eq!(kit.files[0].1, "emulator-5584 0 org.demo");
    assert_eq!(kit.files[2].1, "a\n");
    assert_eq!(kit.files[3].1, kit.manifest.to_string());
}
#[cfg(test)]
mod tests {
    use super::*;
    fn source() -> Value {
        json!({"device_id":"emulator-5584","props":{"ro.build.fingerprint":"test/device:16/build/release-keys"},"users":[{"id":0,"issues":[],"packages":[{"name":"app.a","state":"Enabled"},{"name":"app.b","state":"Disabled"},{"name":"app.c","state":"Enabled"}]}]})
    }

    #[test]
    fn ambiguous_rows_are_rejected() {
        for pointer in ["/users/0/packages", "/users"] {
            let mut v = source();
            let rows = v.pointer_mut(pointer).unwrap().as_array_mut().unwrap();
            rows.push(rows[0].clone());
            assert!(validate_source(&v, "emulator-5584", 0, &["app.a".into()]).is_err());
        }
    }
    #[test]
    fn legacy_snapshot_identity_is_limited_to_system_user() {
        let mut v = source();
        assert_eq!(saved_generation(&v, 0), Ok(0));
        assert!(saved_generation(&v, 10).is_err());
        v["meta"] = json!({"profileGenerations":{"10":42,"0":0}});
        assert_eq!(saved_generation(&v, 10), Ok(42));
        v["meta"]["profileGenerations"]["11"] = json!(42);
        assert!(saved_generation(&v, 10).is_err());
        assert_eq!(saved_generation(&v, 0), Ok(0));
        v["meta"]["profileGenerations"]["11"] = json!(43);
        for invalid in [
            Value::Null,
            json!("42"),
            json!(-1),
            json!(0),
            json!(2147483648u64),
        ] {
            v["meta"]["profileGenerations"]["10"] = invalid;
            assert!(saved_generation(&v, 10).is_err());
        }
    }
    #[test]
    fn restrict_to_snapshot_and_safe_scope() {
        let mut v = source();
        let check = |v: &Value, names: &[&str]| {
            validate_source(
                v,
                "emulator-5584",
                0,
                &names.iter().map(|s| s.to_string()).collect::<Vec<_>>(),
            )
            .is_ok()
        };
        assert!(check(&v, &["app.a", "app.c"]));
        for names in [
            vec![],
            vec!["app.b"],
            vec!["app.a", "app.a"],
            vec!["missing"],
        ] {
            assert!(!check(&v, &names))
        }
        v["meta"] = json!({"safe":{"user":0,"packages":["app.a"]}});
        assert!(check(&v, &["app.a"]));
        assert!(!check(&v, &["app.c"]));
        v["users"][0]["issues"] = json!(["denied"]);
        assert!(!check(&v, &["app.a"]));
    }
    #[test]
    fn reject_unsafe_script_values() {
        let mut v = source();
        let packages = ["app.a".to_owned()];
        for serial in ["-d", "a b", "a'", "a\nb", "$(cmd)"] {
            v["device_id"] = json!(serial);
            assert!(validate_source(&v, serial, 0, &packages).is_err());
        }
        let mut v = source();
        for build in ["unknown", "?", "a'", "a\nb", "@USER@"] {
            v["props"]["ro.build.fingerprint"] = json!(build);
            assert!(validate_source(&v, "emulator-5584", 0, &packages).is_err());
        }
        let mut v = source();
        v["users"][0]["packages"][0]["name"] = json!("a;exit");
        assert!(validate_source(&v, "emulator-5584", 0, &["a;exit".into()]).is_err());
    }
}
