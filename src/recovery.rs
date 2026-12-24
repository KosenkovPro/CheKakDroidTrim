use super::*;
use std::collections::BTreeSet;

const SH: &str = include_str!("recovery/restore.sh");
const PS: &str = include_str!("recovery/restore.ps1");
const README: &str = include_str!("recovery/README.md");

pub(super) fn saved_generation(snapshot: &Value, user: u32) -> R<u32> {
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
    kit(dir, serial, user, id, packages, None)
}

fn kit_metadata(path: &Path) -> R<fs::Metadata> {
    let meta = fs::symlink_metadata(path).map_err(err)?;
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        if meta.file_attributes() & 0x400 != 0 {
            return Err("Unexpected recovery reparse point".into());
        }
    }
    Ok(meta)
}

fn real_directory(path: &Path) -> R<()> {
    if !kit_metadata(path)?.is_dir() {
        return Err("Invalid recovery directory".into());
    }
    Ok(())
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

fn verify_files(root: &Path, kit_id: &str, contents: &[(&str, String)]) -> R<Value> {
    use std::io::Read;
    if !valid_kit_id(kit_id) {
        return Err("Invalid recovery kit ID".into());
    }
    real_directory(root)?;
    let folder = root.join(kit_id);
    real_directory(&folder)?;
    let mut names = BTreeSet::new();
    for entry in fs::read_dir(&folder).map_err(err)? {
        names.insert(entry.map_err(err)?.file_name());
        if names.len() > contents.len() {
            return Err("Unexpected recovery kit files".into());
        }
    }
    let mut mismatches = vec![];
    for (name, expected) in contents {
        if stopped() {
            return Err("cancelled".into());
        }
        if !names.remove(std::ffi::OsStr::new(name)) {
            mismatches.push(*name);
            continue;
        }
        let path = folder.join(name);
        let meta = kit_metadata(&path)?;
        if !meta.is_file() {
            return Err("Invalid recovery kit file".into());
        }
        let mut bytes = vec![];
        if meta.len() == expected.len() as u64 {
            fs::File::open(&path)
                .map_err(err)?
                .take(meta.len() + 1)
                .read_to_end(&mut bytes)
                .map_err(err)?;
        }
        if bytes != expected.as_bytes() {
            mismatches.push(*name);
        }
    }
    if !names.is_empty() {
        return Err("Unexpected recovery kit files".into());
    }
    Ok(json!({"matchesCurrent":mismatches.is_empty(),"mismatches":mismatches}))
}

pub fn kit(
    dir: &Path,
    serial: &str,
    user: u32,
    id: &str,
    packages: &[String],
    verify: Option<&str>,
) -> R<Value> {
    let v = load_snapshot(dir, serial, id)?;
    let build = validate_source(&v, serial, user, packages)?;
    let generation = saved_generation(&v, user)?;
    let sdk = v["sdk"]
        .as_u64()
        .filter(|n| (1..=i32::MAX as u64).contains(n))
        .ok_or("Snapshot lacks Android SDK")?;
    let root = dir.join("recovery");
    let mut files = json!({});
    let mut sums = String::new();
    let mut contents = vec![];
    let mut write = |name: &'static str, text: String| -> R<()> {
        if stopped() {
            return Err("cancelled".into());
        }
        let digest = hash(text.as_bytes());
        contents.push((name, text));
        sums.push_str(&format!("{digest}  {name}\n"));
        files[name] = json!(digest);
        Ok(())
    };
    for (name, template) in [("restore.sh", SH), ("restore.ps1", PS)] {
        let text = template
            .replace("\r\n", "\n")
            .replace("@SERIAL@", serial)
            .replace("@USER@", &user.to_string())
            .replace("@GENERATION@", &generation.to_string())
            .replace("@SDK@", &sdk.to_string())
            .replace("@BUILD@", build)
            .replace("@PACKAGES@", &packages.join(" "));
        write(name, text)?;
    }
    write("README.md", README.replace("\r\n", "\n"))?;
    let info = json!({"format":1,"serial":serial,"profile":user,"profileGeneration":generation,"sdk":sdk,"snapshot":id,"fingerprint":build,"packages":packages,"target":"Enabled"});
    write("manifest.json", info.to_string())?;
    contents.push(("SHA256SUMS", sums));
    if let Some(kit_id) = verify {
        let check = verify_files(&root, kit_id, &contents)?;
        return Ok(json!({"mode":"recovery_kit","kitId":kit_id,"manifest":info,
            "expectedSha256":files,"verification":check}));
    }
    fs::create_dir_all(&root).map_err(err)?;
    real_directory(&root)?;
    let tmp = tempfile::Builder::new()
        .prefix("staging-")
        .rand_bytes(6)
        .tempdir_in(&root)
        .map_err(err)?;
    for (name, text) in contents {
        if stopped() {
            return Err("cancelled".into());
        }
        let path = tmp.path().join(name);
        save(&path, text.as_bytes())?;
        if fs::read(&path).map_err(err)? != text.as_bytes() {
            return Err("Recovery kit verification failed".into());
        }
    }
    let suffix = tmp
        .path()
        .file_name()
        .and_then(|s| s.to_str())
        .and_then(|s| s.strip_prefix("staging-"))
        .ok_or("Invalid folder")?;
    let kit_id = format!("kit-{}-{suffix}", now());
    let folder = root.join(&kit_id);
    if stopped() {
        return Err("cancelled".into());
    }
    fs::rename(tmp.path(), &folder).map_err(err)?;
    Ok(json!({"mode":"recovery_kit","kitId":kit_id,"folder":folder,"manifest":info,"sha256":files}))
}

