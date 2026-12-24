//! A real update of a test-only package. The system inventory excludes user apps.
use super::*;

const SERIAL: &str = "emulator-5584";
const PACKAGE: &str = "org.trim.lab0";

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
#[ignore = "Disposable AVD, running secondary user 10 named TrimLab"]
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
            .any(|l| l.contains("UserInfo{10:TrimLab:") && l.contains("running"))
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
