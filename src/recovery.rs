use super::*;
use std::collections::BTreeSet;

const SH: &str = include_str!("recovery/restore.sh");
const PS: &str = include_str!("recovery/restore.ps1");
const README: &str = include_str!("recovery/README.md");

fn validate_source<'a>(v: &'a Value, serial: &str, user: u32, packages: &[String]) -> R<&'a str> {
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
    let profile = v["users"]
        .as_array()
        .and_then(|u| u.iter().find(|x| x["id"] == user))
        .ok_or("Profile absent from snapshot")?;
    if profile["issues"] != json!([]) {
        return Err("Incomplete saved profile".into());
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

pub fn create(dir: &Path, serial: &str, user: u32, id: &str, packages: &[String]) -> R<Value> {
    let v = load_snapshot(dir, serial, id)?;
    let build = validate_source(&v, serial, user, packages)?;
    let root = dir.join("recovery");
    fs::create_dir_all(&root).map_err(err)?;
    let tmp = tempfile::Builder::new()
        .prefix("staging-")
        .tempdir_in(&root)
        .map_err(err)?;
    let mut files = json!({});
    let mut sums = String::new();
    let mut write = |name: &str, text: &str| -> R<()> {
        if stopped() {
            return Err("cancelled".into());
        }
        let bytes = text.as_bytes();
        save(&tmp.path().join(name), bytes)?;
        let digest = hash(bytes);
        if hash(&fs::read(tmp.path().join(name)).map_err(err)?) != digest {
            return Err("Recovery kit verification failed".into());
        }
        sums.push_str(&format!("{digest}  {name}\n"));
        files[name] = json!(digest);
        Ok(())
    };
    for (name, template) in [("restore.sh", SH), ("restore.ps1", PS)] {
        let text = template
            .replace("\r\n", "\n")
            .replace("@SERIAL@", serial)
            .replace("@USER@", &user.to_string())
            .replace("@BUILD@", build)
            .replace("@PACKAGES@", &packages.join(" "));
        write(name, &text)?;
    }
    write("README.md", &README.replace("\r\n", "\n"))?;
    let info = json!({"format":1,"serial":serial,"profile":user,"snapshot":id,"fingerprint":build,"packages":packages,"target":"Enabled"});
    write("manifest.json", &info.to_string())?;
    save(&tmp.path().join("SHA256SUMS"), sums.as_bytes())?;
    let suffix = tmp
        .path()
        .file_name()
        .and_then(|s| s.to_str())
        .and_then(|s| s.strip_prefix("staging-"))
        .ok_or("Invalid folder")?;
    let folder = root.join(format!("kit-{}-{suffix}", now()));
    if stopped() {
        return Err("cancelled".into());
    }
    fs::rename(tmp.path(), &folder).map_err(err)?;
    Ok(json!({"mode":"recovery_kit","folder":folder,"manifest":info,"sha256":files}))
}

#[cfg(test)]
mod tests {
    use super::*;
    fn source() -> Value {
        json!({"device_id":"emulator-5584","props":{"ro.build.fingerprint":"test/device:16/build/release-keys"},"users":[{"id":0,"issues":[],"packages":[{"name":"app.a","state":"Enabled"},{"name":"app.b","state":"Disabled"},{"name":"app.c","state":"Enabled"}]}]})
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
