use crate::{R, Scan, Transport, firmware, shell};
use serde_json::{Value, json};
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
    family!("Polestar", ["polestar"], [], ["com.polestar."]),
    family!("Google", ["google"], [], ["com.google."]),
    family!(
        "HMD",
        ["hmd", "nokia", "hmd global"],
        [],
        ["com.hmd.", "com.nokia.", "com.evenwell."]
    ),
    family!(
        "TCL",
        ["tcl", "tct (alcatel)", "alcatel", "tct"],
        [],
        ["com.tcl.", "com.tct.", "com.alcatel."]
    ),
    family!("Fairphone", ["fairphone"], [], ["com.fairphone."]),
    family!("BlackBerry", ["blackberry"], [], ["com.blackberry."]),
    family!("Panasonic", ["panasonic"], [], ["com.panasonic."]),
    family!("Kyocera", ["kyocera"], [], ["jp.kyocera.", "com.kyocera."]),
    family!(
        "Fujitsu",
        ["fujitsu"],
        [],
        ["com.fujitsu.", "jp.co.fujitsu."]
    ),
    family!("Blackview", ["blackview"], [], ["com.blackview."]),
    family!("Razer", ["razer"], [], ["com.razer."]),
    family!("Gigaset", ["gigaset"], [], ["com.gigaset."]),
    family!("Wiko", ["wiko"], [], ["com.wiko."]),
    family!("Hisense", ["hisense"], [], ["com.hisense."]),
    family!("Honeywell", ["honeywell"], [], ["com.honeywell."]),
    family!("Zebra", ["zebra"], [], ["com.zebra.", "com.symbol."]),
    family!("Datalogic", ["datalogic"], [], ["com.datalogic."]),
    family!("Volvo", ["volvo", "volvo cars"], [], ["com.volvocars."]),
    family!("Renault", ["renault"], [], ["com.renault."]),
    family!("Ford", ["ford"], [], ["com.ford."]),
    family!("Amazon", ["amazon"], [], ["com.amazon."]),
    family!(
        "XREAL",
        ["xreal", "nreal"],
        [],
        ["com.xreal.", "com.nreal."]
    ),
    family!("PICO", ["pico", "pico interactive"], [], ["com.picovr."]),
    family!("Crosscall", ["crosscall"], [], ["com.crosscall."]),
];
pub fn component(p: &str) -> Option<&'static str> {
    match p {
        "com.tcl.android.launcher"
        | "com.lge.launcher3"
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
        | "com.tcl.fota.system"
        | "com.vivo.updater" => Some("profile / update service"),
        _ => None,
    }
}
pub const IDENTITY: [&str; 8] = [
    "ro.product.brand",
    "ro.product.manufacturer",
    "ro.build.fingerprint",
    "ro.product.vendor.brand",
    "ro.product.vendor.manufacturer",
    "ro.product.system.brand",
    "ro.product.odm.brand",
    "ro.vendor.build.fingerprint",
];
pub fn catalog() -> Value {
    let profiles=FAMILIES.iter().map(|f|json!({"family":f.name,"brands":f.brands,"properties":f.keys,"prefixes":f.prefixes})).collect::<Vec<_>>();
    json!({"mode":"oem_catalog","families":profiles,"count":profiles.len(),"identityKeys":IDENTITY})
}

/// Offline evidence never reaches a command processor or a device. Absent keys
/// are explicitly empty, rather than supplied by the host or a cached scan.
pub fn offline(sample: Option<&str>) -> R<Value> {
    let mut result = catalog();
    let Some(text) = sample else {
        return Ok(result);
    };
    if text.chars().count() > 4096 || text.lines().count() > 128 {
        return Err("OEM sample too large".into());
    }
    let mut d = Scan::default();
    let mut supplied = std::collections::BTreeSet::new();
    for key in IDENTITY
        .into_iter()
        .chain(FAMILIES.iter().flat_map(|f| f.keys.iter().copied()))
    {
        d.props.insert(key.into(), String::new());
    }
    for line in text.lines().map(str::trim).filter(|s| !s.is_empty()) {
        let (key, value) = line.split_once('=').ok_or("Expected key=value")?;
        let key = key.trim();
        let value = value.trim();
        let slot = d.props.get_mut(key).ok_or("Unsupported OEM property")?;
        if !supplied.insert(key)
            || value.is_empty()
            || value.len() > 512
            || value.chars().any(char::is_control)
        {
            return Err("Invalid or duplicate OEM property".into());
        }
        *slot = value.to_owned();
    }
    if supplied.is_empty() {
        return Err("Expected at least one OEM property".into());
    }
    struct Offline;
    impl Transport for Offline {
        fn run(&mut self, _: &[&str]) -> R<String> {
            Err("Offline".into())
        }
    }
    result["simulation"] = detect(&mut Offline, &d);
    result["simulation"]["supplied"] = json!(supplied);
    result["simulation"]["simulated"] = json!(true);
    Ok(result)
}

