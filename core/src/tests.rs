use super::*;
#[test]
#[ignore]
fn emulator() {
    let mut t = Adb {
        path: "adb".into(),
        cancelled: || false,
        report: |a: &str, b: u128, c: i32, d: usize, e: &str, _: &str| {
            println!("{a} {b} {c} {d} {e}")
        },
    };
    for _ in 0..2 {
        let start = Instant::now();
        let d = scan(&mut t, "emulator-5584").unwrap();
        println!(
            "{:?} {:?} {:?} {:?} {:?}",
            start.elapsed(),
            d.sdk,
            d.issues,
            d.users[0].counts,
            d.users[0].issues
        );
        assert!(d.users[0].rows.values().any(|v| *v == Enabled))
    }
    assert_eq!(
        package_flags(&mut t, "emulator-5584", 0, "com.android.egg").unwrap()["installed"],
        "true"
    )
}
pub(crate) struct Fake;
impl Transport for Fake {
    fn run(&mut self, a: &[&str]) -> R<String> {
        if a == ["devices", "-l"] {
            return Ok("A device\nB unauthorized\nC offline".into());
        }
        assert_eq!(&a[..3], ["-s", "A", "shell"]);
        Ok(match a[3..].join(" ").as_str() {
            "pm list users" => "UserInfo{10:A:10}\r\n UserInfo{999:W:20}",
            "am get-current-user" => "10",
            "pm list packages -s -u --user 10" => "package:a\r\npackage:b\npackage:c",
            "pm list packages -s --user 10" => "package:a\npackage:b",
            "pm list packages -s -e --user 10" => "package:a",
            "pm list packages -s -d --user 10" => "package:b",
            s if s.ends_with("999") => return Err("denied".into()),
            _ => "?",
        }
        .into())
    }
}
#[test]
fn huawei() {
    let d = scan(&mut Fake, "A").unwrap();
    assert_eq!(d.sdk, None);
    assert_eq!(d.current, Some(10));
    assert!(d.users[1].work);
    assert!(!d.users[1].issues.is_empty());
    assert_eq!(
        d.users[0].rows.values().copied().collect::<Vec<_>>(),
        [Enabled, Disabled, Uninstalled]
    );
    assert!(scan(&mut Fake, "B").is_err());
    assert!(failure("Failure [policy]").is_some());
    assert_eq!(
        failure(
            "adb: failed to install: Failure [INSTALL_FAILED_INSUFFICIENT_STORAGE: Failed to override installation location]"
        ),
        Some("INSTALL_FAILED_INSUFFICIENT_STORAGE")
    );
    assert_eq!(failure("package:install_failed_insufficient_storage"), None);
}
#[test]
#[ignore = "Disposable Api36 emulator only"]
fn transitions() {
    use crate::actions::*;
    let mut t = Adb {
        path: "adb".into(),
        cancelled: || false,
        report: |a: &str, _: u128, _: i32, _: usize, e: &str, w: &str| println!("{a} {e} {w}"),
    };
    let s = "emulator-5584";
    assert_eq!(
        t.run(&["-s", s, "shell", "getprop", "ro.boot.qemu.avd_name"])
            .unwrap()
            .lines()
            .next(),
        Some("Api36")
    );
    let caps = Caps::read(&mut t, s);
    for (from, to) in [
        (Enabled, Disabled),
        (Disabled, Enabled),
        (Enabled, Uninstalled),
        (Uninstalled, Enabled),
    ] {
        let d = scan(&mut t, s).unwrap();
        assert_eq!(d.sdk, Some(36));
        let g = Goal {
            user: 0,
            package: "com.android.egg".into(),
            from,
            to,
            stop: to == Disabled,
            clear: to == Disabled,
        };
        assert_eq!(execute(&mut t, &d, &g, &caps), Ok(to));
    }
}
#[test]
#[ignore = "Disposable Api36 emulator only"]
fn reboot_emulator() {
    let mut t = Adb {
        path: "adb".into(),
        cancelled: || false,
        report: |_: &str, _: u128, _: i32, _: usize, _: &str, _: &str| {},
    };
    let s = "emulator-5584";
    assert_eq!(
        shell(&mut t, s, "getprop ro.boot.qemu.avd_name").as_deref(),
        Ok("Api36")
    );
    let d = crate::actions::reboot(&mut t, s, || false).unwrap();
    assert_eq!(d.sdk, Some(36));
}
#[test]
#[ignore = "Disposable API 26 emulator on port 5586 only"]
fn oreo() {
    use crate::actions::*;
    let mut t = Adb {
        path: "adb".into(),
        cancelled: || false,
        report: |a: &str, _: u128, c: i32, n: usize, e: &str, _: &str| println!("{a} {c} {n} {e}"),
    };
    let s = "emulator-5586";
    assert_eq!(
        shell(&mut t, s, "getprop ro.kernel.qemu").as_deref(),
        Ok("1")
    );
    let c = Caps::read(&mut t, s);
    for (from, to) in [(Enabled, Disabled), (Disabled, Enabled)] {
        let d = scan(&mut t, s).unwrap();
        assert_eq!(d.sdk, Some(26));
        let g = Goal {
            user: 0,
            package: "com.android.egg".into(),
            from,
            to,
            stop: to == Disabled,
            clear: false,
        };
        assert!(
            plan(
                &d,
                &Goal {
                    to: Uninstalled,
                    ..g.clone()
                },
                &c
            )
            .is_err()
        );
        assert_eq!(execute(&mut t, &d, &g, &c), Ok(to));
    }
}
#[test]
fn broken_inventory() {
    struct Partial;
    impl Transport for Partial {
        fn run(&mut self, a: &[&str]) -> R<String> {
            if a.contains(&"-e") {
                return Err("timeout".into());
            }
            Fake.run(a)
        }
    }
    let d = scan(&mut Partial, "A").unwrap();
    assert!(d.users[0].rows.values().all(|v| *v == Unknown));
    assert_eq!(d.users[0].rows.len(), 3);
    assert!(!valid("com.foo;ls"));
    assert!(!valid("-s"));
    assert!(valid("org.Example_demo-1"));
}
#[test]
fn aborted_transport() {
    let mut t = Adb {
        path: "missing".into(),
        cancelled: || true,
        report: |_: &str, _: u128, _: i32, _: usize, e: &str, _: &str| assert_eq!(e, "cancelled"),
    };
    assert_eq!(devices(&mut t), Err("cancelled".into()));
}
#[test]
#[ignore = "Disconnects the disposable Api36 twin on port 5588"]
fn twins() {
    use crate::actions::*;
    let mut t = Adb {
        path: "adb".into(),
        cancelled: || false,
        report: |_: &str, _: u128, _: i32, _: usize, _: &str, _: &str| {},
    };
    let (a, b) = ("emulator-5588", "emulator-5584");
    for s in [a, b] {
        assert_eq!(
            shell(&mut t, s, "getprop ro.boot.qemu.avd_name").as_deref(),
            Ok("Api36")
        );
    }
    assert!(
        shell(&mut t, b, "pm list users")
            .unwrap()
            .contains("10:TrimLab:")
    );
    let first = scan(&mut t, a).unwrap();
    let second = scan(&mut t, b).unwrap();
    assert_eq!(
        first.props["ro.product.model"],
        second.props["ro.product.model"]
    );
    assert_eq!(first.users.len(), 1);
    assert_eq!(second.users.len(), 2);
    let pkg = "com.android.egg";
    let g = Goal {
        user: 0,
        package: pkg.into(),
        from: Enabled,
        to: Disabled,
        stop: true,
        clear: false,
    };
    let caps = Caps::read(&mut t, a);
    struct Disconnect<'a>(&'a mut dyn Transport, bool);
    impl Transport for Disconnect<'_> {
        fn run(&mut self, argv: &[&str]) -> R<String> {
            assert_eq!(&argv[..2], ["-s", "emulator-5588"]);
            assert!(!argv.contains(&"force-stop"));
            let out = self.0.run(argv)?;
            if argv.contains(&"disable-user") {
                self.0.run(&["-s", "emulator-5588", "emu", "kill"])?;
                self.1 = true;
                thread::sleep(Duration::from_secs(3))
            }
            Ok(out)
        }
    }
    let mut fault = Disconnect(&mut t, false);
    assert!(execute(&mut fault, &first, &g, &caps).is_err());
    assert!(fault.1);
    assert!(scan(&mut t, a).is_err());
    let after = scan(&mut t, b).unwrap();
    for u in &after.users {
        assert_eq!(u.rows[pkg], Enabled)
    }
}
#[test]
#[ignore = "Deletes and restores com.android.egg only on disposable Api36"]
fn two_users() {
    use crate::actions::*;
    let mut t = Adb {
        path: "adb".into(),
        cancelled: || false,
        report: |_: &str, _: u128, _: i32, _: usize, _: &str, _: &str| {},
    };
    let s = "emulator-5584";
    assert_eq!(
        shell(&mut t, s, "getprop ro.boot.qemu.avd_name").as_deref(),
        Ok("Api36")
    );
    assert!(
        shell(&mut t, s, "pm list users")
            .unwrap()
            .contains("10:TrimLab:")
    );
    let c = Caps::read(&mut t, s);
    let pkg = "com.android.egg";
    for (user, from, to) in [
        (10, Enabled, Uninstalled),
        (0, Enabled, Uninstalled),
        (10, Uninstalled, Disabled),
        (10, Disabled, Enabled),
        (0, Uninstalled, Enabled),
    ] {
        let d = scan(&mut t, s).unwrap();
        let g = Goal {
            user,
            package: pkg.into(),
            from,
            to,
            stop: false,
            clear: false,
        };
        assert_eq!(execute(&mut t, &d, &g, &c), Ok(to));
        let after = scan(&mut t, s).unwrap();
        for u in &after.users {
            let old = d.users.iter().find(|x| x.id == u.id).unwrap();
            assert_eq!(
                u.rows[pkg],
                if u.id == Some(user) {
                    to
                } else {
                    old.rows[pkg]
                }
            );
        }
    }
}
#[test]
#[ignore = "Disposable Pixel_7 API 37 only"]
fn modern() {
    use crate::actions::*;
    let mut t = Adb {
        path: "adb".into(),
        cancelled: || false,
        report: |a: &str, _: u128, c: i32, n: usize, e: &str, _: &str| println!("{a} {c} {n} {e}"),
    };
    let s = "emulator-5590";
    assert_eq!(
        shell(&mut t, s, "getprop ro.boot.qemu.avd_name").as_deref(),
        Ok("Pixel_7")
    );
    assert_eq!(
        shell(&mut t, s, "getprop ro.kernel.qemu").as_deref(),
        Ok("1")
    );
    let c = Caps::read(&mut t, s);
    for (from, to) in [(Enabled, Disabled), (Disabled, Enabled)] {
        let d = scan(&mut t, s).unwrap();
        assert_eq!(d.sdk, Some(37));
        let g = Goal {
            user: 0,
            package: "com.android.egg".into(),
            from,
            to,
            stop: false,
            clear: false,
        };
        assert_eq!(execute(&mut t, &d, &g, &c), Ok(to));
    }
}
#[test]
fn discovery_and_unknown_scope() {
    struct NoProfiles;
    impl Transport for NoProfiles {
        fn run(&mut self, a: &[&str]) -> R<String> {
            if a == ["devices", "-l"] {
                return Ok("List of devices attached\r\n192.0.2.1:5555 device model:Test\noffline-test offline\nu unauthorized\nr recovery\n".into());
            }
            assert_eq!(&a[..3], ["-s", "192.0.2.1:5555", "shell"]);
            assert!(!a.contains(&"--user"));
            if a.ends_with(&["list", "users"]) {
                return Err("denied".into());
            }
            if a.contains(&"packages") {
                return Ok(if a.contains(&"-d") {
                    ""
                } else {
                    "package:demo"
                }
                .into());
            }
            Ok("".into())
        }
    }
    assert_eq!(devices(&mut NoProfiles).unwrap().len(), 4);
    let d = scan(&mut NoProfiles, "192.0.2.1:5555").unwrap();
    assert_eq!(d.users[0].id, None);
    assert_eq!(d.users[0].rows["demo"], Enabled);
}

