//! Read-only smoke test for isolated CI emulators.
use trim_core::{Adb, Status, devices, health, scan, shell};

#[test]
#[ignore = "Only the isolated TrimMatrix AVD on port 5592"]
fn system_inventory_and_health() {
    let api: u32 = std::env::var("TRIM_API").unwrap().parse().unwrap();
    assert!((26..=37).contains(&api));
    let serial = "emulator-5592";
    let mut t = Adb {
        path: "adb".into(),
        cancelled: || false,
        report: |_: &str, _: u128, _: i32, _: usize, _: &str, _: &str| {},
    };
    assert_eq!(
        devices(&mut t).unwrap(),
        [(serial.to_string(), "device".to_string())]
    );
    assert_eq!(
        shell(&mut t, serial, "getprop ro.kernel.qemu").unwrap(),
        "1"
    );
    assert_eq!(
        shell(&mut t, serial, "getprop ro.build.version.sdk").unwrap(),
        api.to_string()
    );
    let name = std::process::Command::new("adb")
        .args(["-s", serial, "emu", "avd", "name"])
        .output()
        .unwrap();
    assert!(name.status.success());
    assert_eq!(
        String::from_utf8_lossy(&name.stdout)
            .lines()
            .next()
            .unwrap()
            .trim(),
        format!("TrimMatrix{api}")
    );
    let d = scan(&mut t, serial).unwrap();
    assert_eq!(d.sdk, Some(api));
    assert_eq!(d.current, Some(0));
    let owner = d.users.iter().find(|u| u.id == Some(0)).unwrap();
    println!(
        "API {api}, packages {}, issues {:?}",
        owner.rows.len(),
        owner.issues
    );
    assert!(owner.issues.is_empty());
    assert_eq!(owner.rows.get("android"), Some(&Status::Enabled));
    let report = health::inspect(&mut t, &d, 0);
    println!("{}", serde_json::to_string(&report).unwrap());
    assert_eq!(report.checks.len(), 13);
    for key in [
        "adb",
        "boot",
        "profiles",
        "packageManager",
        "activityManager",
        "inputManager",
        "settings",
        "systemUi",
        "keyboard",
        "launcher",
    ] {
        assert_eq!(
            report.checks.iter().find(|c| c.key == key).unwrap().state,
            health::State::Ok,
            "{key}"
        );
    }
    assert_eq!(
        health::inspect(&mut t, &d, 900).verdict,
        health::State::Failed
    );
}
