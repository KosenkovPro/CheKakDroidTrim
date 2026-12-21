use super::*;
use std::collections::BTreeSet;
use std::io::Read;

pub fn tool(exe: &Path, args: &[&str], path: &Path, tail: &[&str]) -> R<String> {
    let mut c = std::process::Command::new(exe);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        c.creation_flags(0x08000000);
    }
    let out = c.args(args).arg(path).args(tail).output().map_err(err)?;
    if !out.status.success() {
        return Err(format!(
            "{} failed: {}",
            exe.display(),
            String::from_utf8_lossy(&out.stderr)
                .chars()
                .take(300)
                .collect::<String>()
        ));
    }
    Ok(String::from_utf8_lossy(&out.stdout).into_owned())
}
fn signatures(path: &Path) -> R<BTreeSet<String>> {
    let jar = lab::aapt()?
        .parent()
        .ok_or("SDK")?
        .join("lib/apksigner.jar");
    let result = tool(
        Path::new("java"),
        &[
            "-jar",
            jar.to_str().ok_or("SDK path")?,
            "verify",
            "--print-certs",
        ],
        path,
        &[],
    )?;
    let certs: BTreeSet<_> = result
        .lines()
        .filter(|x| x.starts_with("Signer #"))
        .filter_map(|x| {
            x.split_once(" certificate SHA-256 digest: ")
                .map(|x| x.1.trim().to_owned())
        })
        .collect();
    if certs.is_empty() {
        return Err("No signing certificate".into());
    }
    Ok(certs)
}
fn read_dex(f: impl Read) -> R<Vec<u8>> {
    let mut bytes = Vec::new();
    f.take(128 * 1024 * 1024 + 1)
        .read_to_end(&mut bytes)
        .map_err(err)?;
    if bytes.len() > 128 * 1024 * 1024 {
        return Err("DEX exceeds 128 MiB".into());
    }
    Ok(bytes)
}
pub fn index_symbols(path: &Path, index: &mut dex::Symbols) -> R<()> {
    let mut zip = zip::ZipArchive::new(fs::File::open(path).map_err(err)?).map_err(err)?;
    for i in 0..zip.len() {
        if stopped() {
            return Err("cancelled".into());
        }
        let f = zip.by_index(i).map_err(err)?;
        if f.name()
            .strip_prefix("classes")
            .and_then(|s| s.strip_suffix(".dex"))
            .is_some_and(|s| s.bytes().all(|b| b.is_ascii_digit()))
        {
            index.add(&read_dex(f)?)?;
        }
    }
    Ok(())
}
pub fn analyze(path: &Path, deep: bool) -> R<Value> {
    analyze_with_hosts(path, deep, None)
}
pub(super) fn analyze_with_hosts(
    path: &Path,
    deep: bool,
    mut hosts: Option<&mut privacy::Hosts>,
) -> R<Value> {
    let mut zip = zip::ZipArchive::new(fs::File::open(path).map_err(err)?).map_err(err)?;
    let mut names = BTreeSet::<String>::new();
    let mut abis = BTreeSet::new();
    let mut dexes = vec![];
    for i in 0..zip.len() {
        let f = zip.by_index(i).map_err(err)?;
        let name = f.name().to_owned();
        if let Some(lib) = name.strip_prefix("lib/")
            && name.ends_with(".so")
            && let Some((abi, _)) = lib.split_once('/')
        {
            abis.insert(abi.to_owned());
        }
        if deep && name.starts_with("classes") && name.ends_with(".dex") && !name.contains('/') {
            let bytes = read_dex(f)?;
            if let Some(found) = hosts.as_deref_mut() {
                dex::scan_hosts(&bytes, found)?;
            }
            let mut entry = crate::dex::inspect(&bytes, &mut names)?;
            entry["name"] = json!(name);
            dexes.push(entry);
        }
    }
    let hints: Vec<_> = [
        "com.google.firebase.analytics",
        "com.google.android.gms.ads",
        "com.facebook.appevents",
        "com.appsflyer",
        "com.adjust.sdk",
        "com.yandex.metrica",
        "com.amplitude",
        "com.mixpanel",
        "io.sentry",
    ]
    .into_iter()
    .filter(|k| {
        names
            .iter()
            .any(|n| n == k || n.starts_with(&format!("{k}.")))
    })
    .collect();
    Ok(
        json!({"abis":abis,"dex":dexes,"namespaceCount":names.len(),"namespaces":names.iter().take(500).collect::<Vec<_>>(),"sdkHints":hints}),
    )
}
pub(super) fn check_parts(folder: &Path, p: &str, count: usize) -> R<Value> {
    if count == 0 {
        return Err("Empty archive".into());
    }
    let identity =
        apk_manifest::inspect(folder, vec![Value::Null; count], p, 0, "archive_identity")?;
    let mut certs = None;
    let mut abis = BTreeSet::new();
    let mut version = None;
    let mut splits = BTreeSet::new();
    for i in 0..count {
        if stopped() {
            return Err("cancelled".into());
        }
        let target = folder.join(format!("{i}.apk"));
        let sign = signatures(&target)?;
        if certs.get_or_insert(sign.clone()) != &sign {
            return Err("Split certificate mismatch".into());
        }
        let info = tool(&lab::aapt()?, &["dump", "badging"], &target, &[])?;
        let line = info
            .lines()
            .find(|l| l.starts_with("package:"))
            .ok_or("Missing package")?;
        let attr = |k: &str| {
            line.split_once(k)
                .and_then(|x| x.1.split('\'').next())
                .map(String::from)
        };
        let code = attr("versionCode='").ok_or("Missing version")?;
        let split = attr(" split='").unwrap_or_default();
        if identity["parts"][i]["split"] != split
            || attr("name='").as_deref() != Some(p)
            || version.get_or_insert(code.clone()) != &code
            || (i == 0) != split.is_empty()
            || !splits.insert(split)
        {
            return Err("Package/version/split mismatch".into());
        }
        for abi in analyze(&target, false)?["abis"].as_array().unwrap() {
            abis.insert(abi.as_str().unwrap().to_string());
        }
    }
    let mut report = json!({});
    report["splitNames"] = json!(splits.iter().filter(|x| !x.is_empty()).collect::<Vec<_>>());
    report["abis"] = json!(abis);
    report["signers"] = json!(certs);
    report["versionCode"] = json!(version);
    report["versionCodeMajor"] = identity["parts"][0]["version"][0].clone();
    Ok(report)
}
pub fn verify(
    t: &mut impl Transport,
    dir: &Path,
    d: &Scan,
    user: u32,
    p: &str,
    archive: Option<&str>,
    approved: Option<&str>,
) -> R<Value> {
    let tmp = tempfile::tempdir_in(dir).map_err(err)?;
    let (mut report, manifest) = vault::stage(dir, d, user, p, archive, tmp.path())?;
    let count = report["verifiedFiles"].as_u64().ok_or("files")? as usize;
    let checked = check_parts(tmp.path(), p, count)?;
    let certs: Option<BTreeSet<String>> =
        serde_json::from_value(checked["signers"].clone()).map_err(err)?;
    let abis: BTreeSet<String> = serde_json::from_value(checked["abis"].clone()).map_err(err)?;
    let paths = (0..count)
        .map(|i| tmp.path().join(format!("{i}.apk")))
        .collect::<Vec<_>>();
    report
        .as_object_mut()
        .unwrap()
        .extend(checked.as_object().unwrap().clone());
    let supported = shell(t, &d.serial, "getprop ro.product.cpu.abilist")?;
    let compatible = abis.is_empty() || supported.split(',').any(|a| abis.contains(a));
    report["deviceAbis"] = json!(supported);
    report["abiSupported"] = json!(compatible);
    let digest = hash(manifest["files"].to_string().as_bytes());
    report["archiveDigest"] = json!(digest);
    let approval = hash(
        json!([d.serial, user, p, report["archiveId"], manifest])
            .to_string()
            .as_bytes(),
    );
    report["approvalDigest"] = json!(approval);
    if let Some(expected) = approved {
        if archive.is_none() || approval != expected {
            return Err("Archive changed since confirmation".into());
        }
        if !matches!(guard::mode(dir, &d.serial).as_str(), "advanced" | "expert")
            || !compatible
            || report["sameBuild"] != true
            || report["sdkSupported"] != true
            || report["packageMatches"] != true
        {
            return Err("Access or compatibility".into());
        }
        if stopped() {
            return Err("cancelled".into());
        }
        let uid = user.to_string();
        let removed = |device: &Scan| -> bool {
            device.users.iter().any(|u| {
                u.id == Some(user)
                    && u.issues.is_empty()
                    && u.rows.get(p) == Some(&Status::Uninstalled)
            })
        };
        if !removed(d) {
            return Err("Only removed system packages can be restored".into());
        }
        let original = shell(
            t,
            &d.serial,
            &format!("pm list packages -s -u -f --user {uid} {p}"),
        )?;
        let remote = original
            .lines()
            .find_map(|x| x.strip_prefix("package:")?.strip_suffix(&format!("={p}")))
            .ok_or("System original unavailable")?;
        let current = tmp.path().join("original.apk");
        lab::copy_apk(t, &d.serial, remote, &current)?;
        if Some(signatures(&current)?) != certs {
            return Err("Device certificate mismatch".into());
        }
        let fresh = scan(t, &d.serial)?;
        if fresh.props.get("ro.build.fingerprint") != d.props.get("ro.build.fingerprint")
            || fresh.sdk != d.sdk
            || !removed(&fresh)
        {
            return Err("Device or profile changed before install".into());
        }
        backup(dir, &fresh, inventory_meta(t, &fresh, dir))?;
        let mut args = vec![
            "-s",
            &d.serial,
            if paths.len() == 1 {
                "install"
            } else {
                "install-multiple"
            },
            "--user",
            &uid,
            "-r",
        ];
        for path in &paths {
            args.push(path.to_str().ok_or("path")?)
        }
        if stopped() {
            return Err("cancelled".into());
        }
        let result = t.run(&args)?;
        let actual = lab::apk_paths(t, &d.serial, user, p)?;
        if actual.len() != paths.len() {
            return Err("Installed split count mismatch".into());
        }
        let mut hashes = vec![];
        for (i, remote) in actual.iter().enumerate() {
            let pulled = tmp.path().join(format!("installed-{i}.apk"));
            lab::copy_apk(t, &d.serial, remote, &pulled)?;
            let mut sha = Sha256::new();
            std::io::copy(&mut fs::File::open(&pulled).map_err(err)?, &mut sha).map_err(err)?;
            hashes.push(format!("{:x}", sha.finalize()));
            fs::remove_file(pulled).map_err(err)?;
        }
        verify_installed(&manifest, &mut hashes)?;
        if lab::apk_paths(t, &d.serial, user, p)? != actual {
            return Err("Installed APK set changed during verification".into());
        }
        let after = scan(t, &d.serial)?;
        if after.props.get("ro.build.fingerprint") != fresh.props.get("ro.build.fingerprint")
            || after.sdk != fresh.sdk
            || !after.users.iter().any(|u| {
                u.id == Some(user)
                    && u.issues.is_empty()
                    && matches!(u.rows.get(p), Some(Status::Enabled | Status::Disabled))
            })
        {
            return Err("Install not verified".into());
        }
        report["verifiedInstalledFiles"] = json!(hashes.len());
        report["pathsRechecked"] = json!(true);
        report["installed"] = json!(result);
        log(
            dir,
            &json!({"time":now(),"serial":d.serial,"entry":{"archive":p,"user":user,"archiveId":report["archiveId"]}}),
        )?;
    }
    Ok(report)
}
#[test]
fn rejects_broken_dex() {
    for data in [b"".as_slice(), b"dex\n035\0", &[255; 112]] {
        assert!(crate::dex::inspect(data, &mut BTreeSet::new()).is_err())
    }
}

fn verify_installed(manifest: &Value, hashes: &mut [String]) -> R<()> {
    let mut expected = manifest["files"]
        .as_array()
        .ok_or("files")?
        .iter()
        .map(|x| x["sha256"].as_str().unwrap_or_default().to_owned())
        .collect::<Vec<_>>();
    expected.sort();
    hashes.sort();
    if expected != hashes {
        return Err("Installed APK digest mismatch, sync required".into());
    }

    Ok(())
}
#[test]
fn installed_parts_must_match_exactly() {
    let manifest = json!({"files":[{"sha256":"a"},{"sha256":"b"}]});
    let check = |parts: &[&str]| {
        verify_installed(
            &manifest,
            &mut parts.iter().map(|s| s.to_string()).collect::<Vec<_>>(),
        )
    };
    assert!(check(&["b", "a"]).is_ok());
    assert!(check(&["a"]).is_err());
    assert!(check(&["a", "a"]).is_err());
    assert!(check(&["a", "c"]).is_err());
    assert!(check(&["a", "b", "c"]).is_err());
}

#[cfg(test)]
mod corpus;
