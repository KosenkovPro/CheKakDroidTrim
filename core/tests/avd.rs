//! Read-only by default. A hosted disposable AVD can opt into a reversible package test.
use trim_core::{Adb, Status, Transport, devices, health, scan, shell};

struct ConflictingRead<'a, T> {
    inner: &'a mut T,
    disabled_reads: usize,
}

impl<T: Transport> Transport for ConflictingRead<'_, T> {
    fn run(&mut self, args: &[&str]) -> trim_core::R<String> {
        let mut output = self.inner.run(args)?;
        if args.ends_with(&["pm", "list", "packages", "-s", "-d", "--user", "0"]) {
            self.disabled_reads += 1;
            if self.disabled_reads == 1 {
                output.push_str("\npackage:android\n");
            }
        }
        Ok(output)
    }
}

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
    check_counters(&mut t, serial, api);
    // A cold boot may switch packages between the four PackageManager queries.
    // Preserve the failed snapshot and require independent, complete new evidence.
    let mut d = scan(&mut t, serial).unwrap();
    if d.users.iter().any(|u| !u.conflicts.is_empty()) {
        let diagnostic = health::diagnose(&mut t, &d, 0);
        let evidence = serde_json::to_value(&diagnostic).unwrap();
        println!("Cold boot inventory conflict: {evidence}");
        assert_ne!(diagnostic.verdict, health::State::Ok);
        assert!(d.users.iter().all(|u| u.issues.is_empty()));
        assert!(evidence["inventory"].as_array().is_some_and(
            |rows| !rows.is_empty() && rows.iter().all(|row| row["recheck"] == "consistent")
        ));
        std::thread::sleep(std::time::Duration::from_secs(2));
        let fresh = scan(&mut t, serial).unwrap();
        assert_eq!(fresh.current, d.current);
        assert_eq!(
            fresh.props.get("ro.build.fingerprint"),
            d.props.get("ro.build.fingerprint")
        );
        assert!(
            fresh
                .users
                .iter()
                .all(|u| u.conflicts.is_empty() && u.issues.is_empty())
        );
        d = fresh;
    }
    assert_eq!(d.sdk, Some(api));
    assert_eq!(d.current, Some(0));
    let identities = trim_core::identity::generations(&mut t, serial).unwrap();
    assert_eq!(identities.get(&0), Some(&0));
    assert!(
        d.users
            .iter()
            .all(|u| u.id.is_some_and(|id| identities.contains_key(&id)))
    );
    println!(
        "API {api}: user serials confirmed for {} profiles",
        d.users.len()
    );
    let owner = d.users.iter().find(|u| u.id == Some(0)).unwrap();
    println!(
        "API {api}, packages {}, issues {:?}",
        owner.rows.len(),
        owner.issues
    );
    assert!(owner.issues.is_empty());
    assert_eq!(owner.rows.get("android"), Some(&Status::Enabled));
    let report = health::diagnose(&mut t, &d, 0);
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

    // Alter only a local copy of one response. Android stays unmodified.
    let mut simulated = ConflictingRead {
        inner: &mut t,
        disabled_reads: 0,
    };
    let inconsistent = scan(&mut simulated, serial).unwrap();
    let report = health::diagnose(&mut simulated, &inconsistent, 0);
    assert_eq!(simulated.disabled_reads, 2);
    let evidence = serde_json::to_value(&report).unwrap();
    println!("Simulated inventory conflict: {}", evidence["inventory"]);
    assert_eq!(report.verdict, health::State::Unknown);
    assert_eq!(evidence["inventory"][0]["profile"], 0);
    assert_eq!(evidence["inventory"][0]["conflicts"]["1111"], 1);
    assert_eq!(evidence["inventory"][0]["recheck"], "consistent");
    if std::env::var("TRIM_ROUNDTRIP").as_deref() == Ok("1") {
        assert_eq!(
            std::env::var("RUNNER_ENVIRONMENT").as_deref(),
            Ok("github-hosted")
        );
        assert_eq!(
            std::env::var("GITHUB_WORKFLOW").as_deref(),
            Ok("Android emulator matrix")
        );
        assert_eq!(
            std::env::var("GITHUB_REPOSITORY").as_deref(),
            Ok("KosenkovPro/CheKakDroidTrim")
        );
        roundtrip(&mut t, serial, api);
    }
}

struct Denied<'a, T>(&'a mut T, &'static str);
impl<T: Transport> Transport for Denied<'_, T> {
    fn run(&mut self, args: &[&str]) -> trim_core::R<String> {
        if args.last() == Some(&self.1) {
            return Err("Permission denied".into());
        }
        self.0.run(args)
    }
}
fn check_counters(t: &mut impl Transport, s: &str, api: u32) {
    use trim_core::counters::{Issue, read};
    let first = read(t, s);
    let no_cpu = read(&mut Denied(t, "/proc/stat"), s);
    let no_net = read(&mut Denied(t, "/proc/net/dev"), s);
    let clean = read(t, s);
    std::thread::sleep(std::time::Duration::from_secs(1));
    let end = read(t, s);
    assert_eq!(first.utilization(&no_cpu), Err(Issue::Denied));
    assert_eq!(no_cpu.utilization(&clean), Err(Issue::Denied));
    assert_eq!(no_net.rates(&clean), Err(Issue::Denied));
    let cpu = clean.utilization(&end);
    let net = clean.rates(&end);
    println!("API {api} counters CPU {cpu:?} network {net:?}");
    match cpu {
        Ok(v) => {
            assert!((0.0..=100.0).contains(&v));
            assert!(no_net.utilization(&end).is_ok())
        }
        Err(e) => assert!(matches!(e, Issue::Denied | Issue::Unavailable)),
    }
    match net {
        Ok((a, b)) => {
            assert!(a.is_finite() && b.is_finite() && a >= 0. && b >= 0.);
            assert!(no_cpu.rates(&end).is_ok())
        }
        Err(e) => assert!(matches!(e, Issue::Denied | Issue::Unavailable)),
    }
    assert!(cpu.is_ok() || net.is_ok());
}

