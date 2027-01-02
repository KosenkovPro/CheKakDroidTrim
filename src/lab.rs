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
// Background reads never take the primary operation slot or reset STOP.
// Only fetch the base file for visible rows and reject stale identities.
#[tauri::command]
pub async fn preview_media(
    serial: String,
    user: u32,
    generation: u32,
    package: String,
) -> R<Value> {
    tauri::async_runtime::spawn_blocking(move || {
        static PREVIEW: Mutex<()> = Mutex::new(());
        let _slot = PREVIEW.try_lock().map_err(|_| "busy")?;
        if !valid(&package) || serial.is_empty() {
            return Err("Invalid target".into());
        }
        if aapt().is_err() {
            return Err("No AAPT".into());
        }
        let mut t = Adb {
            path: super::path(),
            cancelled: || BUSY.try_lock().is_err(),
            report: |_: &str, _: u128, _: i32, _: usize, _: &str, _: &str| {},
        };
        let base = |t: &mut _| -> R<String> {
            if identity::generations(t, &serial)?.get(&user) != Some(&generation) {
                return Err("Android profile was replaced".into());
            }
            apk_paths(t, &serial, user, &package)?
                .into_iter()
                .next()
                .ok_or("Missing base".into())
        };
        let remote = base(&mut t)?;
        let size = shell(&mut t, &serial, &format!("stat -c %s {remote}"))?
            .parse::<u64>()
            .map_err(err)?;
        if !(1..=64 * 1024 * 1024).contains(&size) {
            return Err("Preview size limit".into());
        }
        let tmp = tempfile::tempdir().map_err(err)?;
        let local = tmp.path().join("base.apk");
        t.run(&[
            "-s",
            &serial,
            "pull",
            &remote,
            local.to_str().ok_or("path")?,
        ])?;
        if local.metadata().map_err(err)?.len() != size || base(&mut t)? != remote {
            return Err("APK changed".into());
        }
        let data = metadata(&local)?;
        if !data["package"]
            .as_str()
            .is_some_and(|s| s.starts_with(&format!("name='{package}' ")))
        {
            return Err("Unexpected package".into());
        }
        Ok(data)
    })
    .await
    .map_err(err)?
}
pub(super) fn metadata(path: &Path) -> R<Value> {
    let mut cmd = std::process::Command::new(aapt()?);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x08000000);
    }
    let mut child = cmd
        .args(["dump", "badging"])
        .arg(path)
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::null())
        .spawn()
        .map_err(err)?;
    let stdout = child.stdout.take().ok_or("Missing badging output")?;
    let reader = std::thread::spawn(move || {
        let mut bytes = Vec::new();
        stdout
            .take(4 * 1024 * 1024 + 1)
            .read_to_end(&mut bytes)
            .map(|_| bytes)
    });
    let started = std::time::Instant::now();
    let status = loop {
        if let Some(status) = child.try_wait().map_err(err)? {
            break status;
        }
        if started.elapsed().as_secs() >= 12 {
            let _ = child.kill();
            let _ = child.wait();
            return Err("Metadata timeout".into());
        }
        std::thread::sleep(std::time::Duration::from_millis(20));
    };
    let bytes = reader.join().map_err(|_| "Metadata reader")?.map_err(err)?;
    if !status.success() || bytes.len() > 4 * 1024 * 1024 {
        return Err("badging".into());
    }
    let b = String::from_utf8_lossy(&bytes);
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
    symbols: Option<&mut dex::Symbols>,
) -> R<Value> {
    inspect_inner(t, d, user, p, dir, op, Inspection::Analyze(symbols))
}

enum Inspection<'a> {
    Analyze(Option<&'a mut dex::Symbols>),
    Backup(u32),
}

pub fn backup(
    t: &mut impl Transport,
    d: &Scan,
    user: u32,
    p: &str,
    dir: &Path,
    generation: u32,
) -> R<Value> {
    inspect_inner(
        t,
        d,
        user,
        p,
        dir,
        "backup_apk",
        Inspection::Backup(generation),
    )
}