// A real subprocess exercises pipe handling, exit status, cancellation and redaction.
// It cannot call a device or launch adb.
#[test]
fn transport_isolated_subprocess() {
    let dir = std::env::temp_dir().join(format!(
        "trim-host-{}-{}",
        std::process::id(),
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos()
    ));
    std::fs::create_dir(&dir).unwrap();
    let src = dir.join("fixture.rs");
    let bin = dir.join(format!("fixture{}", std::env::consts::EXE_SUFFIX));
    std::fs::write(&src,r#"
fn main() {
    let args = std::env::args().skip(1).collect::<Vec<_>>().join(" ");
    match args.as_str() {
        "-s A shell pm help" => {
            eprintln!("usage: pm list\n  pm enable [--user USER] PACKAGE\n  pm hide --user USER PACKAGE");
            std::process::exit(1)
        }
        "-s A shell cmd package help" => {
            for _ in 0..12 { println!("install-existing --user USER PACKAGE"); }
            std::process::exit(255)
        }
        "-s A shell ps -A -o PID,RSS,NAME" => println!("PID RSS NAME\n55 4 app.offline"),
        "-s A shell dumpsys package demo" => println!("Package [demo]\n  Failed to compile: historical"),
        "pair localhost:1234" => {
            let mut line = String::new();
            std::io::stdin().read_line(&mut line).unwrap();
            match line.as_str() {
                "987654\n" => eprintln!("Error: invalid code 987654"),
                "012345\n" => println!("Paired 012345"),
                _ => panic!("unexpected pairing input"),
            }
        }
        "-s A shell logcat" => eprintln!("Permission Denial: private message"),
        "-s A install-multiple a b" => std::process::exit(255),
        "-s A pull data" => std::thread::sleep(std::time::Duration::from_secs(5)),
        "devices -l" => println!("A device\nB offline"),
        _ => println!("Failure [TEST]"),
    }
}
"#).unwrap();
    assert!(
        Command::new("rustc")
            .arg(&src)
            .arg("-o")
            .arg(&bin)
            .status()
            .unwrap()
            .success()
    );
    let events = std::cell::RefCell::new(vec![]);
    let stop = std::cell::Cell::new(false);
    let cancel_running = std::cell::Cell::new(false);
    let mut transport = Adb {
        path: bin.to_str().unwrap().into(),
        cancelled: || {
            let was = stop.get();
            if cancel_running.get() {
                stop.set(true);
            }
            was
        },
        report: |stage: &str, _: u128, code: i32, lines: usize, status: &str, warn: &str| {
            events.borrow_mut().push((
                stage.to_string(),
                code,
                lines,
                status.to_string(),
                warn.to_string(),
            ));
        },
    };
    assert_eq!(devices(&mut transport).unwrap()[1].1, "offline");
    assert_eq!(
        shell(&mut transport, "A", "pm help").unwrap(),
        "enable [--user USER] PACKAGE\nhide --user USER PACKAGE"
    );
    assert_eq!(
        shell(&mut transport, "A", "cmd package help")
            .unwrap()
            .lines()
            .count(),
        12
    );
    assert!(shell(&mut transport, "A", "ps -A -o PID,RSS,NAME").is_ok());
    assert!(shell(&mut transport, "A", "dumpsys package demo").is_ok());
    assert_eq!(
        transport
            .run(&["pair", "localhost:1234", "987654"])
            .unwrap_err(),
        "error"
    );
    assert_eq!(shell(&mut transport, "A", "logcat").unwrap_err(), "denied");
    assert_eq!(
        transport
            .run(&["-s", "A", "install-multiple", "a", "b"])
            .unwrap_err(),
        "exit 255"
    );
    assert_eq!(
        shell(&mut transport, "A", "unexpected").unwrap_err(),
        "failure"
    );
    assert_eq!(
        transport
            .run(&["pair", "localhost:1234", "012345"])
            .unwrap(),
        "Paired ******"
    );
    cancel_running.set(true);
    assert_eq!(
        transport.run(&["-s", "A", "pull", "data"]).unwrap_err(),
        "cancelled"
    );
    assert_eq!(devices(&mut transport).unwrap_err(), "cancelled");
    let recorded = events.borrow();
    assert_eq!(recorded.len(), 12);
    assert_eq!(recorded[5].0, "pair");
    assert_eq!(recorded[7].0, "install-multiple");
    assert_eq!(recorded[9].0, "pair");
    assert_eq!(recorded[10].0, "pull");
    assert!(!format!("{recorded:?}").contains("012345"));
    assert!(!format!("{recorded:?}").contains("987654"));
    assert!(!format!("{recorded:?}").contains("private message"));
    std::fs::remove_file(bin).unwrap();
    std::fs::remove_file(src).unwrap();
    std::fs::remove_dir_all(dir).unwrap();
}

#[test]
fn package_flags_are_scoped_to_exact_package_and_profile() {
    struct Dump;
    impl Transport for Dump {
        fn run(&mut self, a: &[&str]) -> R<String> {
            assert_eq!(a, ["-s", "A", "shell", "dumpsys", "package", "demo"]);
            Ok("Package [demo.other]\n User 10: installed=false\nPackage [demo]\n User 0: installed=false\n User 10: installed=true hidden=false suspended=true random=1\n User 11: hidden=false\nPackage [third]\n User 11: installed=true".into())
        }
    }
    let flags = package_flags(&mut Dump, "A", 10, "demo").unwrap();
    assert_eq!(flags["installed"], "true");
    assert_eq!(flags["hidden"], "false");
    assert_eq!(flags["suspended"], "true");
    assert!(!flags.contains_key("random"));
    assert!(package_flags(&mut Dump, "A", 11, "demo").is_err());
    assert!(package_flags(&mut Dump, "A", 10, "bad name").is_err());
}
