use super::*;
use std::io::Read;

const FORMAT: &str = "sha256-v1";

pub fn root(dir: &Path, serial: &str, user: u32, package: &str) -> PathBuf {
    dir.join("apk")
        .join(hash(serial.as_bytes()))
        .join(user.to_string())
        .join(hash(package.as_bytes()))
}

fn check_target(d: &Scan, user: u32, p: &str) -> R<()> {
    if !valid(p)
        || !d
            .users
            .iter()
            .any(|u| u.id == Some(user) && u.issues.is_empty())
    {
        return Err("Profile or package".into());
    }
    Ok(())
}

fn generations(root: &Path) -> R<Vec<String>> {
    let mut ids = Vec::new();
    if !root.try_exists().map_err(err)? {
        return Ok(ids);
    }
    for entry in fs::read_dir(root).map_err(err)? {
        let entry = entry.map_err(err)?;
        let name = entry.file_name().to_string_lossy().to_string();
        if let Ok(n) = name.parse::<u128>()
            && n.to_string() == name
            && entry.file_type().map_err(err)?.is_dir()
        {
            ids.push(name);
        }
    }
    ids.sort_unstable_by(|a, b| b.len().cmp(&a.len()).then(b.cmp(a)));
    Ok(ids)
}

fn regular(path: &Path) -> R<fs::File> {
    if !fs::symlink_metadata(path).map_err(err)?.is_file() {
        return Err("Expected regular archive file".into());
    }
    fs::File::open(path).map_err(err)
}

fn digest(item: &Value) -> R<&str> {
    item["sha256"]
        .as_str()
        .filter(|v| {
            v.len() == 64
                && v.bytes()
                    .all(|b| b.is_ascii_digit() || matches!(b, b'a'..=b'f'))
        })
        .ok_or("Invalid APK digest".into())
}

fn objects(root: &Path) -> R<PathBuf> {
    let obj = root.join("objects");
    if !fs::symlink_metadata(&obj).map_err(err)?.is_dir() {
        return Err("Invalid object directory".into());
    }
    Ok(obj)
}

fn check_copy(path: &Path, item: &Value, mut output: impl Write) -> R<()> {
    let mut f = regular(path)?;
    if item["bytes"] != f.metadata().map_err(err)?.len() {
        return Err("APK size mismatch".into());
    }
    let mut h = Sha256::new();
    let mut buf = vec![0; 128 * 1024];
    loop {
        if stopped() {
            return Err("cancelled".into());
        }
        let n = f.read(&mut buf).map_err(err)?;
        if n == 0 {
            break;
        }
        h.update(&buf[..n]);
        output.write_all(&buf[..n]).map_err(err)?;
    }
    if digest(item)? != format!("{:x}", h.finalize()) {
        return Err("APK checksum mismatch".into());
    }
    Ok(())
}

// The device lease serializes lookup and publication across app processes.
// A receipt is published with its generation, so even a lost RPC reply cannot
// leave an interval between committing the generation and recording its key.
pub(super) fn import_once(
    root: &Path,
    stage: &Path,
    result: &mut Value,
    transfer: &str,
) -> R<bool> {
    let p = result["package"].as_str().ok_or("Missing package")?;
    let user = result["profile"]
        .as_u64()
        .and_then(|n| u32::try_from(n).ok())
        .ok_or("Missing profile")?;
    for id in generations(root)? {
        if stopped() {
            return Err("cancelled".into());
        }
        let receipt = root.join(&id).join("import.sha256");
        if !receipt.try_exists().map_err(err)? {
            continue;
        }
        let mut stored = String::new();
        regular(&receipt)?
            .take(65)
            .read_to_string(&mut stored)
            .map_err(err)?;
        if stored.len() != 64 || !stored.bytes().all(|c| c.is_ascii_hexdigit()) {
            return Err("Invalid import receipt".into());
        }
        if stored != transfer {
            continue;
        }
        let g = read(root, &id, user, p)?;
        if g.manifest["transferSha256"] != transfer
            || g.manifest.get("profileGeneration") != result.get("profileGeneration")
            || g.manifest["files"] != result["files"]
            || g.manifest["fingerprint"] != result["fingerprint"]
            || g.manifest["archiveId"] != id
        {
            return Err("Import receipt mismatch".into());
        }
        for (i, path) in g.parts.iter().enumerate() {
            check_copy(path, &g.manifest["files"][i], std::io::sink())?;
        }
        *result = g.manifest;
        result["reusedBytes"] = json!(g.bytes);
        return Ok(true);
    }
    result["transferSha256"] = json!(transfer);
    store(root, stage, result)?;
    Ok(false)
}