fn inspect_inner(
    t: &mut impl Transport,
    d: &Scan,
    user: u32,
    p: &str,
    dir: &Path,
    op: &str,
    inspection: Inspection<'_>,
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
    let manifests =
        view.is_some() || matches!(op, "apk_manifest" | "apk_components" | "privacy_report");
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
    let root = vault::root(dir, s, user, p);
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
        if op == "privacy_report" {
            let privacy = privacy::inspect(t, s, temp.path(), p, user, &report)?;
            if apk_paths(t, s, user, p)? != paths {
                return Err("APK set changed during privacy check".into());
            }
            return Ok(privacy);
        }
        if let Inspection::Analyze(Some(index)) = inspection {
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
        if apk_paths(t, s, user, p)? != paths {
            return Err("APK set changed during backup".into());
        }
        if let Inspection::Backup(expected) = inspection {
            check_backup_target(t, d, user, expected)
                .map_err(|e| format!("Cannot recheck backup target: {e}"))?;
            result["profileGeneration"] = json!(expected);
        }
        vault::store(&root, temp.path(), &mut result)?;
    }
    Ok(result)
}

fn check_backup_target(t: &mut impl Transport, d: &Scan, user: u32, expected: u32) -> R<()> {
    let fingerprint = shell(t, &d.serial, "getprop ro.build.fingerprint")?;
    if firmware::readable(&fingerprint).is_none()
        || d.props.get("ro.build.fingerprint") != Some(&fingerprint)
    {
        return Err("Firmware changed".into());
    }
    if d.current.is_none()
        || shell(t, &d.serial, "am get-current-user")?
            .parse::<u32>()
            .ok()
            != d.current
    {
        return Err("Active user changed or unavailable".into());
    }
    if identity::generations(t, &d.serial)?.get(&user) != Some(&expected) {
        return Err("Android profile was replaced".into());
    }
    if stopped() {
        return Err("cancelled".into());
    }
    Ok(())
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
    let mut seen = std::collections::BTreeSet::new();
    let paths: Vec<_> = paths
        .lines()
        .filter(|l| !l.trim().is_empty())
        .map(|l| {
            l.strip_prefix("package:")
                .ok_or("Malformed APK path response")
        })
        .collect::<Result<_, _>>()?;
    if paths.is_empty() || paths.iter().any(|x| !valid_apk_path(x) || !seen.insert(*x)) {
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
// A failed sync stream can leave adbd offline briefly. Probe only the same
// serial and file; never restart the ADB server or repeat a mutation.
fn retry_digest(t: &mut impl Transport, s: &str, remote: &str) -> R<String> {
    let command = format!("sha256sum {remote}");
    let mut offline = false;
    let mut last = String::new();
    for delay in [0, 150, 400, 900, 1500, 2000] {
        for _ in 0..delay / 50 {
            if stopped() {
                return Err("cancelled".into());
            }
            std::thread::sleep(std::time::Duration::from_millis(50));
        }
        if stopped() {
            return Err("cancelled".into());
        }
        match shell(t, s, &command) {
            Err(e) if e == "offline" => {
                offline = true;
                last = e;
            }
            // ADB 37 may briefly drop an offline AVD from its device list.
            // An initial missing file/device is not evidence of this transition.
            Err(e) if offline && s.starts_with("emulator-") && e == "not found" => last = e,
            Err(e) => return Err(e),
            Ok(output) => {
                let digest = output.split_whitespace().next().unwrap_or_default();
                if digest.len() != 64 || !digest.bytes().all(|c| c.is_ascii_hexdigit()) {
                    return Err("Invalid APK retry checksum".into());
                }
                return Ok(digest.to_ascii_lowercase());
            }
        }
    }
    Err(last)
}
pub(super) fn copy_apk(t: &mut impl Transport, s: &str, remote: &str, path: &Path) -> R<()> {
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
            if !matches!(e.as_str(), "exit 1" | "offline") || stopped() {
                return Err(e);
            }
            // Some ADB transfers terminate after writing only a prefix. Never
            // accept a retry unless the shell independently confirms its hash.
            let expected = retry_digest(t, s, remote)?;
            if stopped() {
                return Err("cancelled".into());
            }
            fs::File::create(path).map_err(err)?;
            t.run(&args)?;
            let mut h = Sha256::new();
            let size =
                std::io::copy(&mut fs::File::open(path).map_err(err)?, &mut h).map_err(err)?;
            if size == 0 || expected != format!("{:x}", h.finalize()) {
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
    fn backup_checks_live_identity_before_publication() {
        struct Target(&'static str, &'static str, &'static str);
        impl Transport for Target {
            fn run(&mut self, a: &[&str]) -> R<String> {
                Ok(match a[3..].join(" ").as_str() {
                    "getprop ro.build.fingerprint" => self.0,
                    "am get-current-user" => self.1,
                    "dumpsys user | grep 'UserInfo.*serialNo='" => self.2,
                    other => panic!("{other}"),
                }
                .into())
            }
        }
        let d = Scan {
            current: Some(0),
            serial: "sim".into(),
            props: [("ro.build.fingerprint".into(), "lab".into())].into(),
            ..Default::default()
        };
        let ids = "UserInfo{0:Owner:13} serialNo=0
UserInfo{10:Lab:10} serialNo=12";
        let mut t = Target("lab", "0", ids);
        check_backup_target(&mut t, &d, 10, 12).unwrap();
        for mut t in [
            Target("other", "0", ids),
            Target("lab", "10", ids),
            Target("lab", "0", "UserInfo{10:Lab:10} serialNo=13"),
            Target("lab", "0", ""),
        ] {
            assert!(check_backup_target(&mut t, &d, 10, 12).is_err());
        }
    }

    #[test]
    #[ignore = "TRIM_PULL_AVD=emulator-5584, isolated Api36, read only"]
    fn avd_pull_after_interrupted_sync() {
        const SERIAL: &str = "emulator-5584";
        assert_eq!(std::env::var("TRIM_PULL_AVD").as_deref(), Ok(SERIAL));
        let mut adb = Adb {
            path: "adb".into(),
            cancelled: || false,
            report: |_: &str, _: u128, _: i32, _: usize, _: &str, _: &str| {},
        };
        assert_eq!(
            devices(&mut adb).unwrap(),
            vec![(SERIAL.into(), "device".into())]
        );
        for (key, value) in [
            ("ro.kernel.qemu", "1"),
            ("ro.boot.qemu.avd_name", "Api36"),
            ("ro.build.version.sdk", "36"),
            ("sys.boot_completed", "1"),
        ] {
            assert_eq!(
                shell(&mut adb, SERIAL, &format!("getprop {key}"))
                    .unwrap()
                    .trim(),
                value
            );
        }
        let paths = apk_paths(&mut adb, SERIAL, 0, "com.android.egg").unwrap();
        assert_eq!(paths.len(), 1);
        let remote = &paths[0];
        let digest = shell(&mut adb, SERIAL, &format!("sha256sum {remote}")).unwrap();
        let expected = digest.split_whitespace().next().unwrap();
        let tmp = tempfile::tempdir().unwrap();
        let path = tmp.path().join("read.apk");
        struct Interrupted<T> {
            inner: T,
            calls: usize,
        }
        impl<T: Transport> Transport for Interrupted<T> {
            fn run(&mut self, a: &[&str]) -> R<String> {
                assert_eq!(&a[..2], ["-s", SERIAL]);
                self.calls += 1;
                match self.calls {
                    1 => {
                        assert_eq!(a[2], "pull");
                        self.inner.run(a)?;
                        // Model an incomplete local file and an unavailable first probe.
                        fs::OpenOptions::new()
                            .write(true)
                            .open(a[4])
                            .unwrap()
                            .set_len(4096)
                            .unwrap();
                        Err("exit 1".into())
                    }
                    2 => {
                        assert_eq!(a[3], "sha256sum");
                        Err("offline".into())
                    }
                    3 | 4 => self.inner.run(a),
                    _ => panic!("unexpected repeat"),
                }
            }
        }
        let mut link = Interrupted {
            inner: adb,
            calls: 0,
        };
        copy_apk(&mut link, SERIAL, remote, &path).unwrap();
        assert_eq!(link.calls, 4);
        assert_eq!(hash(&fs::read(&path).unwrap()), expected);
        for _ in 0..10 {
            copy_apk(&mut link.inner, SERIAL, remote, &path).unwrap();
            assert_eq!(hash(&fs::read(&path).unwrap()), expected);
        }
    }

    #[test]
    fn interrupted_sync_retries_only_verified_reads() {
        struct Loss {
            pulls: usize,
            probes: usize,
            status: &'static str,
        }
        impl Transport for Loss {
            fn run(&mut self, a: &[&str]) -> R<String> {
                assert_eq!(&a[..2], ["-s", "emulator-test"]);
                if a[2] == "pull" {
                    assert_eq!(a[3], "/system/base.apk");
                    self.pulls += 1;
                    if self.pulls == 1 {
                        return Err("offline".into());
                    }
                    assert_eq!(self.pulls, 2);
                    fs::write(a[4], b"complete").unwrap();
                    return Ok(String::new());
                }
                assert_eq!(&a[2..], ["shell", "sha256sum", "/system/base.apk"]);
                self.probes += 1;
                match self.status {
                    "recover" if self.probes <= 2 => Err("offline".into()),
                    "recover" if self.probes == 3 => Err("not found".into()),
                    "recover" => Ok(format!("{}  /system/base.apk", hash(b"complete"))),
                    "invalid" => Ok("bad  /system/base.apk".into()),
                    other => Err(other.into()),
                }
            }
        }
        let dir = tempfile::tempdir().unwrap();
        for (status, probes) in [
            ("recover", 4),
            ("offline", 6),
            ("not found", 1),
            ("invalid", 1),
            ("denied", 1),
            ("cancelled", 1),
        ] {
            let mut t = Loss {
                pulls: 0,
                probes: 0,
                status,
            };
            let result = copy_apk(
                &mut t,
                "emulator-test",
                "/system/base.apk",
                &dir.path().join(status),
            );
            assert_eq!(result.is_ok(), status == "recover");
            assert_eq!(t.probes, probes);
            assert_eq!(t.pulls, if status == "recover" { 2 } else { 1 });
        }
    }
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

#[test]
fn wireless_arguments_never_escape_transport() {
    #[derive(Default)]
    struct Recording(Vec<Vec<String>>);
    impl Transport for Recording {
        fn run(&mut self, a: &[&str]) -> R<String> {
            self.0.push(a.iter().map(|s| s.to_string()).collect());
            Ok("ok".into())
        }
    }
    let mut t = Recording::default();
    let ep = "127.0.0.1:5584";
    for (op, addr, pin) in [
        ("connect", "bad", ""),
        ("connect", "127.0.0.1:0", ""),
        ("pair", ep, "12345"),
        ("pair", ep, "12345a"),
        ("shell", ep, ""),
    ] {
        assert!(wireless(&mut t, op, addr, pin).is_err());
    }
    assert!(t.0.is_empty());
    for op in ["discover", "connect", "pair", "disconnect"] {
        assert_eq!(wireless(&mut t, op, ep, "012345").unwrap(), "ok");
    }
    assert_eq!(
        t.0,
        vec![
            vec!["mdns", "services"],
            vec!["connect", ep],
            vec!["pair", ep, "012345"],
            vec!["disconnect", ep]
        ]
    );
}
