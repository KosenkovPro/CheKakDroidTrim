use super::*;
use base64::{Engine, engine::general_purpose::STANDARD};
use std::io::Read;
pub fn wireless(t: &mut impl Transport, op: &str, addr: &str, pin: &str) -> R<Value> {
    if op == "discover" {
        return t.run(&["mdns", "services"]).map(Value::String);
    }
    let ep = addr
        .parse::<std::net::SocketAddr>()
        .map_err(|_| "IP:port")?;
    if ep.port() == 0 {
        return Err("port".into());
    }
    match op {
        "connect" | "disconnect" => t.run(&[op, addr]),
        "pair" if pin.len() == 6 && pin.bytes().all(|b| b.is_ascii_digit()) => {
            t.run(&["pair", addr, pin])
        }
        _ => Err("wireless action / PIN".into()),
    }
    .map(Value::String)
}
pub fn aapt() -> R<PathBuf> {
    let sdk = std::env::var_os("ANDROID_HOME")
        .or_else(|| std::env::var_os("ANDROID_SDK_ROOT"))
        .map(PathBuf::from)
        .or_else(|| {
            std::env::var_os("LOCALAPPDATA")
                .map(|x| PathBuf::from(x).join("Android/Sdk"))
                .filter(|p| p.join("build-tools").is_dir())
        })
        .or_else(|| {
            Path::new(&super::path())
                .parent()?
                .parent()
                .map(PathBuf::from)
        })
        .ok_or("Android SDK")?;
    let mut tools: Vec<_> = fs::read_dir(sdk.join("build-tools"))
        .map_err(err)?
        .flatten()
        .map(|x| {
            x.path()
                .join(if cfg!(windows) { "aapt.exe" } else { "aapt" })
        })
        .filter(|x| x.is_file())
        .collect();
    tools.sort();
    tools.pop().ok_or("aapt".into())
}
fn metadata(path: &Path) -> R<Value> {
    let mut cmd = std::process::Command::new(aapt()?);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x08000000);
    }
    let out = cmd
        .args(["dump", "badging"])
        .arg(path)
        .output()
        .map_err(err)?;
    if !out.status.success() {
        return Err("badging".into());
    }
    let b = String::from_utf8_lossy(&out.stdout);
    let label = |key: &str| {
        b.lines()
            .find_map(|l| l.strip_prefix(key))
            .map(|l| l.trim_matches('\''))
    };
    let mut z = zip::ZipArchive::new(fs::File::open(path).map_err(err)?).map_err(err)?;
    let mut icon = None;
    for name in b
        .lines()
        .filter(|l| l.starts_with("application-icon-"))
        .filter_map(|l| l.split('\'').nth(1))
        .filter(|n| n.ends_with(".png"))
    {
        if let Ok(f) = z.by_name(name)
            && f.size() < 200000
        {
            let mut bytes = Vec::new();
            f.take(200000).read_to_end(&mut bytes).map_err(err)?;
            if bytes.starts_with(b"\x89PNG") {
                icon = Some(format!("data:image/png;base64,{}", STANDARD.encode(bytes)))
            }
        }
    }
    let layers = if icon.is_none() {
        b.lines()
            .filter(|l| l.starts_with("application-icon-"))
            .filter_map(|l| l.split('\'').nth(1))
            .find(|n| n.ends_with(".xml"))
            .and_then(|n| adaptive(path, n).ok())
    } else {
        None
    };
    Ok(
        json!({"layers":layers,"label":label("application-label:"),"ru":label("application-label-ru:"),"icon":icon,"package":label("package: "),"sdk":label("sdkVersion:")}),
    )
}
pub fn inspect(
    t: &mut impl Transport,
    d: &Scan,
    user: u32,
    p: &str,
    dir: &Path,
    op: &str,
) -> R<Value> {
    inspect_indexed(t, d, user, p, dir, op, None)
}
pub fn inspect_indexed(
    t: &mut impl Transport,
    d: &Scan,
    user: u32,
    p: &str,
    dir: &Path,
    op: &str,
    mut symbols: Option<&mut dex::Symbols>,
) -> R<Value> {
    if !valid(p)
        || !d
            .users
            .iter()
            .any(|u| u.id == Some(user) && u.issues.is_empty() && u.rows.contains_key(p))
    {
        return Err("Unknown target".into());
    }
    let s = &d.serial;
    let view = op.strip_prefix("apk_view:");
    let manifests = view.is_some() || matches!(op, "apk_manifest" | "apk_components");
    let dump = if manifests {
        String::new()
    } else {
        shell(t, s, &format!("dumpsys package {p}"))?
    };
    let mut profile = true;
    let mut details = vec![];
    for line in dump.lines().map(str::trim) {
        if let Some(id) = line
            .strip_prefix("User ")
            .and_then(|v| v.split(':').next()?.parse::<u32>().ok())
        {
            profile = id == user
        }
        if profile
            && [
                "versionName=",
                "versionCode=",
                "installerPackageName=",
                "targetSdk=",
                "usesLibraries",
                "android.permission.",
                "grantedPermissions",
                "flags=",
                "usesLibraryFiles:",
                "primaryCpuAbi=",
            ]
            .iter()
            .any(|k| line.starts_with(k))
        {
            details.push(line)
        }
    }
    let mut result = json!({"package":p,"profile":user,"details":details,"libraryHints":(["com.google.firebase.analytics","com.google.android.gms.ads","com.facebook.appevents","com.appsflyer","com.adjust.sdk","com.yandex.metrica"].into_iter().filter(|x|dump.contains(x)).collect::<Vec<_>>())});
    if op == "permissions" {
        return Ok(result);
    }
    let paths = apk_paths(t, s, user, p)?;
    let root = dir
        .join("apk")
        .join(hash(s.as_bytes()))
        .join(user.to_string())
        .join(hash(p.as_bytes()));
    fs::create_dir_all(&root).map_err(err)?;
    let temp = tempfile::tempdir_in(&root).map_err(err)?;
    let mut files = vec![];
    let mut analysis = vec![];
    let mut reclaimable = 0u64;
    for (i, remote) in paths.iter().enumerate() {
        let path = temp.path().join(format!("{i}.apk"));
        copy_apk(t, s, remote, &path)?;
        let mut f = fs::File::open(&path).map_err(err)?;
        let mut h = Sha256::new();
        let size = std::io::copy(&mut f, &mut h).map_err(err)?;
        if size == 0 {
            return Err("Empty APK".into());
        }
        files.push(
            json!({"name":format!("{i}.apk"),"bytes":size,"sha256":format!("{:x}",h.finalize())}),
        );
        if op == "dex_scan" {
            analysis.push(archive::analyze(&path, true)?);
        }
        if remote.starts_with("/data/") {
            reclaimable += size
        }
        if i == 0 && !manifests {
            result["metadata"] = metadata(&path).unwrap_or_else(|e| json!({"error":e}))
        }
    }
    if manifests {
        if apk_paths(t, s, user, p)? != paths {
            return Err("APK set changed during inspection".into());
        }
        if let Some(request) = view {
            return apk_view::inspect(dir, temp.path(), files, s, user, p, request);
        }
        let n = files.len();
        let mut report = apk_manifest::inspect(temp.path(), files, p, user, op)?;
        if let Some(index) = symbols.take() {
            for i in 0..n {
                if stopped() {
                    return Err("cancelled".into());
                }
                if let Err(e) = archive::index_symbols(&temp.path().join(format!("{i}.apk")), index)
                {
                    report["dexIssue"] = json!(format!("Part {i}: {e}"));
                    break;
                }
            }
        }
        return Ok(report);
    }
    result["files"] = json!(files);
    result["analysis"] = json!(analysis);
    result["space"] = json!({"apkDataPartitionBytes":reclaimable,"guaranteedBytes":0,"profileOnly":true,"dataAndCacheBytes":null});
    result["fingerprint"] = json!(d.props.get("ro.build.fingerprint"));
    if let Some(mode) = op.strip_prefix("decompile:") {
        if apk_paths(t, s, user, p)? != paths {
            return Err("APK set changed during inspection".into());
        }
        return decompile::run(dir, temp.path(), d, user, p, &result, mode);
    }
    if op == "backup_apk" {
        let dest = root.join(now().to_string());
        save(
            &temp.path().join("manifest.json"),
            result.to_string().as_bytes(),
        )?;
        fs::rename(temp.path(), &dest).map_err(err)?;
        result["folder"] = json!(dest);
    }
    Ok(result)
}

