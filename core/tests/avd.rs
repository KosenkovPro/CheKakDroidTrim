//! Read-only smoke test for isolated CI emulators.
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
    let d = scan(&mut t, serial).unwrap();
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
