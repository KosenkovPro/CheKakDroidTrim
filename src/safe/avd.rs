//! Opt-in tests against one disposable Api36 instance. Never select a default device.
use super::*;
use std::cell::Cell;

const S: &str = "emulator-5584";
const A: &str = "com.android.egg";
const B: &str = "com.android.dreams.basic";

fn adb() -> impl Transport {
    Adb {
        path: "adb".into(),
        cancelled: || false,
        report: |_: &str, _: u128, _: i32, _: usize, _: &str, _: &str| {},
    }
}

fn inspect(expected: [Status; 2]) -> Scan {
    assert_eq!(std::env::var("TRIM_SAFE_AVD").as_deref(), Ok(S));
    let mut t = adb();
    assert_eq!(devices(&mut t).unwrap(), vec![(S.into(), "device".into())]);
    for (prop, value) in [
        ("ro.kernel.qemu", "1"),
        ("ro.boot.qemu.avd_name", "Api36"),
        ("ro.build.version.sdk", "36"),
        ("sys.boot_completed", "1"),
    ] {
        assert_eq!(
            shell(&mut t, S, &format!("getprop {prop}")).unwrap().trim(),
            value
        );
    }
    let d = scan(&mut t, S).unwrap();
    for (id, status) in [A, B].into_iter().zip(expected) {
        assert_eq!(profile(&d, 0).unwrap().rows.get(id), Some(&status));
    }
    d
}

struct Link<'a, T> {
    inner: T,
    online: &'a Cell<bool>,
    drop_reply: bool,
    cancel_client: bool,
    writes: Vec<String>,
}

impl<T: Transport> Transport for Link<'_, T> {
    fn run(&mut self, args: &[&str]) -> R<String> {
        if !self.online.get() {
            return Err("lab offline".into());
        }
        assert!(args.starts_with(&["-s", S]) || args == ["devices", "-l"]);
        if let ["-s", S, "shell", "pm", op, ..] = args
            && matches!(*op, "uninstall" | "clear" | "disable-user")
        {
            let cmd = args[3..].join(" ");
            assert!(
                [A, B]
                    .iter()
                    .any(|id| cmd == format!("pm disable-user --user 0 {id}")),
                "{cmd}"
            );
            self.writes.push(cmd);
            if self.cancel_client {
                assert_eq!(args.last(), Some(&A));
                // Keep the command's response pending. An independent ADB client
                // must observe the write before the production transport kills
                // its own client. No shared server or emulator is terminated.
                let observed = Cell::new(false);
                let mut client = Adb {
                    path: "adb".into(),
                    cancelled: || {
                        if !observed.get() {
                            let disabled = shell(
                                &mut adb(),
                                S,
                                "pm list packages -d --user 0 com.android.egg",
                            );
                            observed.set(disabled.as_deref() == Ok("package:com.android.egg"));
                        }
                        observed.get()
                    },
                    report: |_: &str, _: u128, _: i32, _: usize, _: &str, _: &str| {},
                };
                let result = client.run(&[
                    "-s",
                    S,
                    "shell",
                    "pm disable-user --user 0 com.android.egg >/dev/null && sleep 10",
                ]);
                assert!(observed.get());
                return result;
            }
            let reply = self.inner.run(args)?;
            if self.drop_reply {
                self.online.set(false);
                return Err("lab lost write reply".into());
            }
            return Ok(reply);
        }
        self.inner
            .run(args)
            .inspect_err(|e| eprintln!("ADB {args:?}: {e}"))
    }
}

#[test]
#[ignore = "TRIM_SAFE_AVD=emulator-5584, disposable Api36 only, changes profile 0"]
fn drift_and_lost_write_reply() {
    for case in [
        Case::Cancel,
        Case::Drift,
        Case::Reject,
        Case::LostReply,
        Case::Offline,
    ] {
        exercise(case);
    }
}

#[derive(Debug, PartialEq)]
enum Case {
    Drift,
    Reject,
    LostReply,
    Offline,
    Cancel,
}
fn exercise(case: Case) {
    use Case::*;
    let lose = matches!(case, LostReply | Offline | Cancel);
    let offline = case == Offline;
    let d = inspect([Enabled; 2]);
    let dir = tempfile::tempdir().unwrap();
    fs::create_dir(dir.path().join("logs")).unwrap();
    guard::change(dir.path(), S, "advanced").unwrap();
    let online = Cell::new(true);
    let connected = Cell::new(true);
    let mut t = Link {
        inner: adb(),
        online: &online,
        drop_reply: matches!(case, LostReply | Offline),
        cancel_client: case == Cancel,
        writes: vec![],
    };
    let mut rollback = Link {
        inner: adb(),
        online: if offline { &online } else { &connected },
        drop_reply: false,
        cancel_client: false,
        writes: vec![],
    };
    let req = Request {
        user: 0,
        packages: vec![A.into(), B.into()],
        to: Uninstalled,
        snapshot: None,
    };
    let report = run(&mut t, &mut rollback, &d, dir.path(), req, |_| {
        assert!(!lose);
        inspect([Disabled; 2]);
        if case == Reject {
            return Err("lab rejected removal".into());
        }
        shell(&mut adb(), S, &format!("pm enable --user 0 {B}"))?;
        inspect([Disabled, Enabled]);
        Ok(())
    })
    .unwrap();
    assert_eq!(report["applied"], false);
    assert_eq!(
        report["error"],
        if case == Cancel {
            "cancelled"
        } else if lose {
            "lab lost write reply"
        } else if case == Reject {
            "lab rejected removal"
        } else {
            "Batch state changed: com.android.dreams.basic"
        }
    );
    assert_eq!(t.writes.len(), if lose { 1 } else { 2 });
    assert_eq!(report["recovery"]["complete"], !offline);
    assert_eq!(report["recovery"]["verified"], !offline);
    if offline {
        let current = inspect([Disabled, Enabled]);
        online.set(true);
        let req = Request {
            user: 0,
            packages: vec![A.into()],
            to: Enabled,
            snapshot: Some(report["snapshot"].as_str().unwrap().into()),
        };
        let restored = run(
            &mut t,
            &mut rollback,
            &current,
            dir.path(),
            req,
            |_| unreachable!(),
        )
        .unwrap();
        assert_eq!(restored["recovery"]["complete"], true);
    }
    inspect([Enabled; 2]);
    println!("PASS {case:?} writes={:?} both enabled", t.writes);
}