/// Check the newest local archive without trusting file names from its manifest.
pub fn verify_archive(dir: &Path, d: &Scan, user: u32, p: &str) -> R<Value> {
    if !valid(p)
        || !d
            .users
            .iter()
            .any(|u| u.id == Some(user) && u.issues.is_empty())
    {
        return Err("Profile or package".into());
    }
    let root = dir
        .join("apk")
        .join(hash(d.serial.as_bytes()))
        .join(user.to_string())
        .join(hash(p.as_bytes()));
    let folder = fs::read_dir(root)
        .map_err(err)?
        .flatten()
        .filter(|e| {
            e.file_name().to_string_lossy().parse::<u128>().is_ok()
                && e.file_type().is_ok_and(|f| f.is_dir())
        })
        .map(|e| e.path())
        .max()
        .ok_or("Archive missing")?;
    let manifest: Value =
        serde_json::from_slice(&fs::read(folder.join("manifest.json")).map_err(err)?)
            .map_err(err)?;
    if manifest["profile"] != user || manifest["package"] != p {
        return Err("Wrong archive".into());
    }
    let files = manifest["files"]
        .as_array()
        .filter(|x| !x.is_empty())
        .ok_or("Empty archive")?;
    for (i, item) in files.iter().enumerate() {
        let mut f = fs::File::open(folder.join(format!("{i}.apk"))).map_err(err)?;
        let mut h = Sha256::new();
        let size = std::io::copy(&mut f, &mut h).map_err(err)?;
        if item["bytes"] != size || item["sha256"] != format!("{:x}", h.finalize()) {
            return Err("APK checksum mismatch".into());
        }
    }
    let meta = metadata(&folder.join("0.apk"))?;
    let identity = meta["package"]
        .as_str()
        .is_some_and(|v| v.starts_with(&format!("name='{p}' ")));
    let sdk = meta["sdk"].as_str().and_then(|v| v.parse::<u32>().ok());
    let build = d
        .props
        .get("ro.build.fingerprint")
        .is_some_and(|v| manifest["fingerprint"] == *v);
    Ok(
        json!({"package":p,"verifiedFiles":files.len(),"sameBuild":build,"packageMatches":identity,"minSdk":sdk,"sdkSupported":sdk.zip(d.sdk).map(|(min,s)|s>=min),"folder":folder}),
    )
}
fn adaptive(path: &Path, name: &str) -> R<Vec<String>> {
    let exe = aapt()?;
    let tree = |n: &str| archive::tool(&exe, &["dump", "xmltree"], path, &[n]);
    let doc = tree(name)?;
    if doc.contains("E: vector ") {
        return Ok(vec![doc]);
    }
    let resources = archive::tool(&exe, &["dump", "--values", "resources"], path, &[])?;
    let mut layers = vec![];
    for id in doc
        .lines()
        .filter(|x| x.contains("android:drawable"))
        .filter_map(|l| l.split_once("=@").map(|x| x.1.trim()))
        .take(2)
    {
        let mut iter = resources.lines();
        if iter.any(|l| l.trim().starts_with(&format!("resource {id} ")))
            && let Some(s) = iter.next()
        {
            if let Some(n) = s
                .split('"')
                .nth(1)
                .filter(|n| n.starts_with("res/") && n.ends_with(".xml"))
            {
                let v = tree(n)?;
                if v.len() < 500000 && v.contains("E: vector ") {
                    layers.push(v)
                }
            } else if s.contains("color") {
                layers.push(s.trim().to_string())
            }
        }
    }
    Ok(layers)
}

