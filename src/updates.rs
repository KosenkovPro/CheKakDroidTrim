use super::*;
const REPO: &str = "KosenkovPro/CheKakDroidTrim";
pub(super) async fn get(url: &str, max: usize) -> R<Vec<u8>> {
    let mut r = reqwest::Client::builder()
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
    if !matches!(
        r.url().host_str(),
        Some(
            "github.com"
                | "api.github.com"
                | "raw.githubusercontent.com"
                | "release-assets.githubusercontent.com"
                | "objects.githubusercontent.com"
        )
    ) {
        return Err("source".into());
    }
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
pub async fn update(app: AppHandle, kind: String, install: String) -> R<Value> {
    let dir = root(&app)?;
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
    let v: Value = serde_json::from_slice(
        &get(
            &format!("https://api.github.com/repos/{REPO}/releases/latest"),
            2 << 20,
        )
        .await?,
    )
    .map_err(err)?;
    let Some(Release {
        tag,
        name,
        url,
        digest,
        size,
    }) = release(&v)?
    else {
        return Ok(Value::Null);
    };
    if install.is_empty() {
        return Ok(json!(tag));
    }
    if install != tag {
        return Err("version".into());
    }
    let b = get(&url, 200 << 20).await?;
    if !verified(&b, Some(size), digest) {
        return Err("SHA-256 / size".into());
    }
    let _guard = BUSY.try_lock().map_err(|_| "busy")?;
    let _lease = acquire_device(&dir)?;
    let p = dir.join(name);
    save(&p, &b)?;
    let mut verify = std::process::Command::new("gh");
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        verify.creation_flags(0x08000000);
    }
    if !verify
        .args(["attestation", "verify"])
        .arg(&p)
        .args([
            "--repo",
            REPO,
            "--signer-workflow",
            "KosenkovPro/CheKakDroidTrim/.github/workflows/release.yml",
        ])
        .output()
        .is_ok_and(|o| o.status.success())
    {
        return Err(
            "GitHub attestation verification failed. Check gh auth status or use GitHub Releases."
                .into(),
        );
    }
    #[cfg(windows)]
    std::process::Command::new(p).spawn().map_err(err)?;
    #[cfg(not(windows))]
    open::that(&p).map_err(err)?;
    app.exit(0);
    Ok(Value::Null)
}
struct Release<'a> {
    tag: &'a str,
    name: String,
    url: String,
    digest: &'a str,
    size: u64,
}
fn release(v: &Value) -> R<Option<Release<'_>>> {
    let tag = v["tag_name"].as_str().ok_or("tag")?;
    let ver = semver::Version::parse(tag.strip_prefix('v').unwrap_or(tag)).map_err(err)?;
    if v["draft"] != false
        || v["prerelease"] != false
        || !ver.pre.is_empty()
        || ver <= semver::Version::parse(env!("CARGO_PKG_VERSION")).unwrap()
    {
        return Ok(None);
    }
    let suffix = match (std::env::consts::OS, std::env::consts::ARCH) {
        ("windows", "x86_64") => "x64-setup.exe",
        ("windows", "aarch64") => "arm64-setup.exe",
        ("linux", "aarch64") if Path::new("/etc/debian_version").exists() => "arm64.deb",
        ("macos", "x86_64") => "x64.dmg",
        ("macos", "aarch64") => "aarch64.dmg",
        ("linux", "x86_64")
            if Path::new("/etc/debian_version").exists()
                && std::env::var_os("APPIMAGE").is_none() =>
        {
            "amd64.deb"
        }
        _ => return Err("Use GitHub Releases for this platform".into()),
    };
    let name = format!("CheKakDroidTrim_{ver}_{suffix}");
    let a = v["assets"]
        .as_array()
        .and_then(|a| a.iter().find(|f| f["name"] == name))
        .ok_or("Missing platform asset")?;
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
    Ok(Some(Release {
        tag,
        name,
        url,
        digest,
        size,
    }))
}
#[cfg(all(test, windows, target_arch = "x86_64"))]
#[test]
fn stable_asset() {
    let name = "CheKakDroidTrim_9.0.0_x64-setup.exe";
    let v = json!({"tag_name":"v9.0.0","draft":false,"prerelease":false,"assets":[{"name":name,"browser_download_url":format!("https://github.com/{REPO}/releases/download/v9.0.0/{name}"),"size":4,"digest":format!("sha256:{}",hash(b"test"))}]});
    let r = release(&v).unwrap().unwrap();
    assert!(verified(b"test", Some(r.size), r.digest));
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
