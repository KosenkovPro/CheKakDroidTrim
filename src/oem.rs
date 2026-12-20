use super::*;
// Package prefixes are hints for review, never proof of a system role.
struct Family {
    name: &'static str,
    brands: &'static [&'static str],
    keys: &'static [&'static str],
    prefixes: &'static [&'static str],
}
macro_rules! family {
    ($name:expr,$b:expr,$k:expr,$p:expr) => {
        Family {
            name: $name,
            brands: &$b,
            keys: &$k,
            prefixes: &$p,
        }
    };
}
const FAMILIES: &[Family] = &[
    family!(
        "Samsung",
        ["samsung"],
        ["ro.build.version.oneui"],
        ["com.samsung.", "com.sec.", "com.samsungapps."]
    ),
    family!(
        "Xiaomi",
        ["xiaomi", "poco", "redmi"],
        ["ro.mi.os.version.name", "ro.miui.ui.version.name"],
        ["com.xiaomi.", "com.miui.", "com.redmi."]
    ),
    family!(
        "Honor",
        ["honor", "hihonor"],
        ["ro.build.version.magic"],
        ["com.hihonor.", "com.honor.", "com.huawei."]
    ),
    family!(
        "Huawei",
        ["huawei"],
        ["ro.build.version.emui"],
        ["com.huawei.", "com.hicloud."]
    ),
    family!(
        "OnePlus",
        ["oneplus"],
        ["ro.oxygen.version"],
        ["net.oneplus.", "com.oneplus.", "com.oplus.", "com.coloros."]
    ),
    family!(
        "realme",
        ["realme"],
        ["ro.build.version.realmeui"],
        ["com.realme.", "com.oplus.", "com.coloros."]
    ),
    family!(
        "OPPO",
        ["oppo", "oplus"],
        ["ro.build.version.oplusrom", "ro.build.version.opporom"],
        ["com.oppo.", "com.oplus.", "com.coloros."]
    ),
    family!(
        "vivo",
        ["vivo", "iqoo"],
        ["ro.vivo.os.version", "ro.vivo.os.name"],
        ["com.vivo.", "com.bbk.", "com.iqoo."]
    ),
    family!(
        "Motorola",
        ["motorola", "moto"],
        ["ro.mot.build.version.full"],
        ["com.motorola.", "com.lenovo."]
    ),
    family!(
        "Lenovo",
        ["lenovo"],
        ["ro.zui.version"],
        ["com.lenovo.", "com.zui."]
    ),
    family!(
        "Sony",
        ["sony"],
        ["ro.semc.version.fs_revision"],
        ["com.sony.", "com.sonyericsson.", "com.sonymobile."]
    ),
    family!("ASUS", ["asus"], ["ro.asus.build.version"], ["com.asus."]),
    family!(
        "Transsion",
        ["tecno", "infinix", "itel", "transsion"],
        ["ro.tranos.version"],
        ["com.transsion.", "com.itel.", "com.infinix.", "com.tecno."]
    ),
    family!(
        "Nothing",
        ["nothing", "cmf"],
        ["ro.nothing.version.id"],
        ["com.nothing."]
    ),
    family!(
        "Meizu",
        ["meizu"],
        ["ro.build.display.flyme_id"],
        ["com.meizu.", "com.flyme."]
    ),
    family!("LG", ["lg", "lge", "lg electronics"], [], ["com.lge."]),
    family!("HTC", ["htc"], [], ["com.htc."]),
    family!(
        "ZTE",
        ["zte", "nubia", "redmagic"],
        [],
        ["com.zte.", "cn.nubia."]
    ),
    family!("Sharp", ["sharp"], [], ["jp.co.sharp.", "com.sharp."]),
    family!("Google", ["google"], [], ["com.google."]),
];
pub fn component(p: &str) -> Option<&'static str> {
    match p {
        "com.lge.launcher3"
        | "com.htc.launcher"
        | "com.zte.mifavor.launcher"
        | "jp.co.sharp.android.home"
        | "com.sec.android.app.launcher"
        | "com.miui.home"
        | "com.huawei.android.launcher"
        | "com.hihonor.android.launcher"
        | "com.oppo.launcher"
        | "com.coloros.launcher"
        | "com.oplus.launcher"
        | "com.oneplus.launcher"
        | "com.bbk.launcher2"
        | "com.vivo.launcher"
        | "com.motorola.launcher3"
        | "com.sonyericsson.home"
        | "com.sonymobile.home"
        | "com.asus.launcher"
        | "com.transsion.XOSLauncher"
        | "com.transsion.hilauncher"
        | "com.nothing.launcher"
        | "com.zui.launcher"
        | "com.meizu.flyme.launcher"
        | "com.google.android.apps.nexuslauncher" => Some("launcher"),
        "com.samsung.android.honeyboard"
        | "com.sec.android.inputmethod"
        | "com.huawei.ohos.inputmethod"
        | "com.google.android.inputmethod.latin"
        | "com.sohu.inputmethod.sogouoem" => Some("keyboard"),
        "com.huawei.systemmanager"
        | "com.hihonor.systemmanager"
        | "com.miui.securitycenter"
        | "com.miui.securitycore"
        | "com.miui.guardprovider"
        | "com.oplus.safecenter"
        | "com.coloros.safecenter"
        | "com.vivo.permissionmanager"
        | "com.iqoo.secure"
        | "com.meizu.safe"
        | "com.samsung.android.lool"
        | "com.transsion.phonemaster" => Some("security manager"),
        "com.miui.packageinstaller"
        | "com.samsung.android.packageinstaller"
        | "com.huawei.appinstaller"
        | "com.oplus.packageinstaller"
        | "com.vivo.packageinstaller"
        | "com.miui.permissioncontroller" => Some("installer / permissions"),
        "com.samsung.android.incallui"
        | "com.samsung.android.dialer"
        | "com.android.incallui"
        | "com.huawei.contacts"
        | "com.oplus.contacts"
        | "com.vivo.dialer" => Some("phone / contacts"),
        "com.samsung.android.knox.containercore"
        | "com.samsung.android.knox.containeragent"
        | "com.samsung.knox.securefolder"
        | "com.miui.securityadd"
        | "com.huawei.android.hwouc"
        | "com.hihonor.android.hwouc"
        | "com.oplus.ota"
        | "com.wssyncmldm"
        | "com.motorola.ccc.ota"
        | "com.vivo.updater" => Some("profile / update service"),
        _ => None,
    }
}
pub fn detect(t: &mut impl Transport, d: &Scan) -> Value {
    let mut evidence = json!({});
    let mut matched = None;
    for key in [
        "ro.product.brand",
        "ro.product.manufacturer",
        "ro.build.fingerprint",
        "ro.product.vendor.brand",
        "ro.product.vendor.manufacturer",
        "ro.product.system.brand",
        "ro.product.odm.brand",
        "ro.vendor.build.fingerprint",
    ] {
        if let Some(raw) = d.props.get(key) {
            let value = raw
                .split('/')
                .next()
                .unwrap_or("")
                .trim()
                .to_ascii_lowercase();
            if let Some(f) = identify(&value) {
                matched = Some(f);
                evidence[key] = json!(value);
                break;
            }
        }
    }
    if matched.is_none() {
        matched = FAMILIES.iter().find(|f| {
            f.keys
                .iter()
                .any(|k| d.props.get(*k).is_some_and(|s| !s.is_empty() && s != "?"))
        });
    }
    if let Some(f) = matched {
        for &k in f.keys {
            if let Some(v) = d
                .props
                .get(k)
                .cloned()
                .or_else(|| shell(t, &d.serial, &format!("getprop {k}")).ok())
                .filter(|v| !v.is_empty() && v != "?")
            {
                evidence[k] = json!(v)
            }
        }
    }
    let mut components = json!({});
    for p in d.users.iter().flat_map(|u| u.rows.keys()) {
        if let Some(reason) = component(p) {
            components[p] = json!(reason)
        }
    }
    json!({"family":matched.map_or("Unknown",|f|f.name),"evidence":evidence,"prefixes":matched.map(|f|f.prefixes).unwrap_or_default(),"components":components})
}
fn identify(value: &str) -> Option<&'static Family> {
    let id = value.split('/').next()?.trim().to_ascii_lowercase();
    FAMILIES.iter().find(|f| f.brands.contains(&id.as_str()))
}
pub fn audit(t: &mut impl Transport, d: &Scan) -> Value {
    let mut snapshot = d.clone();
    let mut signals = Vec::new();
    let mut missing = Vec::new();
    let mut families = std::collections::BTreeSet::new();
    let mut unreadable = vec![];
    for key in [
        "ro.product.brand",
        "ro.product.manufacturer",
        "ro.build.fingerprint",
        "ro.product.vendor.brand",
        "ro.product.vendor.manufacturer",
        "ro.product.system.brand",
        "ro.product.odm.brand",
        "ro.vendor.build.fingerprint",
    ] {
        let Some(value) = snapshot
            .props
            .get(key)
            .cloned()
            .or_else(|| match shell(t, &d.serial, &format!("getprop {key}")) {
                Ok(v) => Some(v),
                Err(_) => {
                    unreadable.push(key);
                    None
                }
            })
            .filter(|v| !v.is_empty() && v != "?")
        else {
            missing.push(key);
            continue;
        };
        let family = identify(&value).map(|f| f.name);
        if let Some(name) = family {
            families.insert(name);
        }
        signals.push(json!({"key":key,"value":value.split('/').next(),"family":family}));
        snapshot.props.insert(key.into(), value);
    }
    let detected = detect(t, &snapshot);
    let mut profiles = vec![];
    for u in &d.users {
        let complete = u.issues.is_empty() && u.id.is_some();
        let (roles, unavailable) = if let Some(id) = u.id.filter(|_| complete) {
            guard::role_report(t, &d.serial, id)
        } else {
            Default::default()
        };
        let mut protected = vec![];
        for (pkg, state) in &u.rows {
            let role = roles.get(pkg);
            if role.is_some() || guard::critical(pkg) {
                let divergent = d
                    .users
                    .iter()
                    .filter(|v| v.id != u.id && v.issues.is_empty())
                    .any(|v| v.rows.get(pkg).is_some_and(|s| s != state));
                protected.push(json!({"package":pkg,"state":state,"reason":role.map(String::as_str).or_else(||component(pkg)).unwrap_or("system"),"differentState":divergent}));
            }
        }
        profiles.push(json!({"user":u.id,"complete":complete,"work":u.work,"issues":u.issues,"protected":protected,"roles":roles,"unavailableRoles":unavailable,"roleProbeSkipped":!complete}));
    }
    json!({"family":detected["family"],"signals":signals,"missing":missing,"unreadable":unreadable,"families":families,"conflict":families.len()>1,"profiles":profiles,"sdk":d.sdk,"scope":"OEM audit"})
}