pub fn apk_paths(t: &mut impl Transport, s: &str, user: u32, p: &str) -> R<Vec<String>> {
    let paths = shell(t, s, &format!("pm path --user {user} {p}"))?;
    let paths: Vec<_> = paths
        .lines()
        .filter_map(|l| l.strip_prefix("package:"))
        .collect();
    if paths.is_empty() || paths.iter().any(|x| !valid_apk_path(x)) {
        return Err("APK path unavailable".into());
    }
    Ok(paths.into_iter().map(String::from).collect())
}

fn valid_apk_path(x: &str) -> bool {
    x.starts_with('/')
        && x.ends_with(".apk")
        && !x.contains("..")
        && x.bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"/._-+=~@".contains(&b))
}
fn copy_apk(t: &mut impl Transport, s: &str, remote: &str, path: &Path) -> R<()> {
    if !valid_apk_path(remote) {
        return Err("Invalid APK path".into());
    }
    // Small read-only vendor overlays can be visible to the Android shell
    // while adbd's file sync service cannot stat them.
    if remote.starts_with("/vendor/overlay/")
        && let Ok(size) = shell(t, s, &format!("stat -c %s {remote}"))
        && let Ok(size @ 1..=8_388_608) = size.parse::<usize>()
    {
        let digest = shell(t, s, &format!("sha256sum {remote}"))?;
        let data = shell(t, s, &format!("base64 {remote}"))?;
        let bytes = STANDARD
            .decode(data.split_ascii_whitespace().collect::<String>())
            .map_err(err)?;
        if bytes.len() != size || digest.split_whitespace().next() != Some(hash(&bytes).as_str()) {
            return Err("Overlay checksum or size mismatch".into());
        }
        fs::write(path, bytes).map_err(err)?;
    } else {
        let args = ["-s", s, "pull", remote, path.to_str().ok_or("path")?];
        if let Err(e) = t.run(&args) {
            if e != "exit 1" || stopped() {
                return Err(e);
            }
            // Some ADB transfers terminate after writing only a prefix. Never
            // accept a retry unless the shell independently confirms its hash.
            let expected = shell(t, s, &format!("sha256sum {remote}"))?;
            fs::File::create(path).map_err(err)?;
            t.run(&args)?;
            let mut h = Sha256::new();
            let size =
                std::io::copy(&mut fs::File::open(path).map_err(err)?, &mut h).map_err(err)?;
            if size == 0
                || expected.split_whitespace().next()
                    != Some(format!("{:x}", h.finalize()).as_str())
            {
                return Err("APK retry checksum mismatch".into());
            }
        }
    }
    Ok(())
}
#[cfg(test)]
mod apk_tests {
    use super::*;
    #[test]
    fn partial_pull_retries_once_and_checks_hash() {
        struct Partial {
            calls: usize,
            expected: String,
        }
        impl Transport for Partial {
            fn run(&mut self, a: &[&str]) -> R<String> {
                self.calls += 1;
                match self.calls {
                    1 => {
                        fs::write(a[4], b"partial transfer").unwrap();
                        Err("exit 1".into())
                    }
                    2 => {
                        assert_eq!(&a[3..], &["sha256sum", "/system/base.apk"]);
                        Ok(self.expected.clone())
                    }
                    3 => {
                        assert_eq!(fs::metadata(a[4]).unwrap().len(), 0);
                        fs::write(a[4], b"complete").unwrap();
                        Ok(String::new())
                    }
                    _ => panic!("too many attempts"),
                }
            }
        }
        let tmp = tempfile::tempdir().unwrap();
        for ok in [true, false] {
            let mut t = Partial {
                calls: 0,
                expected: hash(if ok { b"complete" } else { b"different" }),
            };
            assert_eq!(
                copy_apk(
                    &mut t,
                    "emulator-test",
                    "/system/base.apk",
                    &tmp.path().join("0.apk")
                )
                .is_ok(),
                ok
            );
            assert_eq!(t.calls, 3);
        }
    }