// Publish the manifest only after every immutable object has passed verification.
pub fn store(root: &Path, stage: &Path, result: &mut Value) -> R<()> {
    fs::create_dir_all(root.join("objects")).map_err(err)?;
    let obj = objects(root)?;
    // tempfile passes the path directly to MoveFileExW. Keep the extended
    // path prefix even if only the final digest name crosses MAX_PATH.
    #[cfg(windows)]
    let obj = fs::canonicalize(obj).map_err(err)?;
    let mut reused = 0u64;
    let files = result["files"]
        .as_array()
        .filter(|f| !f.is_empty())
        .ok_or("Empty archive")?;
    for (i, item) in files.iter().enumerate() {
        let path = obj.join(digest(item)?);
        if path.try_exists().map_err(err)? {
            check_copy(&path, item, std::io::sink())?;
            reused += item["bytes"].as_u64().ok_or("APK size")?;
        } else {
            let mut tmp = tempfile::NamedTempFile::new_in(&obj).map_err(err)?;
            check_copy(&stage.join(format!("{i}.apk")), item, &mut tmp)?;
            tmp.as_file().sync_all().map_err(err)?;
            tmp.persist_noclobber(path).map_err(err)?;
        }
    }
    let id = now().to_string();
    let dest = root.join(&id);
    if dest.try_exists().map_err(err)? {
        return Err("Archive ID already exists".into());
    }
    result["archiveId"] = json!(id);
    result["storage"] = json!(FORMAT);
    result["reusedBytes"] = json!(reused);
    let temp = tempfile::tempdir_in(root).map_err(err)?;
    save(
        &temp.path().join("manifest.json"),
        result.to_string().as_bytes(),
    )?;
    if let Some(key) = result["transferSha256"].as_str() {
        save(&temp.path().join("import.sha256"), key.as_bytes())?;
    }
    if stopped() {
        return Err("cancelled".into());
    }
    fs::rename(temp.path(), &dest).map_err(err)?;
    result["folder"] = json!(dest);
    Ok(())
}

struct Generation {
    manifest: Value,
    parts: Vec<PathBuf>,
    bytes: u64,
}

pub fn saved_generation(manifest: &Value) -> R<Option<u32>> {
    manifest
        .get("profileGeneration")
        .map(|v| {
            v.as_u64()
                .filter(|n| *n <= i32::MAX as u64)
                .map(|n| n as u32)
                .ok_or_else(|| "Invalid APK profile generation".into())
        })
        .transpose()
}

fn read(root: &Path, id: &str, user: u32, p: &str) -> R<Generation> {
    let folder = root.join(id);
    let f = regular(&folder.join("manifest.json"))?;
    if f.metadata().map_err(err)?.len() > 16 * 1024 * 1024 {
        return Err("Archive manifest too large".into());
    }
    let manifest: Value = serde_json::from_reader(std::io::BufReader::new(f)).map_err(err)?;
    saved_generation(&manifest)?;
    if manifest["profile"] != user || manifest["package"] != p {
        return Err("Wrong archive".into());
    }
    let obj = match manifest.get("storage") {
        None => None,
        Some(v) if v == FORMAT && manifest["archiveId"] == id => Some(objects(root)?),
        _ => return Err("Unknown archive format or ID".into()),
    };
    let files = manifest["files"]
        .as_array()
        .filter(|f| !f.is_empty())
        .ok_or("Empty archive")?;
    let mut parts = vec![];
    let mut bytes = 0u64;
    for (i, item) in files.iter().enumerate() {
        let sha = digest(item)?;
        let name = format!("{i}.apk");
        if item["name"] != name {
            return Err("Invalid APK sequence".into());
        }
        let path = if let Some(obj) = &obj {
            obj.join(sha)
        } else {
            folder.join(name)
        };
        let meta = fs::symlink_metadata(&path).map_err(err)?;
        if !meta.is_file() || meta.len() == 0 || item["bytes"] != meta.len() {
            return Err("Missing part or size mismatch".into());
        }
        bytes = bytes.checked_add(meta.len()).ok_or("APK size overflow")?;
        parts.push(path);
    }
    Ok(Generation {
        manifest,
        parts,
        bytes,
    })
}