#[cfg(test)]
mod tests {
    use super::*;
    fn source() -> Value {
        json!({"device_id":"emulator-5584","props":{"ro.build.fingerprint":"test/device:16/build/release-keys"},"users":[{"id":0,"issues":[],"packages":[{"name":"app.a","state":"Enabled"},{"name":"app.b","state":"Disabled"},{"name":"app.c","state":"Enabled"}]}]})
    }
    #[test]
    fn verify_against_snapshot_not_local_checksums() {
        let tmp = tempfile::tempdir().unwrap();
        let dir = tmp.path();
        let serial = "emulator-5584";
        let backup = dir.join("backups").join(hash(serial.as_bytes()));
        fs::create_dir_all(&backup).unwrap();
        let mut v = source();
        v["sdk"] = json!(36);
        fs::write(backup.join("saved.json"), v.to_string()).unwrap();
        let names = ["app.a".to_owned(), "app.c".to_owned()];
        let verify = |kit_id| kit(dir, serial, 0, "saved.json", &names, Some(kit_id));
        assert!(verify("kit-123-123456").is_err());
        assert!(!dir.join("recovery").exists());
        let generated = create(dir, serial, 0, "saved.json", &names).unwrap();
        let id = generated["kitId"].as_str().unwrap();
        let folder = Path::new(generated["folder"].as_str().unwrap());
        let result = verify(id).unwrap();
        assert_eq!(result["verification"]["matchesCurrent"], true);
        assert_eq!(result["expectedSha256"], generated["sha256"]);
        for invalid in [
            "",
            "../kit-123-123456",
            "kit-1-../abc",
            "kit-1-abc123/..",
            "kit-1-abc123:stream",
        ] {
            assert!(verify(invalid).is_err());
        }
        let wrong = kit(dir, serial, 0, "saved.json", &names[..1], Some(id)).unwrap();
        assert_eq!(wrong["verification"]["matchesCurrent"], false);
        for name in [
            "README.md",
            "restore.sh",
            "restore.ps1",
            "manifest.json",
            "SHA256SUMS",
        ] {
            let path = folder.join(name);
            let mut original = fs::read(&path).unwrap();
            original[0] ^= 1;
            fs::write(&path, &original).unwrap();
            assert_eq!(
                verify(id).unwrap()["verification"]["mismatches"],
                json!([name])
            );
            assert_eq!(fs::read(&path).unwrap(), original);
            fs::remove_file(&path).unwrap();
            assert_eq!(
                verify(id).unwrap()["verification"]["mismatches"],
                json!([name])
            );
            assert!(!path.exists());
            original[0] ^= 1;
            fs::write(&path, original).unwrap();
        }
        assert_eq!(fs::read_dir(dir.join("recovery")).unwrap().count(), 1);
        let script = folder.join("restore.sh");
        fs::remove_file(&script).unwrap();
        fs::create_dir(&script).unwrap();
        assert!(verify(id).is_err());
        fs::write(folder.join("extra"), b"extra").unwrap();
        assert!(verify(id).is_err());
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
