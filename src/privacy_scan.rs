//! Local static evidence only. No application code is executed and no string
//! pool, device path, or URL is returned to the calling client.
use super::*;
use std::collections::{BTreeMap, BTreeSet};
use std::io::{Read, Write};
use trim_core::manifest::Node;

const PARTS: usize = 128;
const MAX_INPUT: u64 = 2 * 1024 * 1024 * 1024;
const MAX_DEX: u64 = 512 * 1024 * 1024;
type Evidence = BTreeSet<(&'static str, String)>;

fn member(hits: &mut Evidence, ty: &str, name: Option<&str>) {
    let Some(name) = name else {
        for (prefix, sdk) in [
            ("Lio/appmetrica/analytics/", "AppMetrica"),
            ("Lcom/yandex/metrica/", "AppMetrica"),
            ("Lcom/google/firebase/analytics/", "Firebase Analytics"),
            ("Lcom/google/android/gms/measurement/", "Google Measurement"),
            ("Lcom/google/android/gms/ads/", "Google Mobile Ads"),
            ("Lcom/appsflyer/", "AppsFlyer"),
            ("Lcom/facebook/appevents/", "Meta App Events"),
            ("Lcom/adjust/sdk/", "Adjust"),
            ("Lcom/my/tracker/", "MyTracker"),
            ("Lcom/my/target/", "myTarget"),
            ("Lru/trace_flow/dps/", "DPS"),
            ("Lcom/amplitude/", "Amplitude"),
            ("Lcom/mixpanel/android/", "Mixpanel"),
            ("Lcom/flurry/android/", "Flurry"),
        ] {
            if ty.starts_with(prefix) {
                hits.insert(("sdk", format!("{sdk} ({prefix})")));
            }
        }
        return;
    };
    let kind = match (ty, name) {
        (
            "Landroid/content/pm/PackageManager;" | "Landroid/app/ApplicationPackageManager;",
            "getInstalledApplications" | "getInstalledPackages" | "getPackagesHoldingPermissions",
        ) => "inventory",
        (
            "Landroid/content/pm/PackageManager;" | "Landroid/app/ApplicationPackageManager;",
            "queryIntentServices",
        ) => "services",
        (
            "Landroid/content/pm/PackageManager;",
            "getPackageInfo" | "getApplicationInfo" | "queryIntentActivities",
        ) => "lookup",
        (
            "Landroid/app/usage/UsageStatsManager;",
            "queryUsageStats" | "queryEvents" | "queryAndAggregateUsageStats",
        ) => "usage",
        ("Landroid/net/NetworkCapabilities;", "hasTransport") => "transport",
        ("Ljava/net/NetworkInterface;", "getNetworkInterfaces" | "getMTU") => "interfaces",
        ("Ljava/net/ProxySelector;", "select")
        | ("Landroid/net/ConnectivityManager;", "getDefaultProxy") => "proxy",
        ("Lcom/google/android/gms/ads/identifier/AdvertisingIdClient;", "getAdvertisingIdInfo") => {
            "adid"
        }
        (
            "Landroid/location/LocationManager;",
            "getLastKnownLocation" | "getCurrentLocation" | "requestLocationUpdates",
        ) => "location",
        ("Landroid/content/ClipboardManager;", "getPrimaryClip" | "getText") => "clipboard",
        (
            "Landroid/telephony/TelephonyManager;",
            "getSimCountryIso" | "getSimOperator" | "isNetworkRoaming",
        ) => "sim",
        ("Landroid/telephony/TelephonyManager;", "getImei" | "getSubscriberId" | "getDeviceId") => {
            "identifiers"
        }
        _ => return,
    };
    hits.insert((kind, format!("{ty}->{name}")));
}

fn dex_report(bytes: &[u8], name: &str) -> R<Value> {
    let mut hits = Evidence::new();
    dex::visit_members(bytes, stopped, |ty, m| member(&mut hits, ty, m))?;
    let skipped = dex::visit_strings(bytes, stopped, |s| {
        let kind = match s {
            "android.net.VpnService" => "vpnAction",
            "isVpnConnected" | "isVpn" | "is_vpn_on" | "vpn_enabled" | "is_vpn"
            | "TRANSPORT_VPN" => "vpnMarker",
            "tun0" | "ppp0" | "tap0" => "interfaceMarker",
            "http.proxyHost" | "https.proxyHost" => "proxy",
            _ => return,
        };
        hits.insert((kind, s.to_owned()));
    })?;
    Ok(json!({"name":name,"sha256":hash(bytes),"signals":hits,"skippedStrings":skipped}))
}
fn manifest(root: &Node) -> Value {
    let mut requested = BTreeSet::new();
    let mut queries = BTreeSet::new();
    let mut hits = Evidence::new();
    for child in &root.children {
        if matches!(
            child.tag.as_str(),
            "uses-permission" | "uses-permission-sdk-23" | "uses-permission-sdk-m"
        ) && let Some(n) = child.attrs.get("android:name")
        {
            requested.insert(n);
            if let Some(kind) = match n.as_str() {
                "android.permission.QUERY_ALL_PACKAGES" => Some("visibility"),
                "android.permission.PACKAGE_USAGE_STATS" => Some("usage"),
                "android.permission.ACCESS_COARSE_LOCATION"
                | "android.permission.ACCESS_FINE_LOCATION"
                | "android.permission.ACCESS_BACKGROUND_LOCATION" => Some("location"),
                "android.permission.READ_PHONE_STATE" | "android.permission.READ_PHONE_NUMBERS" => {
                    Some("phone")
                }
                "android.permission.READ_CONTACTS" => Some("contacts"),
                "android.permission.RECORD_AUDIO" => Some("microphone"),
                "android.permission.CAMERA" => Some("camera"),
                "com.google.android.gms.permission.AD_ID" => Some("adid"),
                _ => None,
            } {
                hits.insert((kind, n.clone()));
            }
        }
        if child.tag != "queries" {
            continue;
        }
        for q in &child.children {
            if q.tag == "package"
                && let Some(p) = q.attrs.get("android:name")
                && valid(p)
            {
                queries.insert(p);
            }
            if q.tag == "intent"
                && q.children.iter().any(|a| {
                    a.tag == "action"
                        && a.attrs
                            .get("android:name")
                            .is_some_and(|s| s == "android.net.VpnService")
                })
            {
                hits.insert(("vpnQuery", "queries/intent/android.net.VpnService".into()));
            }
        }
    }
    if !queries.is_empty() {
        hits.insert(("targeted", queries.len().to_string()));
    }
    json!({"permissions":requested,"queries":queries,"signals":hits})
}

fn digest(path: &Path) -> R<String> {
    let mut h = Sha256::new();
    std::io::copy(&mut fs::File::open(path).map_err(err)?, &mut h).map_err(err)?;
    Ok(format!("{:x}", h.finalize()))
}

fn apk_set(paths: &[PathBuf], expected: Option<&str>) -> R<Value> {
    if paths.is_empty() || paths.len() > PARTS {
        return Err("Expected base APK and up to 127 splits".into());
    }
    let mut parts = BTreeMap::new();
    let mut identity = None;
    let mut input = 0;
    let mut expanded = 0;
    let mut report_bytes = 0;
    let mut dex_count = 0;
    let mut native = false;
    for path in paths {
        if stopped() {
            return Err("cancelled".into());
        }
        let size = fs::metadata(path).map_err(err)?.len();
        if size == 0 || size > MAX_INPUT - input {
            return Err("Empty APK or set exceeds 2 GiB".into());
        }
        input += size;
        let root = apk_manifest::read(path)?;
        let p = root
            .attrs
            .get("package")
            .filter(|p| valid(p))
            .ok_or("Missing package")?;
        let key = (
            p.clone(),
            root.attrs.get("android:versionCode").cloned(),
            root.attrs.get("android:versionCodeMajor").cloned(),
        );
        let split = root.attrs.get("split").cloned().unwrap_or_default();
        if expected.is_some_and(|id| id != p)
            || identity.as_ref().is_some_and(|k| k != &key)
            || parts.contains_key(&split)
            || (!split.is_empty() && !valid(&split))
        {
            return Err("APK package, version or split mismatch".into());
        }
        identity = Some(key);
        let mut dexes = vec![];
        let mut zip = zip::ZipArchive::new(fs::File::open(path).map_err(err)?).map_err(err)?;
        let mut manifests = 0;
        for i in 0..zip.len() {
            if stopped() {
                return Err("cancelled".into());
            }
            let entry = zip.by_index(i).map_err(err)?;
            let name = entry.name().to_owned();
            if name == "AndroidManifest.xml" {
                manifests += 1;
            }
            if name.ends_with(".so") {
                native = true;
            }
            if !name
                .strip_prefix("classes")
                .and_then(|s| s.strip_suffix(".dex"))
                .is_some_and(|s| s.bytes().all(|b| b.is_ascii_digit()))
            {
                continue;
            }
            dex_count += 1;
            if dex_count > 256 || entry.size() > MAX_DEX - expanded || name.len() > 64 {
                return Err("DEX set exceeds limit".into());
            }
            let bytes = archive::read_dex(entry)?;
            expanded += bytes.len() as u64;
            if expanded > MAX_DEX {
                return Err("DEX set exceeds 512 MiB".into());
            }
            dexes.push(dex_report(&bytes, &name)?);
        }
        if manifests != 1 {
            return Err("Ambiguous manifest".into());
        }
        let part = json!({"split":split,"sha256":digest(path)?,"bytes":size,"manifest":manifest(&root),"dex":dexes});
        report_bytes += serde_json::to_vec(&part).map_err(err)?.len();
        if report_bytes > 4 * 1024 * 1024 {
            return Err("Report exceeds 4 MiB".into());
        }
        parts.insert(split, part);
    }
    if !parts.contains_key("") {
        return Err("Base APK required".into());
    }
    let (package, version, major) = identity.ok_or("Missing package")?;
    let result = json!({"package":package,"versionCode":version,"versionCodeMajor":major,
        "parts":parts.into_values().collect::<Vec<_>>(),"dexCount":dex_count,"nativeLibraries":native});
    if serde_json::to_vec(&result).map_err(err)?.len() > 4 * 1024 * 1024 {
        return Err("Report exceeds 4 MiB".into());
    }
    Ok(result)
}

pub(super) fn installed(
    t: &mut impl Transport,
    s: &str,
    user: u32,
    generation: u32,
    p: &str,
) -> R<Value> {
    if !valid(p) || s.is_empty() {
        return Err("Invalid target".into());
    }
    let check = |t: &mut _| -> R<()> {
        if identity::generations(t, s)?.get(&user) != Some(&generation) {
            return Err("Android profile was replaced".into());
        }
        Ok(())
    };
    check(t)?;
    let paths = lab::apk_paths(t, s, user, p)?;
    if paths.len() > PARTS {
        return Err("Too many splits".into());
    }
    let temp = tempfile::tempdir().map_err(err)?;
    let mut local = vec![];
    let mut size = 0;
    for (i, remote) in paths.iter().enumerate() {
        if stopped() {
            return Err("cancelled".into());
        }
        let path = temp.path().join(format!("{i}.apk"));
        lab::copy_apk(t, s, remote, &path)?;
        size += fs::metadata(&path).map_err(err)?.len();
        if size > MAX_INPUT {
            return Err("APK set exceeds 2 GiB".into());
        }
        local.push(path);
    }
    let report = apk_set(&local, Some(p))?;
    if lab::apk_paths(t, s, user, p)? != paths {
        return Err("APK set changed during inspection".into());
    }
    check(t)?;
    Ok(report)
}

pub(super) fn choose() -> R<Value> {
    #[cfg(windows)]
    let paths = picker::privacy_files(PARTS)?;
    #[cfg(not(windows))]
    let paths = rfd::FileDialog::new()
        .add_filter("APK / split APK / DEX", &["apk", "dex"])
        .pick_files()
        .ok_or("cancelled")?;
    files(&paths)
}

pub(super) fn files(paths: &[PathBuf]) -> R<Value> {
    if paths.is_empty() || paths.len() > PARTS {
        return Err("Invalid selection".into());
    }
    let temp = tempfile::tempdir().map_err(err)?;
    let mut local = vec![];
    let mut left = MAX_INPUT;
    for (i, path) in paths.iter().enumerate() {
        if stopped() {
            return Err("cancelled".into());
        }
        if !fs::symlink_metadata(path).map_err(err)?.is_file() {
            return Err("Regular files only".into());
        }
        let input = fs::File::open(path).map_err(err)?;
        let ext = path
            .extension()
            .and_then(|s| s.to_str())
            .unwrap_or_default();
        if paths.len() == 1 && ext.eq_ignore_ascii_case("dex") {
            let bytes = archive::read_dex(input)?;
            let dex = dex_report(&bytes, "DEX")?;
            return Ok(
                json!({"package":null,"dexCount":1,"parts":[{"split":null,"sha256":dex["sha256"],"bytes":bytes.len(),"dex":[dex]}]}),
            );
        }
        if !ext.eq_ignore_ascii_case("apk") {
            return Err("Select APK files or one DEX".into());
        }
        let target = temp.path().join(format!("{i}.apk"));
        let mut out = fs::File::create(&target).map_err(err)?;
        let bytes = std::io::copy(&mut input.take(left + 1), &mut out).map_err(err)?;
        out.flush().map_err(err)?;
        left = left.checked_sub(bytes).ok_or("APK set exceeds 2 GiB")?;
        local.push(target);
    }
    apk_set(&local, None)
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn exact_owner_and_sdk_boundaries() {
        let mut h = Evidence::new();
        member(&mut h, "Lapp/Fake;", Some("getInstalledPackages"));
        member(&mut h, "Lcom/adjust/sdkFake/A;", None);
        member(&mut h, "Lcom/adjust/sdk/A;", Some("start"));
        assert!(h.is_empty());
        member(
            &mut h,
            "Landroid/content/pm/PackageManager;",
            Some("getInstalledPackages"),
        );
        member(&mut h, "Lcom/adjust/sdk/A;", None);
        assert!(h.iter().any(|(k, _)| *k == "inventory"));
        assert!(h.iter().any(|(k, _)| *k == "sdk"));
    }
    #[test]
    fn visibility_is_not_a_vpn_service_declaration() {
        let node = |tag: &str, name: &str, children: Vec<Node>| Node {
            tag: tag.into(),
            attrs: BTreeMap::from([("android:name".into(), name.into())]),
            children,
        };
        let action = || node("action", "android.net.VpnService", vec![]);
        let service = node(
            "service",
            "Vpn",
            vec![node("intent-filter", "", vec![action()])],
        );
        let mut root = node("manifest", "", vec![node("application", "", vec![service])]);
        assert_eq!(manifest(&root)["signals"], json!([]));
        root.children.push(node(
            "queries",
            "",
            vec![node("intent", "", vec![action()])],
        ));
        root.children.push(node(
            "uses-permission",
            "android.permission.QUERY_ALL_PACKAGES",
            vec![],
        ));
        assert_eq!(manifest(&root)["signals"].as_array().unwrap().len(), 2);
    }
    #[test]
    fn malformed_dex_and_mixed_files() {
        let tmp = tempfile::tempdir().unwrap();
        let path = tmp.path().join("input.dex");
        fs::write(&path, b"broken").unwrap();
        assert!(files(std::slice::from_ref(&path)).is_err());
        assert!(files(&[path.clone(), path]).is_err());
    }
}
