use super::*;
const REPO: &str = "KosenkovPro/CheKakDroidTrim";
pub(super) async fn get(url: &str, max: usize) -> R<Vec<u8>> {
    if !allowed(&reqwest::Url::parse(url).map_err(err)?) {
        return Err("source".into());
    }
    let mut r = reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::custom(|hop| {
            if hop.previous().len() >= 8 || !allowed(hop.url()) {
                hop.error("source")
            } else {
                hop.follow()
            }
        }))
        .https_only(true)
        .user_agent("CheKakDroidTrim")
        .timeout(std::time::Duration::from_secs(90))
        .build()
        .map_err(err)?
        .get(url)
        .send()
        .await
        .map_err(err)?
        .error_for_status()
        .map_err(err)?;
    let mut data = vec![];
    while let Some(chunk) = r.chunk().await.map_err(err)? {
        if data.len() + chunk.len() > max {
            return Err("size".into());
        }
        data.extend(chunk)
    }
    Ok(data)
}
#[tauri::command]
pub async fn update(
    app: AppHandle,
    kind: String,
    install: String,
    channel: Option<String>,
    locale: Option<String>,
    client_id: Option<Value>,
) -> R<Value> {
    let dir = root(&app)?;
    if kind == "dex_engines_status" {
        return Ok(decompile::engines::status(&dir));
    }
    if kind == "dex_engines" {
        return decompile::engines::setup(&dir).await;
    }
    if kind == "jadx" {
        return decompile::setup(&dir).await;
    }
    if kind != "app" {
        let url = match kind.as_str() {
            "NG" => {
                "https://raw.githubusercontent.com/Universal-Debloater-Alliance/universal-android-debloater-next-generation/main/resources/assets/uad_lists.json"
            }
            "UAD" => {
                "https://raw.githubusercontent.com/0x192/universal-android-debloater/main/resources/assets/uad_lists.json"
            }
            _ => return Err("source".into()),
        };
        return cache(&dir, &get(url, 32 << 20).await?, url);
    }
    let channel = channel.as_deref().unwrap_or("stable");
    let suffix = platform_for_update(locale.as_deref())?;
    let url = feed(channel)?;
    let v: Value = serde_json::from_slice(&get(&url, 12 << 20).await?).map_err(err)?;
    let Some(asset) = select(&v, channel, suffix, env!("CARGO_PKG_VERSION"))? else {
        return if install.is_empty() {
            Ok(Value::Null)
        } else {
            Err("Release unavailable".into())
        };
    };
    let plan = asset.plan(channel);
    if install.is_empty() {
        return Ok(plan);
    }
    if plan["digest"] != install {
        return Err("Release changed. Check again.".into());
    }
    let (bytes, bundles) = download(&asset).await?;
    let _guard = BUSY.try_lock().map_err(|_| "busy")?;
    let _lease = acquire_device(&dir)?;
    stage(
        &dir,
        &asset,
        &bytes,
        |p| attest(p, &bundles, asset.commit),
        launch,
    )?;
    if let Some(id) = client_id {
        mcp::exit_after_reply(id);
    } else {
        app.exit(0);
    }
    Ok(json!({"installerLaunched":true,"release":plan}))
}