fn same_build(d: &Scan, m: &Value) -> bool {
    d.props
        .get("ro.build.fingerprint")
        .is_some_and(|v| !matches!(v.as_str(), "" | "?" | "unknown") && m["fingerprint"] == *v)
}

pub fn list(dir: &Path, d: &Scan, user: u32, p: &str) -> R<Value> {
    check_target(d, user, p)?;
    let root = root(dir, &d.serial, user, p);
    let mut versions = vec![];
    for id in generations(&root)? {
        if stopped() {
            return Err("cancelled".into());
        }
        let row = match read(&root, &id, user, p) {
            Ok(g) => {
                let m = g.manifest;
                let code = m["metadata"]["package"]
                    .as_str()
                    .and_then(|line| line.split_once("versionCode='")?.1.split('\'').next());
                json!({"archiveId":id,"versionCode":code,"files":g.parts.len(),"bytes":g.bytes,"sameBuild":same_build(d,&m),"profileGeneration":m["profileGeneration"],"fingerprint":m["fingerprint"],"reusedBytes":m["reusedBytes"].as_u64().unwrap_or_default(),"legacy":m.get("storage").is_none(),"status":"unchecked"})
            }
            Err(error) => json!({"archiveId":id,"status":"invalid","error":error}),
        };
        versions.push(row);
    }
    Ok(json!({"mode":"archive_versions","package":p,"profile":user,"versions":versions}))
}

pub fn stage(
    dir: &Path,
    d: &Scan,
    user: u32,
    p: &str,
    id: Option<&str>,
    target: &Path,
) -> R<(Value, Value)> {
    check_target(d, user, p)?;
    let (folder, g) = copy_generation(dir, &d.serial, user, p, id, target)?;
    let id = folder
        .file_name()
        .and_then(|n| n.to_str())
        .ok_or("Archive ID")?;
    let meta = lab::metadata(&target.join("0.apk"))?;
    let identity = meta["package"]
        .as_str()
        .is_some_and(|v| v.starts_with(&format!("name='{p}' ")));
    let sdk = meta["sdk"].as_str().and_then(|v| v.parse::<u32>().ok());
    let report = json!({"archiveId":id,"package":p,"verifiedFiles":g.parts.len(),"sameBuild":same_build(d,&g.manifest),"packageMatches":identity,"minSdk":sdk,"sdkSupported":sdk.zip(d.sdk).map(|(min,s)|s>=min),"folder":folder});
    Ok((report, g.manifest))
}

pub(super) fn portable_stage(
    dir: &Path,
    serial: &str,
    user: u32,
    p: &str,
    id: &str,
    target: &Path,
) -> R<Value> {
    Ok(copy_generation(dir, serial, user, p, Some(id), target)?
        .1
        .manifest)
}
pub(super) fn require_space(target: &Path, bytes: u64) -> R<()> {
    let free = fs2::available_space(target).map_err(err)?;
    if free < bytes {
        return Err(format!(
            "Insufficient storage for APK staging (required {bytes}, available {free} bytes)"
        ));
    }
    Ok(())
}

fn copy_generation(
    dir: &Path,
    serial: &str,
    user: u32,
    p: &str,
    id: Option<&str>,
    target: &Path,
) -> R<(PathBuf, Generation)> {
    let root = root(dir, serial, user, p);
    let ids = generations(&root)?;
    let id = match id {
        Some(id) if ids.iter().any(|v| v == id) => id,
        Some(_) => return Err("Unknown archive ID".into()),
        None => ids.first().ok_or("Archive missing")?,
    };
    let g = read(&root, id, user, p)?;
    require_space(target, g.bytes)?;
    for (i, path) in g.parts.iter().enumerate() {
        let out = fs::File::create_new(target.join(format!("{i}.apk"))).map_err(err)?;
        check_copy(path, &g.manifest["files"][i], out)?;
    }
    Ok((root.join(id), g))
}
#[cfg(test)]
mod tests {
    use super::*;
    const P: &str = "com.test";
    fn fixture(stage: &Path, second: &[u8]) -> Value {
        let mut files = vec![];
        for (i, data) in [b"base".as_slice(), second].iter().enumerate() {
            let name = format!("{i}.apk");
            fs::write(stage.join(&name), data).unwrap();
            files.push(json!({"name":name,"sha256":hash(data),"bytes":data.len()}));
        }
        json!({"files":files,"package":P,"profile":0})
    }

