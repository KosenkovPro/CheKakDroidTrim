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
#[derive(Clone, Copy, Debug)]
enum Identity {
    All,
    Single(&'static str),
    Pair(&'static str, &'static str, bool),
}
impl Identity {
    fn observed(self, key: &str) -> R<bool> {
        match self {
            Self::All => Ok(false),
            Self::Single(a) | Self::Pair(a, _, _) if key == a => Ok(false),
            Self::Pair(_, b, conflict) if key == b => Ok(conflict),
            _ => Err("denied".into()),
        }
    }
}
struct Replay<'a> {
    tape: &'a Tape,
    brand: &'a str,
    package: &'a str,
    scenario: &'a str,
    identity: Identity,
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
        if a.last() == Some(&"android.intent.category.HOME")
            && self.package.ends_with(".example.home")
        {
            return Ok(format!("{}/.Home", self.package));
        }
        if a.get(3) == Some(&"getprop") {
            if oem::IDENTITY.contains(&a[4]) {
                let brand = if self.identity.observed(a[4])? {
                    if self.brand == "google" {
                        "samsung"
                    } else {
                        "google"
                    }
                } else {
                    self.brand
                };
                return Ok(if a[4].ends_with("fingerprint") {
                    format!("{brand}/test/emulator:1")
                } else {
                    brand.to_ascii_uppercase()
                });
            }
            return self
                .tape
                .0
                .get(&key(a))
                .cloned()
                .unwrap_or_else(|| Err("denied".into()));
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
        ("hmd", "HMD", "com.hmd.example.home"),
        ("tcl", "TCL", "com.tcl.android.launcher"),
        ("fairphone", "Fairphone", "com.fairphone.example.home"),
        ("blackberry", "BlackBerry", "com.blackberry.example.home"),
        ("panasonic", "Panasonic", "com.panasonic.example.home"),
        ("kyocera", "Kyocera", "jp.kyocera.example.home"),
        ("fujitsu", "Fujitsu", "com.fujitsu.example.home"),
        ("blackview", "Blackview", "com.blackview.example.home"),
        ("razer", "Razer", "com.razer.example.home"),
        ("gigaset", "Gigaset", "com.gigaset.example.home"),
        ("wiko", "Wiko", "com.wiko.example.home"),
        ("hisense", "Hisense", "com.hisense.example.home"),
        ("honeywell", "Honeywell", "com.honeywell.example.home"),
        ("zebra", "Zebra", "com.zebra.example.home"),
        ("datalogic", "Datalogic", "com.datalogic.example.home"),
        ("crosscall", "Crosscall", "com.crosscall.example.home"),
    ];
    assert_eq!(
        cases.len(),
        oem::catalog()["count"].as_u64().unwrap() as usize
    );
    assert_eq!(
        cases
            .iter()
            .map(|c| c.1)
            .collect::<std::collections::BTreeSet<_>>()
            .len(),
        cases.len()
    );
    let mut identities = vec![Identity::All];
    for (i, &first) in oem::IDENTITY.iter().enumerate() {
        identities.push(Identity::Single(first));
        for &second in &oem::IDENTITY[i + 1..] {
            for conflicting in [false, true] {
                identities.push(Identity::Pair(first, second, conflicting));
            }
        }
    }
    assert_eq!(identities.len(), 65);
    let mut passed = 0;
    for (brand, family, package) in cases {
        for &identity in &identities {
            for scenario in ["normal", "roles-denied", "restricted", "active-vpn"] {
                let mut replay = Replay {
                    tape: &tape,
                    brand,
                    package,
                    scenario,
                    identity,
                };
                let d = scan(&mut replay, &serial).unwrap();
                let result = oem::audit(&mut replay, &d);
                let (basis, keys) = match identity {
                    Identity::All => ("consistent", oem::IDENTITY.to_vec()),
                    Identity::Single(key) => ("single", vec![key]),
                    Identity::Pair(a, b, true) => ("conflict", vec![a, b]),
                    Identity::Pair(a, b, false) => ("consistent", vec![a, b]),
                };
                assert_eq!(
                    result["family"],
                    if basis == "conflict" {
                        "Unknown"
                    } else {
                        family
                    }
                );
                assert!(
                    result["families"]
                        .as_array()
                        .unwrap()
                        .iter()
                        .any(|v| v == family)
                );
                assert_eq!(result["conflict"], basis == "conflict");
                assert_eq!(result["basis"], basis);
                assert_eq!(
                    result["families"].as_array().unwrap().len(),
                    if basis == "conflict" { 2 } else { 1 }
                );
                assert_eq!(
                    result["unreadable"].as_array().unwrap().len(),
                    8 - keys.len()
                );
                assert_eq!(
                    result["signals"]
                        .as_array()
                        .unwrap()
                        .iter()
                        .map(|s| s["key"].as_str().unwrap())
                        .collect::<Vec<_>>(),
                    keys
                );
                let static_id = !package.ends_with(".example.home");
                assert_eq!(guard::critical(package), static_id);
                let mut active = BTreeMap::new();
                if scenario == "restricted" {
                    assert!(
                        result["profiles"]
                            .as_array()
                            .unwrap()
                            .iter()
                            .any(|p| p["user"] == 999 && p["roleProbeSkipped"] == true)
                    );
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
                        .find(|r| r["package"] == package);
                    if scenario == "roles-denied" && !static_id {
                        assert!(entry.is_none());
                    } else {
                        let entry = entry.unwrap();
                        assert_eq!(entry["differentState"], real.users.len() > 1);
                        if !static_id {
                            let roles = profile["roles"][package].as_str().unwrap();
                            assert!(roles.split(", ").any(|role| role == "home"));
                            assert_eq!(entry["reason"], roles);
                            active.insert(package.to_owned(), roles.to_owned());
                        }
                    }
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
                        if static_id || !active.is_empty() {
                            assert_eq!(
                                guard::check(mode, &g, &[], &active).unwrap_err(),
                                "Critical system role"
                            );
                        } else {
                            assert!(guard::check("read", &g, &[], &active).is_err());
                        }
                    }
                    g.from = to;
                    g.to = Status::Enabled;
                    assert!(guard::check("safe", &g, &[], &BTreeMap::new()).is_ok());
                }
                passed += 1;
            }
        }
    }
    assert_eq!(passed, cases.len() * identities.len() * 4);
    println!(
        "API {expected} simulated: {} families x 65 identity patterns x 4 role/profile scenarios = {passed} PASS",
        cases.len()
    );
}