fn allowed(url: &reqwest::Url) -> bool {
    url.scheme() == "https"
        && url.username().is_empty()
        && url.password().is_none()
        && url.port().is_none()
        && matches!(
            url.host_str(),
            Some(
                "github.com"
                    | "api.github.com"
                    | "raw.githubusercontent.com"
                    | "release-assets.githubusercontent.com"
                    | "objects.githubusercontent.com"
            )
        )
}
fn feed(channel: &str) -> R<String> {
    let tail = match channel {
        "stable" => "/latest",
        "preview" | "rollback" => "?per_page=100",
        _ => return Err("Unknown update channel".into()),
    };
    Ok(format!(
        "https://api.github.com/repos/{REPO}/releases{tail}"
    ))
}
fn stage(
    dir: &Path,
    asset: &Release<'_>,
    bytes: &[u8],
    verify: impl FnOnce(&Path) -> R<()>,
    open: impl FnOnce(&Path) -> R<()>,
) -> R<()> {
    if !verified(bytes, Some(asset.size), asset.digest) {
        return Err("SHA-256 / size".into());
    }
    let folder = tempfile::Builder::new()
        .prefix("release-")
        .tempdir_in(dir)
        .map_err(err)?;
    let p = folder.path().join(&asset.name);
    save(&p, bytes)?;
    verify(&p)?;
    let meta = fs::symlink_metadata(&p).map_err(err)?;
    if !meta.is_file()
        || meta.len() != asset.size
        || !verified(&fs::read(&p).map_err(err)?, Some(asset.size), asset.digest)
    {
        return Err("Installer changed after verification".into());
    }
    open(&p)?;
    // The OS may still need the file after the launcher returns.
    let _ = folder.keep();
    Ok(())
}
async fn download(asset: &Release<'_>) -> R<(Vec<u8>, Vec<u8>)> {
    let url = format!(
        "https://api.github.com/repos/{REPO}/attestations/sha256:{}",
        asset.digest
    );
    let bundles = bundle_lines(&get(&url, 8 << 20).await?)?;
    let bytes = get(&asset.url, asset.size as usize).await?;
    Ok((bytes, bundles))
}
fn bundle_lines(bytes: &[u8]) -> R<Vec<u8>> {
    let v: Value = serde_json::from_slice(bytes).map_err(err)?;
    let entries = v["attestations"]
        .as_array()
        .filter(|a| !a.is_empty())
        .ok_or("Missing GitHub attestation")?;
    let mut output = vec![];
    for item in entries {
        let bundle = item["bundle"]
            .as_object()
            .ok_or("Invalid GitHub attestation")?;
        serde_json::to_writer(&mut output, bundle).map_err(err)?;
        output.push(b'\n');
    }
    Ok(output)
}
fn attest(p: &Path, bundles: &[u8], commit: &str) -> R<()> {
    let mut tmp = tempfile::Builder::new()
        .suffix(".jsonl")
        .tempfile_in(p.parent().ok_or("path")?)
        .map_err(err)?;
    tmp.write_all(bundles).map_err(err)?;
    tmp.flush().map_err(err)?;
    let tmp = tmp.into_temp_path();
    let mut verify = std::process::Command::new("gh");
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        verify.creation_flags(0x08000000);
    }
    let child = verify
        .args(["attestation", "verify"])
        .arg(p)
        .arg("--bundle")
        .arg(&tmp)
        .args([
            "--repo",
            REPO,
            "--signer-workflow",
            "KosenkovPro/CheKakDroidTrim/.github/workflows/release.yml",
            "--source-ref",
            "refs/heads/main",
            "--source-digest",
            commit,
        ])
        .env("GH_PROMPT_DISABLED", "1")
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .spawn()
        .map_err(|_| "GitHub CLI unavailable")?;
    if !verify_exit(child, std::time::Duration::from_secs(120))? {
        return Err(
            "GitHub attestation verification failed. Check GitHub CLI availability or use GitHub Releases."
                .into(),
        );
    }
    Ok(())
}
fn verify_exit(mut child: std::process::Child, timeout: std::time::Duration) -> R<bool> {
    let start = std::time::Instant::now();
    loop {
        match child.try_wait() {
            Ok(Some(status)) => return Ok(status.success()),
            Ok(None) if start.elapsed() < timeout => {
                std::thread::sleep(std::time::Duration::from_millis(50));
            }
            result => {
                let _ = child.kill();
                let _ = child.wait();
                return Err(result
                    .err()
                    .map(err)
                    .unwrap_or_else(|| "GitHub attestation verification timed out".into()));
            }
        }
    }
}