#[cfg(test)]
mod tests {
    use super::*;
    struct Stub;
    impl Transport for Stub {
        fn run(&mut self, a: &[&str]) -> R<String> {
            assert_eq!(a[3], "getprop");
            Ok("test".into())
        }
    }
    #[test]
    fn audit_handles_missing_roles_and_denied_profiles() {
        struct Denied;
        impl Transport for Denied {
            fn run(&mut self, a: &[&str]) -> R<String> {
                assert!(!a.contains(&"999"));
                Err("denied".into())
            }
        }
        let mut d = Scan::default();
        d.props
            .insert("ro.product.vendor.brand".into(), "POCO".into());
        d.users.push(Profile {
            id: Some(999),
            issues: vec!["denied".into()],
            ..Default::default()
        });
        let v = audit(&mut Denied, &d);
        assert_eq!(v["family"], "Xiaomi");
        assert_eq!(v["profiles"][0]["complete"], false);
        assert_eq!(v["missing"].as_array().unwrap().len(), 7);
    }
    #[test]
    fn families_and_aliases() {
        for family in FAMILIES {
            for brand in family.brands {
                let mut d = Scan::default();
                d.props
                    .insert("ro.product.brand".into(), brand.to_uppercase());
                assert_eq!(detect(&mut Stub, &d)["family"], family.name);
            }
        }
        let mut d = Scan::default();
        assert_eq!(detect(&mut Stub, &d)["family"], "Unknown");
        d.props
            .insert("ro.build.version.oneui".into(), "70000".into());
        assert_eq!(detect(&mut Stub, &d)["family"], "Samsung");
        d.props.insert("ro.product.brand".into(), "HONOR".into());
        assert_eq!(detect(&mut Stub, &d)["family"], "Honor");
    }
    #[test]
    fn protect_exact_ids_only() {
        for id in [
            "com.miui.packageinstaller",
            "com.oplus.launcher",
            "com.vivo.permissionmanager",
            "com.samsung.knox.securefolder",
            "com.hihonor.systemmanager",
        ] {
            assert!(guard::critical(id));
            assert!(!guard::critical(&format!("{id}.other")))
        }
    }
}
