//! Opt-in tests against one disposable Api36 instance. Never select a default device.
use super::*;
use std::cell::Cell;

const S: &str = "emulator-5584";
const A: &str = "com.android.egg";
const B: &str = "com.android.dreams.basic";
static AVD: std::sync::Mutex<()> = std::sync::Mutex::new(());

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
    changed_sdk: &'a Cell<bool>,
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
        if self.changed_sdk.get() && args == ["-s", S, "shell", "getprop", "ro.build.version.sdk"] {
            return Ok("35".into());
        }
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
    let _exclusive = AVD.lock().unwrap();
    for case in [
        Case::Cancel,
        Case::Drift,
        Case::Reject,
        Case::ChangedSdk,
        Case::LostReply,
        Case::Offline,
    ] {
        exercise(case);
    }
}

#[test]
#[ignore = "TRIM_SAFE_AVD=emulator-5584, disposable Api36 only, changes egg setting"]
fn default_setting_after_cancel_and_emergency() {
    let _exclusive = AVD.lock().unwrap();
    let d = inspect([Enabled; 2]);
    let initial = enabled_setting(&mut adb(), &d, 0, A).unwrap();
    assert!(initial <= 1);
    if initial == 1 {
        shell(&mut adb(), S, &format!("pm default-state --user 0 {A}")).unwrap();
    }
    for case in [Case::Cancel, Case::Offline] {
        assert_eq!(enabled_setting(&mut adb(), &d, 0, A), Some(0));
        exercise(case);
        assert_eq!(enabled_setting(&mut adb(), &d, 0, A), Some(0));
    }
    if initial == 1 {
        inspect([Enabled; 2]);
        shell(&mut adb(), S, &format!("pm enable --user 0 {A}")).unwrap();
    }
    assert_eq!(enabled_setting(&mut adb(), &d, 0, A), Some(initial));
}

#[test]
#[ignore = "TRIM_SAFE_AVD=emulator-5584, disposable Api36 only, disables and restores egg"]
fn confirmed_plan_and_selected_restore() {
    confirmed_restore(false);
}

#[test]
#[ignore = "TRIM_SAFE_AVD=emulator-5584, disposable Api36 only, disables and restores egg"]
fn confirmed_plan_and_full_restore() {
    confirmed_restore(true);
}

fn confirmed_restore(full: bool) {
    let _exclusive = AVD.lock().unwrap();
    inspect([Enabled; 2]);
    let tmp = tempfile::tempdir().unwrap();
    let dir = tmp.path();
    fs::create_dir(dir.join("logs")).unwrap();
    guard::change(dir, S, "safe").unwrap();
    let online = Cell::new(true);
    let mut t = Link {
        inner: adb(),
        changed_sdk: &Cell::new(false),
        online: &online,
        drop_reply: false,
        cancel_client: false,
        writes: vec![],
    };
    let mut call = |job: Value| {
        crate::dispatch::run(
            crate::dispatch::Context {
                id: 1,
                dir,
                serial: S,
                adb_path: "adb",
                event: &|_| {},
                confirm: &|_, _, _| unreachable!(),
            },
            serde_json::from_value(job).unwrap(),
            &mut t,
            &mut adb(),
        )
    };
    let binding = |scan: Value| {
        assert_eq!(scan["current"], 0);
        assert_eq!(scan["meta"]["profileGenerations"]["0"], 0);
        json!({"serial":S,"current":0,"sdk":scan["sdk"],
            "fingerprint":scan["props"]["ro.build.fingerprint"],"generations":{"0":0}})
    };
    let context = binding(call(json!({"kind":"Scan"})).unwrap());
    let goals = [goal(0, A, Enabled, Disabled)];
    let preview = call(json!({"kind":"Preview","context":context,"goals":goals})).unwrap();
    assert_eq!(
        preview[0]["Ok"][0],
        format!("pm disable-user --user 0 {A}"),
        "{preview}"
    );
    let apply = json!({"kind":"Apply","context":context,"goals":goals,"expert":false});
    for (field, invalid, reason) in [
        (
            "generations",
            json!({"0":1}),
            "Android profile was replaced",
        ),
        ("fingerprint", json!("different-build"), "Firmware changed"),
    ] {
        let mut stale = apply.clone();
        stale["context"][field] = invalid;
        assert_eq!(call(stale).unwrap_err(), reason);
        assert!(snapshots(dir, S).unwrap().is_empty());
        inspect([Enabled; 2]);
    }
    let result = call(apply).unwrap();
    assert_eq!(result[0]["result"]["Ok"], "Disabled", "{result}");
    inspect([Disabled, Enabled]);
    let context = binding(call(json!({"kind":"Scan"})).unwrap());
    let id = snapshots(dir, S).unwrap().remove(0);
    let job = if full {
        let saved = load_snapshot(dir, S, &id).unwrap();
        let source = selection::snapshot_source(&saved).unwrap();
        let restore = json!({"kind":"Apply","context":context,
            "goals":[goal(0,A,Disabled,Enabled)],"expert":false,
            "selection":{"full":{"id":id,"digest":source["digest"]}}});
        let mut stale = restore.clone();
        stale["selection"]["full"]["digest"] = json!("stale");
        assert_eq!(
            call(stale).unwrap_err(),
            "Snapshot changed since confirmation"
        );
        assert_eq!(snapshots(dir, S).unwrap().len(), 1);
        inspect([Disabled, Enabled]);
        restore
    } else {
        let request = json!({"serial":S,"user":0,"packages":[A],"snapshot":id});
        let plan = call(json!({"kind":"RestorePlan","request":request})).unwrap();
        assert_eq!(plan["profileIdentity"], "matched");
        json!({"kind":"Apply","context":context,"goals":plan["goals"],
        "selection":{"request":request,"digest":plan["digest"]},"expert":false})
    };
    let restored = call(job).unwrap();
    assert_eq!(restored[0]["result"]["Ok"], "Enabled", "{restored}");
    inspect([Enabled; 2]);
    assert_eq!(t.writes, [format!("pm disable-user --user 0 {A}")]);
    println!("PASS rejected stale profile and build, disabled and restored {A}, full={full}");
}

#[derive(Debug, PartialEq)]
enum Case {
    Drift,
    ChangedSdk,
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
    let changed_sdk = Cell::new(false);
    let mut t = Link {
        inner: adb(),
        changed_sdk: &changed_sdk,
        online: &online,
        drop_reply: matches!(case, LostReply | Offline),
        cancel_client: case == Cancel,
        writes: vec![],
    };
    let mut rollback = Link {
        inner: adb(),
        changed_sdk: &Cell::new(false),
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
    let context = PlanContext::fixture(&d, [(0, 0)].into());
    let report = run(&mut t, &mut rollback, &d, dir.path(), req, &context, |_| {
        assert!(!lose);
        inspect([Disabled; 2]);
        if case == Reject {
            return Err("lab rejected removal".into());
        }
        if case == ChangedSdk {
            // Only the transport reading the post-confirmation scan sees drift.
            // Rollback must re-read the real SDK before restoring either package.
            changed_sdk.set(true);
            return Ok(());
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
        } else if case == ChangedSdk {
            "Firmware changed"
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
            &context,
            |_| unreachable!(),
        )
        .unwrap();
        assert_eq!(restored["recovery"]["complete"], true);
    }
    inspect([Enabled; 2]);
    println!("PASS {case:?} writes={:?} both enabled", t.writes);
}
