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
            "--verbose",
            "--print-certs",
        ],
        path,
        &[],
    )?;
    signing_certificates(&result)
}

// Only parse successful apksigner verify output. Certificate and public-key
// fingerprints are different fields. Build Tools 37 prefixes the signing scheme.
fn signing_certificates(report: &str) -> R<BTreeSet<String>> {
    let mut counts = report
        .lines()
        .filter_map(|line| line.strip_prefix("Number of signers: "));
    let expected = counts
        .next()
        .and_then(|s| s.trim().parse::<usize>().ok())
        .filter(|n| *n > 0)
        .ok_or("Missing signer count")?;
    if counts.next().is_some() {
        return Err("Ambiguous signer count".into());
    }
    let mut certs = BTreeSet::new();
    let mut indices = BTreeSet::new();
    for line in report.lines() {
        let Some((label, digest)) = line.split_once(" certificate SHA-256 digest: ") else {
            continue;
        };
        if label.starts_with("Source Stamp") {
            continue;
        }
        let signer = if let Some(prefix) = label.strip_suffix(':') {
            let (scheme, signer) = prefix.split_once(' ').ok_or("Invalid signer")?;
            if !matches!(scheme, "V1" | "V2" | "V3" | "V3.0" | "V3.1" | "V3.2" | "V4") {
                return Err("Unknown signer scheme".into());
            }
            signer
        } else {
            label
        };
        let index = match signer {
            "Signer" if expected == 1 => 1,
            _ => signer
                .strip_prefix("Signer #")
                .and_then(|s| s.parse::<usize>().ok())
                .ok_or("Invalid signer number")?,
        };
        let digest = digest.trim();
        if !(1..=expected).contains(&index)
            || !indices.insert(index)
            || digest.len() != 64
            || !digest.bytes().all(|b| b.is_ascii_hexdigit())
            || !certs.insert(digest.to_ascii_lowercase())
        {
            return Err("Invalid or duplicate signing certificate".into());
        }
    }
    if certs.len() != expected {
        return Err("Incomplete signing certificate list".into());
    }
    Ok(certs)
}
#[test]
fn signer_reports_match_across_android_build_tools() {
    let a = "ae".repeat(32);
    let b = "03".repeat(32);
    let cert =
        |label: &str, digest: &str| format!("{label} certificate SHA-256 digest: {digest}\r\n");
    for label in ["Signer #1", "V2 Signer:", "V3.0 Signer:", "V3.1 Signer:"] {
        let report = format!(
            "Number of signers: 1\n{}Signer #1 public key SHA-256 digest: {b}\n",
            cert(label, &a.to_uppercase())
        );
        assert_eq!(
            signing_certificates(&report).unwrap(),
            BTreeSet::from([a.clone()])
        );
    }
    for (first, second) in [
        ("Signer #1", "Signer #2"),
        ("V2 Signer #1:", "V2 Signer #2:"),
    ] {
        let report = format!(
            "Number of signers: 2\n{}{}",
            cert(first, &a),
            cert(second, &b)
        );
        assert_eq!(
            signing_certificates(&report).unwrap(),
            BTreeSet::from([a.clone(), b.clone()])
        );
        for invalid in [
            String::new(),
            cert(first, &b),
            cert(second, &a),
            cert(second, "bad"),
            cert("Fake Signer #2:", &b),
            cert("Source Stamp Signer", &b),
        ] {
            assert!(
                signing_certificates(&format!(
                    "Number of signers: 2\n{}{invalid}",
                    cert(first, &a)
                ))
                .is_err()
            );
        }
    }
    assert!(signing_certificates(&cert("V2 Signer:", &a)).is_err());
    assert!(signing_certificates("Number of signers: 0").is_err());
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
                let skipped = dex::visit_strings(&bytes, stopped, |s| found.url(s))?;
                found.skipped += skipped;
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
    report["splitRules"] = identity["splitRules"].clone();
    Ok(report)
}
// No profile names or third-party profile serials in the public report.
#[derive(PartialEq)]
struct InstallContext {
    digest: String,
    generation: u32,
    others: std::collections::BTreeMap<u32, Status>,
}
fn install_context(
    t: &mut impl Transport,
    d: &Scan,
    user: u32,
    package: &str,
) -> Option<InstallContext> {
    let profile = d
        .users
        .iter()
        .find(|u| u.id == Some(user) && u.issues.is_empty())?;
    let build = d
        .props
        .get("ro.build.fingerprint")
        .filter(|v| !v.is_empty())?;
    let active = d.current?;
    let generations = identity::generations(t, &d.serial).ok()?;
    let others = identity::other_package_states(d, &generations, user, package)?;
    Some(InstallContext {
        digest: hash(
            &serde_json::to_vec(&(
                &d.serial,
                build,
                d.sdk?,
                active,
                generations.get(&active)?,
                user,
                &generations,
                &others,
                &profile.name,
                profile.work,
            ))
            .ok()?,
        ),
        generation: *generations.get(&user)?,
        others,
    })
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
    let context = install_context(t, d, user, p);
    let saved = vault::saved_generation(&manifest)?;
    let live = context.as_ref().map(|c| c.generation);
    report["targetUser"] = json!(user);
    report["otherProfiles"] = json!(context.as_ref().map(|c| &c.others));
    let identity = match (saved, live) {
        (None, _) => "legacy",
        (_, None) => "unknown",
        (Some(a), Some(b)) if a == b => "matched",
        _ => "replaced",
    };
    report["sourceGeneration"] = json!(saved);
    report["targetGeneration"] = json!(live);
    report["profileIdentity"] = json!(identity);
    let approval = hash(
        json!([
            d.serial,
            user,
            p,
            report["archiveId"],
            manifest,
            context.as_ref().map(|c| &c.digest)
        ])
        .to_string()
        .as_bytes(),
    );
    report["approvalDigest"] = json!(approval);
    report["installContextAvailable"] = json!(context.is_some());
    if let Some(expected) = approved {
        if archive.is_none() || approval != expected {
            return Err("Archive changed since confirmation".into());
        }
        if identity == "replaced" {
            return Err("Archived Android profile was replaced".into());
        }
        if context.is_none()
            || !matches!(guard::mode(dir, &d.serial).as_str(), "advanced" | "expert")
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
        if install_context(t, &fresh, user, p) != context || !removed(&fresh) {
            return Err("Device or profile changed before install".into());
        }
        backup(dir, &fresh, inventory_meta(t, &fresh, dir))?;
        // Snapshot metadata reads may be slow. A change during backup must
        // invalidate the pending install even when the archive is unchanged.
        let latest = scan(t, &d.serial)?;
        if install_context(t, &latest, user, p) != context || !removed(&latest) {
            return Err("Device or profile changed during backup".into());
        }
        if !matches!(guard::mode(dir, &d.serial).as_str(), "advanced" | "expert") {
            return Err("Access revoked before install".into());
        }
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
        // A successful installation can leave the package stopped, or enabled
        // by default rather than explicitly enabled. Never launch it implicitly.
        let flags = package_flags(t, &d.serial, user, p)
            .ok()
            .filter(|f| f.get("installed").is_some_and(|s| s == "true"));
        let after = scan(t, &d.serial)?;
        if install_context(t, &after, user, p) != context
            || !after.users.iter().any(|u| {
                u.id == Some(user)
                    && u.issues.is_empty()
                    && matches!(u.rows.get(p), Some(Status::Enabled | Status::Disabled))
            })
        {
            return Err("Install not verified".into());
        }
        report["installedState"] = json!(
            after
                .users
                .iter()
                .find(|u| u.id == Some(user))
                .and_then(|u| u.rows.get(p))
        );
        report["enabledSetting"] = json!(
            flags
                .as_ref()
                .and_then(|f| f.get("enabled"))
                .and_then(|s| s.parse::<u8>().ok())
                .filter(|v| *v <= 4)
        );
        report["stopped"] = json!(
            flags
                .as_ref()
                .and_then(|f| f.get("stopped"))
                .and_then(|s| s.parse::<bool>().ok())
        );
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
