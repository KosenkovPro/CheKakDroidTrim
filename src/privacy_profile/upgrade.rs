//! A real update of a test-only package. The system inventory excludes user apps.
use super::*;

const SERIAL: &str = "emulator-5584";
const PACKAGE: &str = "org.trim.lab0";

// Two invocations separated by a lab-controlled profile replacement. Do not
// forward any permission writes, even if a stale plan is mistakenly accepted.
struct ReadOnly<T>(T);
impl<T: Transport> Transport for ReadOnly<T> {
    fn run(&mut self, args: &[&str]) -> R<String> {
        assert!(args == ["devices", "-l"] || args.starts_with(&["-s", SERIAL, "shell"]));
        assert!(
            !args
                .iter()
                .any(|a| matches!(*a, "revoke" | "grant" | "set"))
        );
        self.0.run(args)
    }
}

#[test]
#[ignore = "Two-phase read-only check on disposable Api36 with TrimPrivacy user 10"]
fn reused_profile_refuses_pending_plans() {
    assert_eq!(std::env::var("TRIM_UPGRADE_LAB").as_deref(), Ok(SERIAL));
    let mut t = ReadOnly(Adb {
        path: "adb".into(),
        cancelled: || false,
        report: |_: &str, _: u128, _: i32, _: usize, _: &str, _: &str| {},
    });
    check(&mut t);
    let d = scan(&mut t, SERIAL).unwrap();
    assert_eq!(d.current, Some(0));
    let profile = d.users.iter().find(|p| p.id == Some(10)).unwrap();
    assert_eq!(profile.name, "TrimPrivacy");
    assert!(!profile.work);
    let stage = std::env::var("TRIM_PRIVACY_STAGE").unwrap();
    assert!(matches!(stage.as_str(), "before" | "after"));
    let path = Path::new("target").join("privacy-generation.json");
    let prior: Vec<Value> = if stage == "after" {
        serde_json::from_slice(&fs::read(&path).unwrap()).unwrap()
    } else {
        vec![]
    };
    let tmp = tempfile::tempdir().unwrap();
    let dir = tmp.path();
    guard::change(dir, SERIAL, "advanced").unwrap();
    let mut plans = vec![];
    for (package, preset) in [
        ("com.android.egg", Preset::Background),
        ("com.android.camera2", Preset::Camera),
        ("com.android.camera2", Preset::Microphone),
        ("com.google.android.gm", Preset::Contacts),
        ("com.google.android.adservices.api", Preset::Notifications),
    ] {
        let req = || Request {
            user: 10,
            package: package.into(),
            preset,
            rollback: false,
        };
        let before = observe(&mut t, &d, &req()).unwrap();
        let plan = run(&mut t, dir, &d, req(), None).unwrap();
        println!(
            "{} user 10 generation {} state {}",
            preset.name(),
            plan["identity"]["profileGeneration"],
            plan["from"]
        );
        if stage == "after" {
            let old = &prior[plans.len()];
            assert_ne!(
                old["identity"]["profileGeneration"],
                plan["identity"]["profileGeneration"]
            );
            let mut comparable = old.clone();
            comparable["identity"]["profileGeneration"] =
                plan["identity"]["profileGeneration"].clone();
            comparable["digest"] = plan["digest"].clone();
            assert_eq!(comparable, plan);
            assert_ne!(old["digest"], plan["digest"]);
            let token = old["digest"].as_str().unwrap().to_owned();
            assert_eq!(
                run(&mut t, dir, &d, req(), Some(token)).unwrap_err(),
                "Privacy plan changed since confirmation"
            );
            assert_eq!(observe(&mut t, &d, &req()).unwrap(), before);
        }
        plans.push(plan);
    }
    if stage == "before" {
        let file = fs::File::create_new(path).unwrap();
        serde_json::to_writer(file, &plans).unwrap();
    } else {
        assert_eq!(plans.len(), prior.len());
        println!("PASS rejected five stale plans without sending writes");
    }
}

fn check(t: &mut impl Transport) {
    assert_eq!(devices(t).unwrap(), [(SERIAL.to_string(), "device".into())]);
    let (name, api) = match std::env::var("TRIM_UPGRADE_AVD").as_deref() {
        Ok("Api36") => ("Api36", "36"),
        Ok("Pixel_7") => ("Pixel_7", "37"),
        _ => panic!("Choose the disposable lab AVD explicitly"),
    };
    for (key, value) in [
        ("ro.kernel.qemu", "1"),
        ("ro.boot.qemu.avd_name", name),
        ("ro.build.version.sdk", api),
        ("sys.boot_completed", "1"),
    ] {
        assert_eq!(
            shell(t, SERIAL, &format!("getprop {key}")).unwrap().trim(),
            value
        );
    }
}

