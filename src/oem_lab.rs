//! Capture read-only responses in memory. Replay vendor variations without modifying an AVD.
use super::*;
use std::collections::BTreeMap;
#[derive(Default)]
struct Tape(BTreeMap<Vec<String>, R<String>>);
struct Capture<'a, T>(&'a mut T, &'a mut Tape);
fn key(args: &[&str]) -> Vec<String> {
    args.iter().map(|s| s.to_string()).collect()
}
impl<T: Transport> Transport for Capture<'_, T> {
    fn run(&mut self, a: &[&str]) -> R<String> {
        let result = self.0.run(a);
        self.1.0.insert(key(a), result.clone());
        result
    }
}
struct Replay<'a> {
    tape: &'a Tape,
    brand: &'a str,
    package: &'a str,
    scenario: &'a str,
}
impl Transport for Replay<'_> {
    fn run(&mut self, a: &[&str]) -> R<String> {
        if self.scenario == "restricted" {
            if a.ends_with(&["pm", "list", "users"]) {
                return Ok(format!(
                    "{}\n UserInfo{{999:Work:20}}",
                    self.tape.0[&key(a)].clone()?
                ));
            }
            if a.contains(&"999") {
                return Err("denied".into());
            }
        }
        if self.scenario == "roles-denied" && matches!(a.get(3), Some(&"settings" | &"cmd")) {
            return Err("denied".into());
        }
        if self.scenario == "active-vpn" && a.last() == Some(&"always_on_vpn_app") {
            return Ok("org.example.vpn".into());
        }
        if a.get(3) == Some(&"getprop") {
            if self.scenario == "vendor-only"
                && matches!(
                    a[4],
                    "ro.product.brand"
                        | "ro.product.manufacturer"
                        | "ro.build.fingerprint"
                        | "ro.product.system.brand"
                        | "ro.product.odm.brand"
                        | "ro.vendor.build.fingerprint"
                )
            {
                return Err("denied".into());
            }
            let value = match a[4] {
                "ro.product.brand"
                | "ro.product.manufacturer"
                | "ro.product.system.brand"
                | "ro.product.odm.brand" => self.brand,
                "ro.product.vendor.brand" | "ro.product.vendor.manufacturer"
                    if self.scenario == "mixed" =>
                {
                    "unknown"
                }
                "ro.product.vendor.brand" | "ro.product.vendor.manufacturer" => self.brand,
                "ro.vendor.build.fingerprint" if self.scenario == "mixed" => {
                    if self.brand == "google" {
                        "samsung/test"
                    } else {
                        "google/test"
                    }
                }
                "ro.vendor.build.fingerprint" | "ro.build.fingerprint" => {
                    return Ok(format!("{}/test/emulator:1", self.brand));
                }
                "ro.build.version.sdk"
                | "ro.build.version.release"
                | "ro.product.locale"
                | "ro.product.model"
                | "ro.build.version.incremental" => return self.tape.0[&key(a)].clone(),
                _ => return Err("denied".into()),
            };
            return Ok(value.into());
        }
        let mut value = self
            .tape
            .0
            .get(&key(a))
            .expect("unexpected command")
            .clone()?;
        if a.get(3..6) == Some(&["pm", "list", "packages"][..]) {
            let enabled = a.last() == Some(&"0");
            if (!a.contains(&"-d") && !a.contains(&"-e"))
                || (enabled && a.contains(&"-e"))
                || (!enabled && a.contains(&"-d"))
            {
                value.push_str(&format!("\npackage:{}", self.package));
                if self.scenario == "active-vpn" {
                    value.push_str("\npackage:org.example.vpn")
                }
            }
        }
        Ok(value)
    }
}
#[test]
#[ignore = "Read-only capture on an explicitly selected emulator, followed by OEM simulations"]
fn matrix() {
    let port = std::env::var("TRIM_AVD_PORT").unwrap();
    let expected = match port.as_str() {
        "5584" => 36,
        "5586" => 26,
        "5590" => 37,
        _ => panic!("AVD port"),
    };
    let serial = format!("emulator-{port}");
    let mut adb = Adb {
        path: "adb".into(),
        cancelled: || false,
        report: |_: &str, _: u128, _: i32, _: usize, _: &str, _: &str| {},
    };
    assert_eq!(
        shell(&mut adb, &serial, "getprop ro.kernel.qemu").unwrap(),
        "1"
    );
    let mut tape = Tape::default();
    let mut live = Capture(&mut adb, &mut tape);
    let real = scan(&mut live, &serial).unwrap();
    assert_eq!(real.sdk, Some(expected));
    assert!(
        real.users
            .iter()
            .any(|u| u.id == Some(0) && u.issues.is_empty())
    );
    let report = oem::audit(&mut live, &real);
    assert!(
        !report["profiles"][0]["protected"]
            .as_array()
            .unwrap()
            .is_empty()
    );
    println!(
        "API {expected} actual emulator: family {} signals {} profiles {}",
        report["family"],
        report["signals"].as_array().unwrap().len(),
        real.users.len()
    );
    let cases = [
        ("lge", "LG", "com.lge.launcher3"),
        ("htc", "HTC", "com.htc.launcher"),
        ("nubia", "ZTE", "com.zte.mifavor.launcher"),
        ("sharp", "Sharp", "jp.co.sharp.android.home"),
        ("samsung", "Samsung", "com.sec.android.app.launcher"),
        ("redmi", "Xiaomi", "com.miui.securitycenter"),
        ("honor", "Honor", "com.hihonor.systemmanager"),
        ("huawei", "Huawei", "com.huawei.android.launcher"),
        ("oneplus", "OnePlus", "com.oneplus.launcher"),
        ("realme", "realme", "com.oplus.safecenter"),
        ("oppo", "OPPO", "com.oppo.launcher"),
        ("iqoo", "vivo", "com.vivo.permissionmanager"),
        ("motorola", "Motorola", "com.motorola.ccc.ota"),
        ("lenovo", "Lenovo", "com.zui.launcher"),
        ("sony", "Sony", "com.sonymobile.home"),
        ("asus", "ASUS", "com.asus.launcher"),
        ("infinix", "Transsion", "com.transsion.XOSLauncher"),
        ("cmf", "Nothing", "com.nothing.launcher"),
        ("meizu", "Meizu", "com.meizu.safe"),
        ("google", "Google", "com.google.android.apps.nexuslauncher"),
    ];
    for (brand, family, package) in cases {
        for scenario in [
            "normal",
            "mixed",
            "vendor-only",
            "roles-denied",
            "restricted",
            "active-vpn",
        ] {
            let mut replay = Replay {
                tape: &tape,
                brand,
                package,
                scenario,
            };
            let d = scan(&mut replay, &serial).unwrap();
            let result = oem::audit(&mut replay, &d);
            assert_eq!(result["family"], family);
            assert_eq!(result["conflict"], scenario == "mixed");
            if scenario == "restricted" {
                assert!(
                    result["profiles"]
                        .as_array()
                        .unwrap()
                        .iter()
                        .any(|p| p["user"] == 999 && p["roleProbeSkipped"] == true)
                );
            }
            if scenario == "vendor-only" {
                assert!(!result["unreadable"].as_array().unwrap().is_empty());
            }
            for profile in result["profiles"].as_array().unwrap() {
                if profile["user"] == 999 {
                    continue;
                }
                if scenario == "roles-denied" {
                    assert_eq!(profile["unavailableRoles"].as_array().unwrap().len(), 14)
                }
                if scenario == "active-vpn" {
                    assert_eq!(profile["roles"]["org.example.vpn"], "always-on VPN");
                    assert!(
                        profile["protected"]
                            .as_array()
                            .unwrap()
                            .iter()
                            .any(|p| p["package"] == "org.example.vpn")
                    );
                }
                let entry = profile["protected"]
                    .as_array()
                    .unwrap()
                    .iter()
                    .find(|r| r["package"] == package)
                    .unwrap();
                assert_eq!(entry["differentState"], real.users.len() > 1);
            }
            for to in [Status::Disabled, Status::Uninstalled] {
                let mut g = Goal {
                    user: 0,
                    package: package.into(),
                    from: Status::Enabled,
                    to,
                    stop: false,
                    clear: false,
                };
                for mode in ["safe", "advanced", "expert"] {
                    assert!(guard::check(mode, &g, &[], &BTreeMap::new()).is_err());
                }
                g.from = to;
                g.to = Status::Enabled;
                assert!(guard::check("safe", &g, &[], &BTreeMap::new()).is_ok());
            }
        }
    }
    println!(
        "API {expected} simulated: {} families x 6 scenarios PASS",
        cases.len()
    );
}