fn launch(p: &Path) -> R<()> {
    // The installer can outlive the MCP host. Inherited pipes would leave the
    // client waiting for EOF even after the host sent its final reply and exited.
    #[cfg(windows)]
    {
        use std::process::{Command, Stdio};
        let mut installer = if p.extension().is_some_and(|ext| ext == "msi") {
            let root = std::env::var_os("SystemRoot").ok_or("SystemRoot")?;
            let mut cmd = Command::new(Path::new(&root).join("System32/msiexec.exe"));
            cmd.arg("/i").arg(p);
            cmd
        } else {
            Command::new(p)
        };
        installer
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .map_err(err)?;
    }
    #[cfg(not(windows))]
    open::that(p).map_err(err)?;
    Ok(())
}
struct Release<'a> {
    tag: &'a str,
    commit: &'a str,
    name: String,
    url: String,
    digest: &'a str,
    size: u64,
}

impl Release<'_> {
    fn plan(&self, channel: &str) -> Value {
        let mut v = json!({"channel":channel,"tag":self.tag,"commit":self.commit,"name":self.name,"sha256":self.digest,"size":self.size,"url":self.url});
        v["digest"] = json!(hash(v.to_string().as_bytes()));
        v
    }
}
#[cfg(any(windows, test))]
fn windows_asset(arch: &str, packaged: bool, msi: bool, locale: Option<&str>) -> R<&'static str> {
    if packaged {
        return Err("Use the MSIX distribution channel for packaged apps".into());
    }
    match (arch, msi, locale) {
        ("x86_64", true, Some("ru-RU")) => Ok("x64_ru-RU.msi"),
        ("aarch64", true, Some("ru-RU")) => Ok("arm64_ru-RU.msi"),
        ("x86_64", true, _) => Ok("x64_en-US.msi"),
        ("aarch64", true, _) => Ok("arm64_en-US.msi"),
        ("x86_64", false, _) => Ok("x64-setup.exe"),
        ("aarch64", false, _) => Ok("arm64-setup.exe"),
        _ => Err("Unsupported architecture".into()),
    }
}
#[cfg(windows)]
fn platform_for_update(locale: Option<&str>) -> R<&'static str> {
    use windows_sys::Win32::{
        Foundation::APPMODEL_ERROR_NO_PACKAGE, Storage::Packaging::Appx::GetCurrentPackageFullName,
    };
    let mut length = 0;
    // SAFETY: size query only. A null output is valid with an input length of zero.
    let status = unsafe { GetCurrentPackageFullName(&mut length, std::ptr::null_mut()) };
    let msi = matches!(
        tauri::utils::platform::bundle_type(),
        Some(tauri::utils::config::BundleType::Msi)
    );
    windows_asset(
        std::env::consts::ARCH,
        status != APPMODEL_ERROR_NO_PACKAGE,
        msi,
        locale,
    )
}
#[cfg(any(not(windows), test))]
fn unix_asset(
    os: &str,
    arch: &str,
    bundle: Option<tauri::utils::config::BundleType>,
    debian: bool,
    appimage: bool,
) -> R<&'static str> {
    use tauri::utils::config::BundleType;
    match (os, arch, bundle) {
        ("macos", "x86_64", _) => Ok("x64.dmg"),
        ("macos", "aarch64", _) => Ok("aarch64.dmg"),
        ("linux", _, _) if appimage => Err("Use GitHub Releases for AppImage".into()),
        ("linux", "aarch64", Some(BundleType::Rpm)) => Ok("aarch64.rpm"),
        ("linux", "x86_64", Some(BundleType::Rpm)) => Ok("x86_64.rpm"),
        ("linux", "aarch64", Some(BundleType::Deb) | None) if debian => Ok("arm64.deb"),
        ("linux", "x86_64", Some(BundleType::Deb) | None) if debian => Ok("amd64.deb"),
        _ => Err("Use GitHub Releases for this platform".into()),
    }
}
#[cfg(not(windows))]
fn platform_for_update(_: Option<&str>) -> R<&'static str> {
    unix_asset(
        std::env::consts::OS,
        std::env::consts::ARCH,
        tauri::utils::platform::bundle_type(),
        Path::new("/etc/debian_version").exists(),
        std::env::var_os("APPIMAGE").is_some(),
    )
}