    #[test]
    fn import_retry_rechecks_objects_and_finds_older_generation() {
        let dir = tempfile::tempdir().unwrap();
        let stage = dir.path();
        let root = stage.join("vault");
        let input = fixture(stage, b"part");
        let key = hash(b"first export");
        let mut first = input.clone();
        assert!(!import_once(&root, stage, &mut first, &key).unwrap());
        std::thread::sleep(std::time::Duration::from_millis(3));
        let mut second = input.clone();
        assert!(!import_once(&root, stage, &mut second, &hash(b"another export")).unwrap());
        assert_ne!(first["archiveId"], second["archiveId"]);
        let mut retry = input.clone();
        assert!(import_once(&root, stage, &mut retry, &key).unwrap());
        assert_eq!(first["archiveId"], retry["archiveId"]);
        assert_eq!(retry["reusedBytes"], 8);
        let mut wrong = input.clone();
        wrong["fingerprint"] = json!("different");
        assert!(import_once(&root, stage, &mut wrong, &key).is_err());
        let g = read(&root, first["archiveId"].as_str().unwrap(), 0, P).unwrap();
        fs::write(&g.parts[0], b"oops").unwrap();
        assert_eq!(
            import_once(&root, stage, &mut input.clone(), &key).unwrap_err(),
            "APK checksum mismatch"
        );
        fs::remove_file(&g.parts[0]).unwrap();
        assert!(import_once(&root, stage, &mut input.clone(), &key).is_err());
        assert_eq!(generations(&root).unwrap().len(), 2);
    }
    #[test]
    fn long_object_paths_are_supported() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("a".repeat(95)).join("b".repeat(95));
        fs::create_dir_all(&root).unwrap();
        let mut v = fixture(dir.path(), b"split");
        store(&root, dir.path(), &mut v).unwrap();
        let g = read(&root, v["archiveId"].as_str().unwrap(), 0, P).unwrap();
        assert!(g.parts[0].as_os_str().len() > 260);
        check_copy(&g.parts[0], &v["files"][0], std::io::sink()).unwrap();
    }
    #[test]
    fn shares_only_identical_parts_and_checks_content_before_reuse() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        let mut a = fixture(root, b"old");
        store(root, root, &mut a).unwrap();
        assert_eq!(a["reusedBytes"], 0);
        std::thread::sleep(std::time::Duration::from_millis(3));
        let mut b = fixture(root, b"new");
        store(root, root, &mut b).unwrap();
        assert_eq!(b["reusedBytes"], 4);
        assert_eq!(fs::read_dir(root.join("objects")).unwrap().count(), 3);
        assert_eq!(generations(root).unwrap().len(), 2);
        let older = read(root, a["archiveId"].as_str().unwrap(), 0, P).unwrap();
        let newer = read(root, b["archiveId"].as_str().unwrap(), 0, P).unwrap();
        assert_eq!(older.parts[0], newer.parts[0]);
        assert_ne!(older.parts[1], newer.parts[1]);
        fs::write(&newer.parts[1], b"bad").unwrap();
        let mut c = fixture(root, b"new");
        assert_eq!(
            store(root, root, &mut c).unwrap_err(),
            "APK checksum mismatch"
        );
        assert_eq!(generations(root).unwrap().len(), 2);
        check_copy(&older.parts[1], &a["files"][1], std::io::sink()).unwrap();
    }
    #[test]
    fn legacy_ids_are_numeric_scoped_and_invalid_versions_remain_visible() {
        let dir = tempfile::tempdir().unwrap();
        let mut d = Scan {
            serial: "emulator-test".into(),
            ..Default::default()
        };
        d.users.push(Profile {
            id: Some(0),
            ..Default::default()
        });
        let root = root(dir.path(), &d.serial, 0, P);
        for id in ["9", "10", "011", "tmp"] {
            let folder = root.join(id);
            fs::create_dir_all(&folder).unwrap();
            let mut manifest = fixture(&folder, b"split");
            if id == "10" {
                manifest["files"][0]["sha256"] = json!("../other");
            }
            save(
                &folder.join("manifest.json"),
                manifest.to_string().as_bytes(),
            )
            .unwrap();
        }
        assert_eq!(generations(&root).unwrap(), ["10", "9"]);
        let items = list(dir.path(), &d, 0, P).unwrap();
        assert_eq!(items["versions"][0]["status"], "invalid");
        assert_eq!(items["versions"][1]["legacy"], true);
        assert!(read(&root, "9", 1, P).is_err());
        assert!(read(&root, "9", 0, "other.pkg").is_err());
        assert!(stage(dir.path(), &d, 0, P, None, dir.path()).is_err());
        for id in ["", "../9", "011", "tmp", "11"] {
            assert_eq!(
                stage(dir.path(), &d, 0, P, Some(id), dir.path()).unwrap_err(),
                "Unknown archive ID"
            );
        }
        assert!(list(dir.path(), &d, 10, P).is_err());
    }

    #[test]
    #[ignore = "One disposable Api36, port 5584. Removes and restores Play Store for profile 0"]
    fn restore_split_generation() {
        const S: &str = "emulator-5584";
        const PKG: &str = "com.android.vending";
        assert_eq!(std::env::var("TRIM_SPLIT_AVD").as_deref(), Ok(S));
        let mut t = Adb {
            path: "adb".into(),
            cancelled: || false,
            report: |_: &str, _: u128, _: i32, _: usize, _: &str, _: &str| {},
        };
        let guard = |t: &mut _| {
            assert_eq!(
                devices(t).unwrap(),
                vec![(S.to_string(), "device".to_string())]
            );
            for (key, value) in [
                ("ro.kernel.qemu", "1"),
                ("ro.boot.qemu.avd_name", "Api36"),
                ("ro.build.version.sdk", "36"),
                ("sys.boot_completed", "1"),
            ] {
                assert_eq!(shell(t, S, &format!("getprop {key}")).unwrap(), value);
            }
        };
        guard(&mut t);
        let d = scan(&mut t, S).unwrap();
        assert_eq!(d.users.len(), 1);
        assert_eq!(d.users[0].rows[PKG], Status::Enabled);
        let temp = tempfile::tempdir().unwrap();
        let dir = temp.path();
        fs::create_dir(dir.join("logs")).unwrap();
        let first = lab::inspect(&mut t, &d, 0, PKG, dir, "backup_apk").unwrap();
        let second = lab::inspect(&mut t, &d, 0, PKG, dir, "backup_apk").unwrap();
        let id = first["archiveId"].as_str();
        let other = second["archiveId"].as_str();
        assert_ne!(id, other);
        assert_eq!(first["files"], second["files"]);
        let versions = list(dir, &d, 0, PKG).unwrap();
        let latest = &versions["versions"][0];
        assert_eq!(latest["archiveId"], second["archiveId"]);
        assert_eq!(latest["reusedBytes"], latest["bytes"]);
        assert!(latest["files"].as_u64().unwrap() > 1);
        println!("split generation {latest}");
        let verified = archive::verify(&mut t, dir, &d, 0, PKG, id, None).unwrap();
        let approval = verified["approvalDigest"].as_str();
        assert!(approval.is_some());
        for k in [
            "packageMatches",
            "sameBuild",
            "sdkSupported",
            "abiSupported",
        ] {
            assert_eq!(verified[k], true);
        }
        assert_eq!(
            archive::verify(&mut t, dir, &d, 0, PKG, other, approval).unwrap_err(),
            "Archive changed since confirmation"
        );
        assert_eq!(
            archive::verify(&mut t, dir, &d, 0, PKG, id, approval).unwrap_err(),
            "Access or compatibility"
        );
        guard::change(dir, S, "advanced").unwrap();
        guard(&mut t);
        assert_eq!(
            shell(&mut t, S, "pm uninstall -k --user 0 com.android.vending").unwrap(),
            "Success"
        );
        let removed = scan(&mut t, S).unwrap();
        assert_eq!(removed.users[0].rows[PKG], Status::Uninstalled);
        guard(&mut t);
        let report = archive::verify(&mut t, dir, &removed, 0, PKG, id, approval).unwrap();
        assert_eq!(report["archiveId"], first["archiveId"]);
        assert_eq!(report["verifiedInstalledFiles"], latest["files"]);
        let after = scan(&mut t, S).unwrap();
        assert_eq!(after.users[0].rows[PKG], Status::Enabled);
        let restored = lab::inspect(&mut t, &after, 0, PKG, dir, "backup_apk").unwrap();
        assert_eq!(first["files"], restored["files"]);
        println!(
            "Restored earlier generation, all {} hashes matched",
            latest["files"]
        );
    }
}