// Only a built-in game or screensaver is eligible. No uninstall, clear,
// force-stop, profile creation, root access or third-party package.
fn roundtrip(t: &mut impl Transport, serial: &str, api: u32) {
    use Status::{Disabled, Enabled};
    use trim_core::{
        actions::{self, Caps, Goal},
        identity, package_flags,
    };

    let before = scan(t, serial).unwrap();
    let owner = before.users.iter().find(|u| u.id == Some(0)).unwrap();
    assert!(owner.issues.is_empty());
    let package = [
        "com.android.egg",
        "com.android.dreams.basic",
        "com.android.dreams.phototable",
    ]
    .into_iter()
    .find(|p| owner.rows.get(*p) == Some(&Enabled))
    .expect("No eligible test package");
    let flags = |t: &mut _| package_flags(t, serial, 0, package).unwrap();
    let original = flags(t);
    assert_eq!(original["installed"], "true");
    assert!(matches!(original["enabled"].as_str(), "0" | "1"));
    let boot = |t: &mut _| shell(t, serial, "cat /proc/sys/kernel/random/boot_id").unwrap();
    let first_boot = boot(t);
    assert!(!first_boot.is_empty());
    let check = |t: &mut _, state| {
        assert_eq!(
            devices(t).unwrap(),
            [(serial.to_string(), "device".to_string())]
        );
        assert_eq!(shell(t, serial, "getprop ro.kernel.qemu").unwrap(), "1");
        assert_eq!(
            shell(t, serial, "getprop ro.build.version.sdk").unwrap(),
            api.to_string()
        );
        assert_eq!(identity::generations(t, serial).unwrap().get(&0), Some(&0));
        let current = scan(t, serial).unwrap();
        assert_eq!(current.current, Some(0));
        assert_eq!(
            current.props.get("ro.build.fingerprint"),
            before.props.get("ro.build.fingerprint")
        );
        let profile = current.users.iter().find(|u| u.id == Some(0)).unwrap();
        assert!(profile.issues.is_empty());
        assert_eq!(profile.rows.get(package), Some(&state));
        Ok::<(), String>(())
    };
    let caps = Caps::read(t, serial);
    let disable = Goal {
        user: 0,
        package: package.into(),
        from: Enabled,
        to: Disabled,
        stop: false,
        clear: false,
    };
    let restore = Goal {
        from: Disabled,
        to: Enabled,
        ..disable.clone()
    };
    let mut planned = before.clone();
    planned
        .users
        .iter_mut()
        .find(|u| u.id == Some(0))
        .unwrap()
        .rows
        .insert(package.into(), Disabled);
    assert_eq!(
        actions::plan(&before, &disable, &caps).unwrap(),
        [format!("pm disable-user --user 0 {package}")]
    );
    assert_eq!(
        actions::plan(&planned, &restore, &caps).unwrap(),
        [format!("pm enable --user 0 {package}")]
    );
    assert_eq!(
        actions::execute_checked(t, &before, &disable, &caps, check).unwrap(),
        Disabled
    );
    let disabled = flags(t);
    assert_eq!(disabled["enabled"], "3");
    assert_eq!(disabled["installed"], "true");
    check(t, Disabled).unwrap();
    println!(
        "API {api} package {package} verified enabled {} -> 3 before reboot",
        original["enabled"]
    );
    let restarted = actions::reboot(t, serial, || false).unwrap();
    assert_ne!(boot(t), first_boot);
    assert_eq!(flags(t)["enabled"], "3");
    check(t, Disabled).unwrap();
    assert!(actions::plan(&restarted, &disable, &caps).is_err());
    let caps = Caps::read(t, serial);
    assert_eq!(
        actions::execute_checked(t, &restarted, &restore, &caps, check).unwrap(),
        Enabled
    );
    check(t, Enabled).unwrap();
    let restored = flags(t);
    assert_eq!(restored["installed"], "true");
    assert_eq!(restored["enabled"], "1");
    println!(
        "API {api} package {package} verified disable, reboot, stale plan rejection and enable. Android enabled {} -> 3 -> 1",
        original["enabled"]
    );
    if original["enabled"] == "0" {
        check(t, Enabled).unwrap();
        shell(t, serial, &format!("pm default-state --user 0 {package}")).unwrap();
        assert_eq!(flags(t)["enabled"], "0");
        check(t, Enabled).unwrap();
        println!("API {api} restored default enabled flag via test cleanup");
    }
}