    #[test]
    fn apex_versions_and_unsafe_paths() {
        assert!(valid_apk_path(
            "/apex/com.android.nfc/app/Nfc@360527520/Nfc.apk"
        ));
        for p in [
            "/test/../other.apk",
            "/test/a;foo.apk",
            "/test/a b.apk",
            "/test/a$(x).apk",
            "relative.apk",
            "/test/a.apk\n",
        ] {
            assert!(!valid_apk_path(p));
        }
    }
    struct Overlay(bool);
    impl Transport for Overlay {
        fn run(&mut self, a: &[&str]) -> R<String> {
            Ok(match a[3] {
                "stat" => "3".into(),
                "sha256sum" => hash(b"abc"),
                "base64" => {
                    if self.0 {
                        "YWJj".into()
                    } else {
                        "YWJk".into()
                    }
                }
                x => panic!("{x}"),
            })
        }
    }
    #[test]
    fn overlay_bytes_require_checksum() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("test.apk");
        let p = "/vendor/overlay/Example.apk";
        assert!(copy_apk(&mut Overlay(false), "lab", p, &file).is_err());
        assert!(!file.exists());
        copy_apk(&mut Overlay(true), "lab", p, &file).unwrap();
        assert_eq!(fs::read(file).unwrap(), b"abc");
    }
}
