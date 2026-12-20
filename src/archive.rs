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
fn word(buf: &[u8], i: usize) -> R<usize> {
    let bytes = buf.get(i..i + 4).ok_or("DEX offset")?;
    Ok(u32::from_le_bytes(bytes.try_into().unwrap()) as usize)
}
fn dex(buf: &[u8], names: &mut BTreeSet<String>) -> R<usize> {
    if !buf.starts_with(b"dex\n") {
        return Err("DEX header".into());
    }
    let (strings, types, count, classes) = (
        word(buf, 60)?,
        word(buf, 68)?,
        word(buf, 96)?,
        word(buf, 100)?,
    );
    if classes + count * 32 > buf.len() {
        return Err("DEX class table".into());
    }
    for i in 0..count {
        let class = word(buf, classes + i * 32)?;
        let string = word(buf, types + class * 4)?;
        let mut pos = word(buf, strings + string * 4)?;
        for _ in 0..5 {
            let b = *buf.get(pos).ok_or("DEX string")?;
            pos += 1;
            if b < 128 {
                break;
            }
        }
        let raw = buf.get(pos..).ok_or("DEX string")?;
        let raw = raw.split(|b| *b == 0).next().ok_or("DEX descriptor")?;
        if raw.len() > 4096 {
            return Err("DEX descriptor".into());
        }
        let n = String::from_utf8_lossy(raw)
            .trim_start_matches('L')
            .replace('/', ".");
        if let Some((package, _)) = n.rsplit_once('.') {
            names.insert(package.into());
        }
    }
    Ok(count)
}
pub fn analyze(path: &Path, deep: bool) -> R<Value> {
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
            let mut bytes = Vec::new();
            f.take(128 * 1024 * 1024 + 1)
                .read_to_end(&mut bytes)
                .map_err(err)?;
            if bytes.len() > 128 * 1024 * 1024 {
                return Err("DEX exceeds 128 MiB".into());
            }
            let count = dex(&bytes, &mut names)?;
            dexes.push(json!({"name":name,"classes":count}));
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
pub fn verify(
    t: &mut impl Transport,
    dir: &Path,
    d: &Scan,
    user: u32,
    p: &str,
    approved: Option<&str>,
) -> R<Value> {
    let mut report = lab::verify_archive(dir, d, user, p)?;
    let root = PathBuf::from(report["folder"].as_str().ok_or("folder")?);
    let tmp = tempfile::tempdir_in(dir).map_err(err)?;
    let mut paths = vec![];
    let mut certs = None;
    let mut abis = BTreeSet::new();
    let mut version = None;
    let mut splits = BTreeSet::new();
    let manifest: Value =
        serde_json::from_slice(&fs::read(root.join("manifest.json")).map_err(err)?).map_err(err)?;
    for i in 0..report["verifiedFiles"].as_u64().ok_or("files")? as usize {
        let target = tmp.path().join(format!("{i}.apk"));
        fs::copy(root.join(format!("{i}.apk")), &target).map_err(err)?;
        let mut h = Sha256::new();
        std::io::copy(&mut fs::File::open(&target).map_err(err)?, &mut h).map_err(err)?;
        if manifest["files"][i]["sha256"] != format!("{:x}", h.finalize()) {
            return Err("Archive changed".into());
        }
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
        if attr("name='").as_deref() != Some(p)
            || version.get_or_insert(code.clone()) != &code
            || (i == 0) != split.is_empty()
            || !splits.insert(split)
        {
            return Err("Package/version/split mismatch".into());
        }
        for abi in analyze(&target, false)?["abis"].as_array().unwrap() {
            abis.insert(abi.as_str().unwrap().to_string());
        }
        paths.push(target);
    }
    let supported = shell(t, &d.serial, "getprop ro.product.cpu.abilist")?;
    let compatible = abis.is_empty() || supported.split(',').any(|a| abis.contains(a));
    report["abis"] = json!(abis);
    report["deviceAbis"] = json!(supported);
    report["abiSupported"] = json!(compatible);
    report["signers"] = json!(certs);
    report["versionCode"] = json!(version);
    let digest = hash(manifest["files"].to_string().as_bytes());
    report["archiveDigest"] = json!(digest);
    if let Some(expected) = approved {
        if digest != expected {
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
        let uid = user.to_string();
        let state = d
            .users
            .iter()
            .find(|u| u.id == Some(user))
            .and_then(|u| u.rows.get(p));
        if state != Some(&Status::Uninstalled) {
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
        if !remote.starts_with('/') || !remote.ends_with(".apk") || remote.contains("..") {
            return Err("System path".into());
        }
        let current = tmp.path().join("original.apk");
        t.run(&[
            "-s",
            &d.serial,
            "pull",
            remote,
            current.to_str().ok_or("path")?,
        ])?;
        if Some(signatures(&current)?) != certs {
            return Err("Device certificate mismatch".into());
        }
        backup(dir, d, inventory_meta(t, d, dir))?;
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
        let result = t.run(&args)?;
        let after = scan(t, &d.serial)?;
        if !after.users.iter().any(|u| {
            u.id == Some(user) && matches!(u.rows.get(p), Some(Status::Enabled | Status::Disabled))
        }) {
            return Err("Install not verified".into());
        }
        report["installed"] = json!(result);
        log(
            dir,
            &json!({"time":now(),"serial":d.serial,"entry":{"archive":p,"user":user}}),
        )?;
    }
    Ok(report)
}
#[test]
fn rejects_broken_dex() {
    for data in [b"".as_slice(), b"dex\n035\0", &[255; 112]] {
        assert!(dex(data, &mut BTreeSet::new()).is_err())
    }
}