#[test]
#[ignore = "Disposable AVD and two signed versions from build-apk-corpus.py"]
fn reject_obsolete_restore() {
    assert_eq!(std::env::var("TRIM_UPGRADE_LAB").as_deref(), Ok(SERIAL));
    let mut t = Adb {
        path: "adb".into(),
        cancelled: || false,
        report: |_: &str, _: u128, _: i32, _: usize, _: &str, _: &str| {},
    };
    check(&mut t);
    assert!(
        shell(&mut t, SERIAL, "pm list packages -u org.trim.lab0")
            .unwrap()
            .trim()
            .is_empty()
    );
    let tmp = tempfile::tempdir().unwrap();
    let dir = tmp.path();
    fs::create_dir(dir.join("logs")).unwrap();
    guard::change(dir, SERIAL, "advanced").unwrap();
    assert!(
        t.run(&[
            "-s",
            SERIAL,
            "install",
            "--user",
            "0",
            "target/apk-corpus/sample0.apk"
        ])
        .unwrap()
        .contains("Success")
    );
    let mut d = scan(&mut t, SERIAL).unwrap();
    let owner = d.users.iter_mut().find(|u| u.id == Some(0)).unwrap();
    assert!(owner.issues.is_empty());
    assert_eq!(
        shell(&mut t, SERIAL, "pm list packages -e --user 0 org.trim.lab0")
            .unwrap()
            .trim(),
        "package:org.trim.lab0"
    );
    // Only the inventory row is supplied by the test. The UID, permissions,
    // version, timestamps and AppOps come from the running Android system.
    owner.rows.insert(PACKAGE.into(), Status::Enabled);
    let req = |rollback| Request {
        user: 0,
        package: PACKAGE.into(),
        preset: Preset::Background,
        rollback,
    };
    let token = |v: &Value| Some(v["digest"].as_str().unwrap().to_owned());
    let before = run(&mut t, dir, &d, req(false), None).unwrap();
    assert_eq!(before["identity"]["profileGeneration"], 0);
    assert_eq!(before["identity"]["version"], "100");
    check(&mut t);
    assert_eq!(
        run(&mut t, dir, &d, req(false), token(&before)).unwrap()["verified"],
        true
    );
    let restore = run(&mut t, dir, &d, req(true), None).unwrap();
    check(&mut t);
    assert!(
        t.run(&[
            "-s",
            SERIAL,
            "install",
            "-r",
            "--user",
            "0",
            "target/apk-corpus/new-base.apk"
        ])
        .unwrap()
        .contains("Success")
    );
    let updated = observe(&mut t, &d, &req(true)).unwrap();
    assert_eq!(updated["identity"]["version"], "101");
    assert_eq!(updated["state"], "ignore");
    for digest in [token(&restore), None] {
        check(&mut t);
        assert_eq!(
            run(&mut t, dir, &d, req(true), digest).unwrap_err(),
            "Rollback identity or baseline changed"
        );
        assert_eq!(observe(&mut t, &d, &req(true)).unwrap(), updated);
    }
    check(&mut t);
    assert!(
        t.run(&["-s", SERIAL, "uninstall", PACKAGE])
            .unwrap()
            .contains("Success")
    );
}

#[test]
#[ignore = "Disposable AVD, running secondary user 10 named TrimLab or TrimPrivacy"]
fn secondary_background_rollback() {
    assert_eq!(std::env::var("TRIM_UPGRADE_LAB").as_deref(), Ok(SERIAL));
    let mut t = Adb {
        path: "adb".into(),
        cancelled: || false,
        report: |_: &str, _: u128, _: i32, _: usize, _: &str, _: &str| {},
    };
    check(&mut t);
    assert!(
        shell(&mut t, SERIAL, "pm list users")
            .unwrap()
            .lines()
            .any(|l| (l.contains("UserInfo{10:TrimLab:")
                || l.contains("UserInfo{10:TrimPrivacy:"))
                && l.contains("running"))
    );
    let d = scan(&mut t, SERIAL).unwrap();
    let tmp = tempfile::tempdir().unwrap();
    let dir = tmp.path();
    fs::create_dir(dir.join("logs")).unwrap();
    guard::change(dir, SERIAL, "advanced").unwrap();
    let req = |user, rollback| Request {
        user,
        package: "com.android.egg".into(),
        preset: Preset::Background,
        rollback,
    };
    let token = |v: &Value| Some(v["digest"].as_str().unwrap().to_owned());
    let owner = observe(&mut t, &d, &req(0, false)).unwrap();
    let before = run(&mut t, dir, &d, req(10, false), None).unwrap();
    assert_eq!(before["policy"], "advanced");
    assert_eq!(
        before["command"],
        "cmd appops set --user 10 com.android.egg RUN_ANY_IN_BACKGROUND ignore"
    );
    guard::change(dir, SERIAL, "expert").unwrap();
    check(&mut t);
    assert_eq!(
        run(&mut t, dir, &d, req(10, false), token(&before)).unwrap_err(),
        "Privacy plan changed since confirmation"
    );
    guard::change(dir, SERIAL, "advanced").unwrap();
    assert_eq!(run(&mut t, dir, &d, req(10, false), None).unwrap(), before);
    let ids = identity::generations(&mut t, SERIAL).unwrap();
    assert_eq!(before["identity"]["profileGeneration"], ids[&10]);
    assert_eq!(owner["identity"]["profileGeneration"], ids[&0]);
    assert_ne!(ids[&0], ids[&10]);
    assert_ne!(before["identity"]["uid"], owner["identity"]["uid"]);
    check(&mut t);
    assert_eq!(
        run(&mut t, dir, &d, req(10, false), token(&before)).unwrap()["verified"],
        true
    );
    let restore = run(&mut t, dir, &d, req(10, true), None).unwrap();
    assert_eq!(restore["from"], "ignore");
    assert_eq!(
        run(&mut t, dir, &d, req(0, true), None).unwrap_err(),
        "No saved restriction"
    );
    assert_eq!(observe(&mut t, &d, &req(0, false)).unwrap(), owner);
    check(&mut t);
    assert_eq!(
        run(&mut t, dir, &d, req(10, true), token(&restore)).unwrap()["verified"],
        true
    );
    assert_eq!(run(&mut t, dir, &d, req(10, false), None).unwrap(), before);
    assert_eq!(observe(&mut t, &d, &req(0, false)).unwrap(), owner);
}