fn select<'a>(
    feed: &'a Value,
    channel: &str,
    suffix: &str,
    current: &str,
) -> R<Option<Release<'a>>> {
    let versions = match channel {
        "stable" => std::slice::from_ref(feed),
        "rollback" | "preview" => feed.as_array().ok_or("releases")?.as_slice(),
        _ => return Err("Unknown update channel".into()),
    };
    let current = semver::Version::parse(current).map_err(err)?;
    let mut candidates = Vec::new();
    for v in versions {
        if v["draft"] != false {
            continue;
        }
        let Some(tag) = v["tag_name"].as_str() else {
            continue;
        };
        let Ok(ver) = semver::Version::parse(tag.strip_prefix('v').unwrap_or(tag)) else {
            continue;
        };
        if !ver.build.is_empty() {
            continue;
        }
        let preview = channel == "preview";
        if v["prerelease"] != preview || ver.pre.is_empty() == preview {
            continue;
        }
        let wanted = if channel == "rollback" {
            ver < current
        } else {
            ver > current
        };
        if wanted {
            candidates.push((ver, tag, v));
        }
    }
    candidates.sort_by(|a, b| b.0.cmp(&a.0));
    let Some((ver, tag, v)) = candidates.first().cloned() else {
        return Ok(None);
    };
    if candidates.get(1).is_some_and(|next| next.0 == ver) {
        return Err("Ambiguous release".into());
    }
    let name = format!("CheKakDroidTrim_{ver}_{suffix}");
    let mut assets = v["assets"]
        .as_array()
        .ok_or("assets")?
        .iter()
        .filter(|a| a["name"] == name);
    let a = assets.next().ok_or("Missing platform asset")?;
    if assets.next().is_some() {
        return Err("Ambiguous platform asset".into());
    }
    let url = format!("https://github.com/{REPO}/releases/download/{tag}/{name}");
    if a["browser_download_url"] != url {
        return Err("URL".into());
    }
    let digest = a["digest"]
        .as_str()
        .and_then(|s| s.strip_prefix("sha256:"))
        .filter(|s| s.len() == 64 && s.bytes().all(|b| b.is_ascii_hexdigit()))
        .ok_or("SHA-256 ?")?;
    let size = a["size"]
        .as_u64()
        .filter(|n| (1..=200 << 20).contains(n))
        .ok_or("size")?;
    // release.yml publishes with --target "$GITHUB_SHA". Never treat a
    // mutable branch name as the approved release's source revision.
    let commit = v["target_commitish"]
        .as_str()
        .filter(|s| s.len() == 40 && s.bytes().all(|b| b.is_ascii_hexdigit()))
        .ok_or("Missing release source commit")?;
    Ok(Some(Release {
        tag,
        commit,
        name,
        url,
        digest,
        size,
    }))
}
#[test]
fn stable_asset() {
    let release = |v: &Value| {
        select(v, "stable", "x64-setup.exe", "1.5.0")
            .map(|r| r.map(|asset| (asset.size, asset.digest.to_string())))
    };
    let name = "CheKakDroidTrim_9.0.0_x64-setup.exe";
    let v = json!({"target_commitish":"a".repeat(40),"tag_name":"v9.0.0","draft":false,"prerelease":false,"assets":[{"name":name,"browser_download_url":format!("https://github.com/{REPO}/releases/download/v9.0.0/{name}"),"size":4,"digest":format!("sha256:{}",hash(b"test"))}]});
    let r = release(&v).unwrap().unwrap();
    assert!(verified(b"test", Some(r.0), &r.1));
    for key in ["name", "size", "digest", "browser_download_url"] {
        let mut broken = v.clone();
        broken["assets"][0][key] = json!("bad");
        assert!(release(&broken).is_err())
    }
    for key in ["prerelease", "draft"] {
        let mut hidden = v.clone();
        hidden[key] = json!(true);
        assert!(release(&hidden).unwrap().is_none())
    }
    let mut old = v;
    old["tag_name"] = json!("0.0.1");
    assert!(release(&old).unwrap().is_none())
}
fn verified(b: &[u8], size: Option<u64>, digest: &str) -> bool {
    !b.is_empty() && size == Some(b.len() as u64) && hash(b) == digest
}
#[test]
fn mismatched_release() {
    let digest = hash(b"test");
    assert!(verified(b"test", Some(4), &digest));
    assert!(!verified(b"test", None, &digest));
    assert!(!verified(b"test", Some(3), &digest));
    assert!(!verified(b"fake", Some(4), &digest));
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn windows_installers_keep_their_format() {
        for (cpu, label) in [("x86_64", "x64"), ("aarch64", "arm64")] {
            for lang in ["ru-RU", "en-US"] {
                assert_eq!(
                    windows_asset(cpu, false, true, Some(lang)).unwrap(),
                    format!("{label}_{lang}.msi")
                );
                assert_eq!(
                    windows_asset(cpu, false, false, Some(lang)).unwrap(),
                    format!("{label}-setup.exe")
                );
                assert!(windows_asset(cpu, true, false, Some(lang)).is_err());
            }
        }
        assert!(windows_asset("x86", false, true, None).is_err());
    }
    #[test]
    fn linux_installers_keep_their_format() {
        use tauri::utils::config::BundleType::*;
        for (cpu, deb, rpm) in [
            ("x86_64", "amd64.deb", "x86_64.rpm"),
            ("aarch64", "arm64.deb", "aarch64.rpm"),
        ] {
            assert_eq!(
                unix_asset("linux", cpu, Some(Deb), true, false).unwrap(),
                deb
            );
            assert_eq!(
                unix_asset("linux", cpu, Some(Rpm), false, false).unwrap(),
                rpm
            );
            assert!(unix_asset("linux", cpu, Some(AppImage), true, false).is_err());
            assert!(unix_asset("linux", cpu, None, true, true).is_err());
        }
    }
    fn fixture(version: &str) -> Value {
        let name = format!("CheKakDroidTrim_{version}_amd64.deb");
        json!({"target_commitish":"a".repeat(40),"tag_name":format!("v{version}"),"draft":false,"prerelease":version.contains('-'),"assets":[{"name":name,"browser_download_url":format!("https://github.com/{REPO}/releases/download/v{version}/{name}"),"size":4,"digest":format!("sha256:{}",hash(b"test"))}]})
    }
    #[test]
    fn channels_ignore_drafts_and_sort_semantically() {
        let mut hidden = fixture("5.0.0-rc.3");
        hidden["draft"] = json!(true);
        let mut mixed = fixture("1.11.0");
        mixed["prerelease"] = json!(true);
        let list = json!([fixture("1.9.0"),fixture("2.0.0-rc.2"),hidden,fixture("2.0.0-rc.10"),mixed,fixture("1.10.0"),fixture("8.0.0"),fixture("4.0.0+build"),{"draft":false,"tag_name":"nightly"}]);
        let choose = |channel| {
            select(&list, channel, "amd64.deb", "1.12.0")
                .unwrap()
                .unwrap()
                .plan(channel)
        };
        assert_eq!(choose("preview")["tag"], "v2.0.0-rc.10");
        assert_eq!(choose("rollback")["tag"], "v1.10.0");
        assert!(
            select(&list, "rollback", "amd64.deb", "1.0.0")
                .unwrap()
                .is_none()
        );
        assert!(
            select(&list, "preview", "amd64.deb", "2.0.0")
                .unwrap()
                .is_none()
        );
        assert!(select(&list, "invalid", "amd64.deb", "1.0.0").is_err());
        assert!(
            select(
                &json!([fixture("1.0.0"), fixture("1.0.0")]),
                "rollback",
                "amd64.deb",
                "2.0.0"
            )
            .is_err()
        );
    }
    #[test]
    fn metadata_is_bound_to_confirmation() {
        let mut v = fixture("3.0.0");
        let plan = |v: &Value| {
            select(v, "stable", "amd64.deb", "1.0.0")
                .unwrap()
                .unwrap()
                .plan("stable")
        };
        let original = plan(&v);
        assert_eq!(original["commit"], "a".repeat(40));
        for invalid in [
            Value::Null,
            json!("main"),
            json!("b".repeat(39)),
            json!("z".repeat(40)),
        ] {
            v["target_commitish"] = invalid;
            assert!(select(&v, "stable", "amd64.deb", "1.0.0").is_err());
        }
        v["target_commitish"] = json!("b".repeat(40));
        assert_ne!(plan(&v)["digest"], original["digest"]);
        v["target_commitish"] = original["commit"].clone();
        v["assets"][0]["digest"] = json!(format!("sha256:{}", hash(b"else")));
        assert_ne!(plan(&v)["digest"], original["digest"]);
        let asset = v["assets"][0].clone();
        v["assets"].as_array_mut().unwrap().push(asset);
        assert!(select(&v, "stable", "amd64.deb", "1.0.0").is_err());
        for kind in ["stable", "preview", "rollback"] {
            assert!(allowed(&reqwest::Url::parse(&feed(kind).unwrap()).unwrap()));
        }
        assert!(feed("nightly").is_err());
        for url in [
            "http://github.com/",
            "https://github.com.bad.example/",
            "https://github.com:8000/",
            "https://name@github.com/",
        ] {
            assert!(!allowed(&reqwest::Url::parse(url).unwrap()));
        }
    }
    #[test]
    fn failed_verification_or_launch_cleans_up() {
        let tmp = tempfile::tempdir().unwrap();
        let dir = tmp.path();
        let v = fixture("3.0.0");
        let a = select(&v, "stable", "amd64.deb", "1.0.0").unwrap().unwrap();
        assert!(stage(dir, &a, b"fake", |_| panic!(), |_| panic!()).is_err());
        assert!(stage(dir, &a, b"test", |_| Err("untrusted".into()), |_| panic!()).is_err());
        assert!(
            stage(
                dir,
                &a,
                b"test",
                |p| fs::write(p, b"fake").map_err(err),
                |_| panic!()
            )
            .is_err()
        );
        assert!(stage(dir, &a, b"test", |_| Ok(()), |_| Err("launch".into())).is_err());
        assert_eq!(fs::read_dir(dir).unwrap().count(), 0);
        stage(
            dir,
            &a,
            b"test",
            |p| {
                assert_eq!(fs::read(p).unwrap(), b"test");
                Ok(())
            },
            |p| {
                assert!(p.ends_with(&a.name));
                Ok(())
            },
        )
        .unwrap();
        assert_eq!(fs::read_dir(dir).unwrap().count(), 1);
    }

    #[test]
    fn public_bundles_are_required() {
        assert_eq!(
            bundle_lines(br#"{"attestations":[{"bundle":{"x":1}},{"bundle":{"x":2}}]}"#).unwrap(),
            b"{\"x\":1}\n{\"x\":2}\n"
        );
        for bad in [
            "{}",
            "not json",
            r#"{"attestations":[]}"#,
            r#"{"attestations":[{"bundle":null}]}"#,
        ] {
            assert!(bundle_lines(bad.as_bytes()).is_err());
        }
    }

    #[test]
    fn hung_verifier_is_bounded() {
        use std::time::Duration;
        const KEY: &str = "TRIM_TEST_SLEEP_VERIFIER";
        if std::env::var_os(KEY).is_some() {
            std::thread::sleep(Duration::from_secs(30));
            return;
        }
        let child = std::process::Command::new(std::env::current_exe().unwrap())
            .args(["--exact", "updates::tests::hung_verifier_is_bounded"])
            .env(KEY, "1")
            .stdout(std::process::Stdio::null())
            .spawn()
            .unwrap();
        assert_eq!(
            verify_exit(child, Duration::from_millis(200)).unwrap_err(),
            "GitHub attestation verification timed out"
        );
    }

    #[test]
    #[ignore = "Requires public v1.6.1 metadata, packages and attestation bundle. No installer is launched."]
    fn verify_release_matrix_without_launch() {
        let root = Path::new("target/github-v1.6.1");
        let v: Value =
            serde_json::from_slice(&fs::read(root.join("metadata.json")).unwrap()).unwrap();
        let bundles = bundle_lines(&fs::read(root.join("bundles.json")).unwrap()).unwrap();
        assert_eq!(
            v["target_commitish"],
            "387468e6fd052e31a3069793a4e9cd9b3595e4bc"
        );
        let dir = tempfile::tempdir().unwrap();
        use tauri::utils::config::BundleType;
        for arch in ["x86_64", "aarch64"] {
            for suffix in [
                windows_asset(arch, false, false, None).unwrap(),
                windows_asset(arch, false, true, Some("ru-RU")).unwrap(),
                windows_asset(arch, false, true, Some("en-US")).unwrap(),
                unix_asset("linux", arch, Some(BundleType::Deb), true, false).unwrap(),
                unix_asset("linux", arch, Some(BundleType::Rpm), false, false).unwrap(),
                unix_asset("macos", arch, None, false, false).unwrap(),
            ] {
                let asset = select(&v, "stable", suffix, "1.6.0").unwrap().unwrap();
                let file = root.join("dist").join(&asset.name);
                let bytes = fs::read(&file).unwrap();
                stage(
                    dir.path(),
                    &asset,
                    &bytes,
                    |p| attest(p, &bundles, asset.commit),
                    |_| Ok(()),
                )
                .unwrap();
                assert!(attest(&file, &bundles, &"a".repeat(40)).is_err());
                println!("PASS {suffix} verified and rejected mismatched source");
            }
        }
    }

    #[test]
    #[ignore = "Uses public GitHub releases and gh. Does not launch installers."]
    fn verify_published_installer_without_launch() {
        tauri::async_runtime::block_on(async {
            let url = format!("https://api.github.com/repos/{REPO}/releases/tags/v1.4.0");
            let info: Value = serde_json::from_slice(&get(&url, 2 << 20).await.unwrap()).unwrap();
            let asset = select(&info, "stable", "x64-setup.exe", "1.3.0")
                .unwrap()
                .unwrap();
            assert_eq!(asset.tag, "v1.4.0");
            let (bytes, bundles) = download(&asset).await.unwrap();
            let dir = tempfile::tempdir().unwrap();
            stage(
                dir.path(),
                &asset,
                &bytes,
                |p| attest(p, &bundles, asset.commit),
                |p| {
                    assert_eq!(fs::metadata(p).unwrap().len(), asset.size);
                    Ok(())
                },
            )
            .unwrap();
            let mut altered = bytes;
            altered[0] ^= 1;
            let file = dir.path().join("altered.bin");
            fs::write(&file, altered).unwrap();
            assert!(attest(&file, &bundles, asset.commit).is_err());
        });
    }
}

#[cfg(test)]
mod installed_target_tests {
    use super::*;
    #[test]
    fn supported_mac_targets() {
        for (arch, asset) in [("x86_64", "x64.dmg"), ("aarch64", "aarch64.dmg")] {
            assert_eq!(
                unix_asset("macos", arch, None, false, false).unwrap(),
                asset
            );
        }
    }
    #[cfg(windows)]
    #[test]
    fn unpackaged_windows_test_runner() {
        assert_eq!(
            platform_for_update(Some("ru-RU")),
            windows_asset(std::env::consts::ARCH, false, false, Some("ru-RU"))
        );
    }
}