pub fn detect(t: &mut impl Transport, d: &Scan) -> Value {
    let mut evidence = json!({});
    let mut signals = vec![];
    let mut missing = vec![];
    let mut unreadable = vec![];
    let mut families = std::collections::BTreeSet::new();
    for key in IDENTITY {
        let Some(value) = d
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
            .filter(|v| firmware::readable(v.split('/').next().unwrap_or_default()).is_some())
        else {
            missing.push(key);
            continue;
        };
        let brand = value.split('/').next().unwrap_or("").trim();
        let family = identify(brand);
        if let Some(f) = family {
            families.insert(f.name);
            evidence[key] = json!(brand.to_ascii_lowercase());
        }
        signals.push(json!({"key":key,"value":brand,"family":family.map(|f|f.name)}));
    }
    // Scan already collected a few skin properties. Probe the full allowlist
    // only when there is no brand, otherwise read just the candidate families.
    let mut skins = std::collections::BTreeSet::new();
    let mut skin_errors = vec![];
    for f in FAMILIES {
        for &k in f.keys {
            let raw = if let Some(v) = d.props.get(k) {
                v.clone()
            } else if families.is_empty() || families.contains(f.name) {
                match shell(t, &d.serial, &format!("getprop {k}")) {
                    Ok(v) => v,
                    Err(_) => {
                        skin_errors.push(k);
                        continue;
                    }
                }
            } else {
                continue;
            };
            if let Some(value) = firmware::readable(&raw) {
                skins.insert(f.name);
                evidence[k] = json!(value);
            }
        }
    }
    let candidates = if families.is_empty() {
        &skins
    } else {
        &families
    };
    let matched = FAMILIES
        .iter()
        .find(|f| candidates.len() == 1 && candidates.contains(f.name));
    let mismatch = !families.is_empty() && !skins.is_subset(&families);
    let mut components = json!({});
    for p in d.users.iter().flat_map(|u| u.rows.keys()) {
        if let Some(reason) = component(p) {
            components[p] = json!(reason)
        }
    }
    let matches = signals.iter().filter(|v| v["family"].is_string()).count();
    let basis = match (families.len(), matches, skins.len()) {
        (0, _, 0) => "unknown",
        (0, _, 1) => "firmwareProperty",
        (1, 1, _) => "single",
        (1, _, _) => "consistent",
        _ => "conflict",
    };
    json!({"family":matched.map_or("Unknown",|f|f.name),"evidence":evidence,"prefixes":matched.map(|f|f.prefixes).unwrap_or_default(),"components":components,"signals":signals,"families":families,"conflict":candidates.len()>1,"firmwareFamilies":skins,"firmwareMismatch":mismatch,"firmwareUnreadable":skin_errors,"basis":basis,"missing":missing,"unreadable":unreadable})
}
fn identify(value: &str) -> Option<&'static Family> {
    let id = value.split('/').next()?.trim().to_ascii_lowercase();
    FAMILIES.iter().find(|f| f.brands.contains(&id.as_str()))
}
#[cfg(test)]
mod tests {
    use super::*;
    struct Stub;
    impl Transport for Stub {
        fn run(&mut self, a: &[&str]) -> R<String> {
            assert_eq!(a[3], "getprop");
            Ok(" UNKNOWN ".into())
        }
    }
    #[test]
    fn catalog_has_unique_aliases_and_distinguishes_property_fallback() {
        let mut aliases = std::collections::BTreeSet::new();
        assert!(FAMILIES.len() >= 35);
        for family in FAMILIES {
            for brand in family.brands {
                assert!(aliases.insert(brand));
            }
        }
        let mut d = Scan::default();
        d.props
            .insert("ro.miui.ui.version.name".into(), "14".into());
        assert_eq!(detect(&mut Stub, &d)["basis"], "firmwareProperty");
        d.props
            .insert("ro.product.manufacturer".into(), "Nokia".into());
        d.props
            .insert("ro.product.vendor.brand".into(), "HMD".into());
        let v = detect(&mut Stub, &d);
        assert_eq!(v["family"], "HMD");
        assert_eq!(v["basis"], "consistent");
        d.props.insert("ro.product.odm.brand".into(), "TCL".into());
        let v = detect(&mut Stub, &d);
        assert_eq!(v["basis"], "conflict");
        assert_eq!(v["families"], json!(["HMD", "TCL"]));
        assert!(component("com.tcl.android.launcher").is_some());
        assert!(component("com.tcl.android.launcher.hotapp").is_none());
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
    fn ambiguous_sources_do_not_select_prefixes() {
        let mut d = Scan::default();
        for (k, v) in [
            ("ro.product.brand", " NULL "),
            ("ro.build.fingerprint", "unknown/sim"),
            ("ro.build.version.oneui", " ? "),
            ("ro.build.version.magic", " 8 "),
            ("ro.oxygen.version", "15"),
        ] {
            d.props.insert(k.into(), v.into());
        }
        let v = detect(&mut Stub, &d);
        assert_eq!(v["family"], "Unknown");
        assert_eq!(v["signals"], json!([]));
        assert_eq!(v["firmwareFamilies"], json!(["Honor", "OnePlus"]));
        assert_eq!(v["evidence"]["ro.build.version.magic"], "8");
        assert_eq!(v["basis"], "conflict");
        assert_eq!(v["conflict"], true);
        assert_eq!(v["prefixes"], json!([]));
        d.props.insert("ro.product.brand".into(), "Samsung".into());
        let v = detect(&mut Stub, &d);
        assert_eq!(v["family"], "Samsung");
        assert_eq!(v["firmwareMismatch"], true);
        d.props
            .insert("ro.product.vendor.brand".into(), "Honor".into());
        let v = detect(&mut Stub, &d);
        assert_eq!(v["family"], "Unknown");
        assert_eq!(v["prefixes"], json!([]));
    }

    #[test]
    fn offline_samples_cannot_probe_arbitrary_properties() {
        for sample in [
            "",
            "ro.serialno=private",
            "ro.product.brand=Samsung\nro.product.brand=Honor",
            "ro.product.brand=\u{0000}",
        ] {
            assert!(offline(Some(sample)).is_err());
        }
        let v = offline(Some(
            "ro.product.brand=Samsung\nro.product.vendor.brand=Honor",
        ))
        .unwrap();
        assert_eq!(v["simulation"]["basis"], "conflict");
        assert_eq!(v["simulation"]["prefixes"], json!([]));
        assert_eq!(v["simulation"]["simulated"], true);
        assert!(offline(None).unwrap().get("simulation").is_none());
    }
}
