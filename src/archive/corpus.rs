//! Signed local APKs and simulated PackageManager. Never invokes adb.
use super::*;

const PACKAGE: &str = "org.trim.lab0";
const DEVICE: &str = "simulated";
fn apk(name: &str) -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("target/apk-corpus")
        .join(format!("{name}.apk"))
}
fn stage(dir: &Path, names: &[&str]) {
    for (i, name) in names.iter().enumerate() {
        fs::copy(apk(name), dir.join(format!("{i}.apk"))).unwrap();
    }
}

#[test]
#[ignore = "Run python docs/build-apk-corpus.py first"]
fn fifty_signed_applications() {
    let dir = tempfile::tempdir().unwrap();
    let mut ids = BTreeSet::new();
    let mut symbols = dex::Symbols::default();
    let mut signer = None;
    for i in 0..50 {
        let pkg = format!("org.trim.lab{i}");
        stage(dir.path(), &[&format!("sample{i}")]);
        let base = dir.path().join("0.apk");
        let verified = check_parts(dir.path(), &pkg, 1).unwrap();
        assert_eq!(verified["versionCode"], (100 + i).to_string());
        assert_eq!(verified["signers"].as_array().unwrap().len(), 1);
        assert_eq!(
            *signer.get_or_insert(verified["signers"].clone()),
            verified["signers"]
        );
        let meta = lab::metadata(&base).unwrap();
        assert_eq!(meta["sdk"], (26 + i % 8).to_string());
        let components =
            apk_manifest::inspect(dir.path(), vec![Value::Null], &pkg, 0, "apk_components")
                .unwrap();
        let part = &components["parts"][0];
        let component = &part["components"][0];
        assert_eq!(component["name"], format!("{pkg}.Sample{i}"));
        assert_eq!(
            component["kind"],
            ["activity", "service", "receiver", "provider", "activity"][i % 5]
        );
        if i % 5 == 3 {
            assert_eq!(component["authorities"][0], format!("{pkg}.items"));
        }
        let permission = [
            "INTERNET",
            "CAMERA",
            "ACCESS_FINE_LOCATION",
            "POST_NOTIFICATIONS",
            "RECORD_AUDIO",
        ][i % 5];
        assert!(
            part["declarations"]
                .as_array()
                .unwrap()
                .iter()
                .any(|e| e["tag"] == "uses-permission"
                    && e["attrs"]["android:name"] == format!("android.permission.{permission}"))
        );
        let result = analyze(&base, true).unwrap();
        assert_eq!(result["dex"][0]["classes"], 1);
        index_symbols(&base, &mut symbols).unwrap();
        assert!(
            symbols
                .definitions
                .contains(&format!("Lorg/trim/lab{i}/Sample{i};"))
        );
        assert!(ids.insert(hash(&fs::read(base).unwrap())));
    }
    assert_eq!(symbols.dex_count, 50);
    assert_eq!(symbols.definitions.len(), 50);
    println!("PASS 50 distinct signed APKs, manifests, components, permissions and DEX class IDs");
}

#[test]
#[ignore = "Run python docs/build-apk-corpus.py first"]
fn reject_inconsistent_parts() {
    let dir = tempfile::tempdir().unwrap();
    for (names, reason) in [
        (vec!["sample0", "different-version"], "mismatch"),
        (vec!["sample0", "different-package"], "mismatch"),
        (vec!["sample0", "different-signer"], "certificate mismatch"),
        (vec!["sample0", "multi-split"], "certificate mismatch"),
        (vec!["multi-base", "split1"], "certificate mismatch"),
        (vec!["sample0", "missing-feature"], "Missing required split"),
        (vec!["required-base"], "Missing required split"),
        (
            vec!["typed-base", "typed-abi"],
            "Missing required split type: base__density",
        ),
        (
            vec!["sample0", "cycle-a", "cycle-b"],
            "Cyclic split dependency",
        ),
        (vec!["sample0", "split1", "split1"], "mismatch"),
        (vec!["split1", "sample0"], "mismatch"),
    ] {
        stage(dir.path(), &names);
        let error = check_parts(dir.path(), PACKAGE, names.len()).unwrap_err();
        assert!(error.contains(reason), "{names:?}: {error}");
    }
    stage(dir.path(), &["typed-base", "typed-abi", "typed-density"]);
    let typed = check_parts(dir.path(), PACKAGE, 3).unwrap();
    assert_eq!(
        typed["splitRules"][0]["requiredTypes"],
        json!(["base__abi", "base__density"])
    );
    assert_eq!(
        typed["splitRules"][1]["providedTypes"],
        json!(["base__abi"])
    );
    stage(dir.path(), &["multi-base", "multi-split"]);
    let multi = check_parts(dir.path(), PACKAGE, 2).unwrap();
    assert_eq!(multi["signers"].as_array().unwrap().len(), 2);
    stage(dir.path(), &["sample0", "split1", "split2"]);
    let report = check_parts(dir.path(), PACKAGE, 3).unwrap();
    assert_eq!(report["splitNames"], json!(["config.en", "config.fr"]));
}

#[derive(Default)]
struct Sim {
    peer: bool,
    disabled: bool,
    single: bool,
    removed: bool,
    installs: usize,
    fault: &'static str,
    reads: usize,
    scans: usize,
    revoke: Option<PathBuf>,
}
impl Transport for Sim {
    fn run(&mut self, a: &[&str]) -> R<String> {
        if a == ["devices", "-l"] {
            self.scans += 1;
            if self.scans == 2
                && let Some(dir) = &self.revoke
            {
                guard::change(dir, DEVICE, "read").unwrap();
            }
            return Ok(format!("{DEVICE} device"));
        }
        assert_eq!(&a[..2], ["-s", DEVICE]);
        match a[2] {
            "get-state" => return Ok("device".into()),
            "pull" => {
                let name = match a[3] {
                    "/system/fixture/base.apk" if self.fault == "signer" => "different-signer",
                    "/system/fixture/base.apk" | "/data/fixture/base.apk" => "sample0",
                    "/data/fixture/en.apk" if self.fault == "content" => "split2",
                    "/data/fixture/en.apk" => "split1",
                    "/data/fixture/fr.apk" => "split2",
                    _ => panic!("Unexpected path {a:?}"),
                };
                if self.fault == "silent" && a[3].ends_with("fr.apk") {
                    return Ok("".into());
                }
                fs::copy(apk(name), a[4]).unwrap();
                return Ok("pulled".into());
            }
            "install" | "install-multiple" => {
                assert!(self.removed);
                assert_eq!(
                    a[2],
                    if self.single {
                        "install"
                    } else {
                        "install-multiple"
                    }
                );
                assert_eq!(a[3..6], ["--user", "10", "-r"]);
                assert_eq!(a.len(), if self.single { 7 } else { 9 });
                for (i, path) in a[6..].iter().enumerate() {
                    assert_eq!(
                        fs::read(path).unwrap(),
                        fs::read(apk(["sample0", "split1", "split2"][i])).unwrap()
                    );
                }
                self.installs += 1;
                self.removed = false;
                return Ok("Success".into());
            }
            "shell" => (),
            _ => panic!("Unexpected operation {a:?}"),
        }
        let cmd = a[3..].join(" ");
        let peer_disabled = self.fault == "peer_change" && self.scans >= 2
            || self.fault == "peer_late" && self.installs > 0;
        Ok(match cmd.as_str() {
            "getprop sys.boot_completed"=>"1",
            "pm list features"=>"feature:android.hardware.camera",
            "pidof com.android.systemui"=>"100",
            "pm list packages -e --user 10"=>"package:com.demo",
            "settings --user 10 get secure default_input_method"=>"com.demo/.Ime",
            "date +%s"=>"1000",
            c if c.starts_with("cmd package resolve-activity --brief --user 10 ")=>"com.demo/.Main",
            c if c.starts_with("logcat -b events -d ")=>"",
            c if c.starts_with("service check ")=>return Ok(format!("Service {}: found",&c[14..])),
            c if c.starts_with("settings --user 10 get ") || c.starts_with("cmd role get-role-holders ")=>"null",
            "pm help"=>"disable-user --user\nenable --user\ninstall-existing --user\nuninstall --user",
            "cmd activity help"|"cmd package help"=>"",
            "pm disable-user --user 10 org.trim.lab0"=>{assert!(!self.removed && !self.disabled);self.disabled=true;"Success"}
            "pm uninstall --user 10 org.trim.lab0"=>{assert!(self.disabled);self.removed=true;self.disabled=false;"Success"}
            "pm install-existing --user 10 org.trim.lab0"=>{assert!(self.removed);self.removed=false;"Success"}
            "pm enable --user 10 org.trim.lab0"=>{assert!(self.disabled);self.disabled=false;"Success"}
            "pm list packages -s -d --user 10" if self.disabled=>"package:org.trim.lab0",
            "pm list packages -s -e --user 10" if self.disabled=>"package:android",
            "getprop ro.product.cpu.abilist"=>"x86_64",
            "getprop ro.build.version.sdk"=>"36",
            "getprop ro.build.fingerprint" if self.fault=="build"=>"different",
            "getprop ro.build.fingerprint"=>"lab",
            s if s.starts_with("getprop ")=>"fixture",
            "dumpsys user | grep 'UserInfo.*serialNo='" => match self.fault {
                "peer_reused" if self.scans >= 2 => "UserInfo{0:Owner:13} serialNo=77\nUserInfo{10:Lab:10} serialNo=42",
                _ if self.peer => "UserInfo{0:Owner:13} serialNo=0\nUserInfo{10:Lab:10} serialNo=42",
                "denied_serial" => return Err("denied".into()),
                "missing_serial" => "UserInfo{0:Owner:13} serialNo=0",
                "replaced" => "UserInfo{10:Lab:10} serialNo=43",
                "reused_id" if self.scans >= 2 => "UserInfo{10:Lab:10} serialNo=43",
                "late_reuse" if self.installs > 0 => "UserInfo{10:Lab:10} serialNo=43",
                _ => "UserInfo{10:Lab:10} serialNo=42",
            },
            "am get-current-user" if self.fault=="switch" && self.scans >= 2=>"0",
            "am get-current-user" if self.fault=="late_switch" && self.installs > 0=>"0",
            "am get-current-user"=>"10",
            "pm list users" if self.peer=>"UserInfo{0:Owner:13}\nUserInfo{10:Lab:10}",
            "pm list packages -s -u --show-versioncode --user 0"=>"package:org.trim.lab0 versionCode:100",
            "pm list packages -s -d --user 0" if peer_disabled=>"package:org.trim.lab0",
            "pm list packages -s -e --user 0" if peer_disabled=>"package:android",
            "pm list packages -s -d --user 0"=>"",
            "pm list packages -s -u --user 0"|"pm list packages -s --user 0"|"pm list packages -s -e --user 0"=>"package:android\npackage:org.trim.lab0",
            "pm list users" if self.fault=="rename"=>"UserInfo{10:Replacement:10}",
            "pm list users" if self.fault=="work"=>"UserInfo{10:Lab:20}",
            "pm list users"=>"UserInfo{10:Lab:10}",
            "pm list packages -s -u --user 10"=>"package:android\npackage:org.trim.lab0",
            "pm list packages -s --user 10"|"pm list packages -s -e --user 10"=>{
                if self.removed {"package:android"} else {"package:android\npackage:org.trim.lab0"}
            }
            "pm list packages -s -d --user 10" if self.fault=="profile" && self.installs>0=>return Err("offline".into()),
            "pm list packages -s -d --user 10"=>"",
            "pm list packages -s -u --show-versioncode --user 10"=>"package:org.trim.lab0 versionCode:100",
            "pm list packages -s -u -f --user 10 org.trim.lab0"=>"package:/system/fixture/base.apk=org.trim.lab0",
            "dumpsys package org.trim.lab0" if self.peer && self.installs > 0=>"Package [org.trim.lab0] (123):\n User 0: installed=true enabled=1 stopped=false\n User 10: installed=true enabled=0 stopped=true",
            "dumpsys package org.trim.lab0"=>"versionCode=100\nUser 10:\n android.permission.INTERNET: granted=true\nUser 11:\n android.permission.CAMERA: granted=true",
            "pm path --user 10 org.trim.lab0"=>{
                self.reads+=1;
                if self.single || self.fault=="count" {"package:/data/fixture/base.apk"}
                else if self.fault=="paths" && self.reads>1 {
                    "package:/data/fixture/base.apk\npackage:/data/fixture/fr.apk\npackage:/data/fixture/other.apk"
                } else if self.fault=="duplicate" {
                    "package:/data/fixture/base.apk\npackage:/data/fixture/en.apk\npackage:/data/fixture/en.apk"
                } else if self.fault=="malformed" {
                    "package:/data/fixture/base.apk\ninvalid"
                } else {
                    "package:/data/fixture/base.apk\npackage:/data/fixture/en.apk\npackage:/data/fixture/fr.apk"
                }
            }
            "cat /proc/sys/kernel/random/boot_id" => "12345678-1234-1234-1234-123456789abc",
            "getprop ro.boot.slot_suffix" => "_a",
            _=>panic!("Unexpected shell request {cmd}"),
        }.into())
    }
}

#[test]
fn ambiguous_paths_are_never_accepted() {
    for fault in ["duplicate", "malformed"] {
        assert!(
            lab::apk_paths(
                &mut Sim {
                    fault,
                    ..Default::default()
                },
                DEVICE,
                10,
                PACKAGE
            )
            .is_err()
        );
    }
}

#[test]
#[ignore = "Run python docs/build-apk-corpus.py first"]
fn backup_and_reinstall() {
    for single in [true, false] {
        let tmp = tempfile::tempdir().unwrap();
        let dir = tmp.path();
        fs::create_dir(dir.join("logs")).unwrap();
        let mut sim = Sim {
            single,
            ..Default::default()
        };
        let scan_before = scan(&mut sim, DEVICE).unwrap();
        let parts = if single { 1 } else { 3 };
        for op in [
            "permissions",
            "dex_scan",
            "apk_manifest",
            "apk_components",
            "backup_apk",
        ] {
            let v = lab::inspect(&mut sim, &scan_before, 10, PACKAGE, dir, op).unwrap();
            if op == "permissions" {
                assert!(v.to_string().contains("INTERNET"));
                assert!(!v.to_string().contains("CAMERA"));
            } else if op == "dex_scan" {
                assert_eq!(v["analysis"][0]["dex"][0]["classes"], 1);
            } else if op != "backup_apk" {
                assert_eq!(v["parts"].as_array().unwrap().len(), parts);
            }
        }
        let mut index = dex::Symbols::default();
        let indexed = lab::inspect_indexed(
            &mut sim,
            &scan_before,
            10,
            PACKAGE,
            dir,
            "apk_manifest",
            Some(&mut index),
        )
        .unwrap();
        assert_eq!(indexed["parts"].as_array().unwrap().len(), parts);
        assert!(index.definitions.contains("Lorg/trim/lab0/Sample0;"));
        assert!(lab::inspect(&mut sim, &scan_before, 11, PACKAGE, dir, "permissions").is_err());
        if !single {
            for op in ["apk_components", "decompile:auto", "backup_apk"] {
                let mut drift = Sim {
                    fault: "paths",
                    ..Default::default()
                };
                let msg = lab::inspect(&mut drift, &scan_before, 10, PACKAGE, dir, op).unwrap_err();
                assert!(msg.contains("APK set changed"), "{msg}");
            }
        }
        sim.removed = true;
        let d = scan(&mut sim, DEVICE).unwrap();
        let check = verify(&mut sim, dir, &d, 10, PACKAGE, None, None).unwrap();
        assert_eq!(check["verifiedFiles"], parts);
        assert_eq!(check["profileIdentity"], "legacy");
        let approved = check["approvalDigest"].as_str();
        assert_eq!(check["installContextAvailable"], true);
        let id = check["archiveId"].as_str();
        let install = |t: &mut Sim| verify(t, dir, &d, 10, PACKAGE, id, approved);
        assert!(install(&mut sim).unwrap_err().contains("Access"));
        guard::change(dir, DEVICE, "advanced").unwrap();
        let mut switched = d.clone();
        switched.current = Some(0);
        let rejection = verify(&mut sim, dir, &switched, 10, PACKAGE, id, approved).unwrap_err();
        assert!(rejection.contains("Archive changed"));
        assert_eq!(sim.installs, 0);
        switched.current = None;
        assert!(install_context(&mut sim, &switched, 10, PACKAGE).is_none());
        let bad = verify(&mut sim, dir, &d, 10, PACKAGE, id, Some("incorrect")).unwrap_err();
        assert!(bad.contains("Archive changed"));
        if !single {
            for fault in ["missing_serial", "denied_serial"] {
                let mut missing = Sim {
                    fault,
                    removed: true,
                    ..Default::default()
                };
                let preview = verify(&mut missing, dir, &d, 10, PACKAGE, id, None).unwrap();
                assert_eq!(preview["installContextAvailable"], false);
                let error = verify(
                    &mut missing,
                    dir,
                    &d,
                    10,
                    PACKAGE,
                    id,
                    preview["approvalDigest"].as_str(),
                )
                .unwrap_err();
                assert_eq!(error, "Access or compatibility");
                assert_eq!(missing.installs, 0);
            }
            let mut revoked = Sim {
                removed: true,
                revoke: Some(dir.to_path_buf()),
                ..Default::default()
            };
            assert_eq!(
                install(&mut revoked).unwrap_err(),
                "Access revoked before install"
            );
            assert_eq!(revoked.installs, 0);
            guard::change(dir, DEVICE, "advanced").unwrap();
            for (fault, reason, writes) in [
                ("signer", "Device certificate mismatch", 0),
                ("build", "Device or profile changed", 0),
                ("switch", "Device or profile changed during backup", 0),
                ("replaced", "Archive changed", 0),
                ("reused_id", "Device or profile changed during backup", 0),
                ("late_reuse", "Install not verified", 1),
                ("rename", "Device or profile changed", 0),
                ("work", "Device or profile changed", 0),
                ("late_switch", "Install not verified", 1),
                ("count", "Installed split count", 1),
                ("content", "Installed APK digest", 1),
                ("paths", "APK set changed", 1),
                ("profile", "Install not verified", 1),
                ("silent", "", 1),
            ] {
                let mut broken = Sim {
                    removed: true,
                    fault,
                    ..Default::default()
                };
                let error = install(&mut broken).unwrap_err();
                assert!(
                    !error.is_empty() && error.contains(reason),
                    "{fault}: {error}"
                );
                assert_eq!(broken.installs, writes, "{fault}");
            }
        }
        if !single {
            let mut peer = Sim {
                peer: true,
                removed: true,
                ..Default::default()
            };
            let both = scan(&mut peer, DEVICE).unwrap();
            let preview = verify(&mut peer, dir, &both, 10, PACKAGE, id, None).unwrap();
            assert_eq!(preview["otherProfiles"], json!({"0":"Enabled"}));
            assert_ne!(preview["approvalDigest"], check["approvalDigest"]);
            assert!(
                verify(&mut peer, dir, &both, 10, PACKAGE, id, approved)
                    .unwrap_err()
                    .contains("Archive changed")
            );
            assert_eq!(peer.installs, 0);
            for (fault, reason, writes) in [
                ("peer_change", "Device or profile changed during backup", 0),
                ("peer_reused", "Device or profile changed during backup", 0),
                ("peer_late", "Install not verified", 1),
                ("", "", 1),
            ] {
                let mut client = Sim {
                    peer: true,
                    removed: true,
                    fault,
                    ..Default::default()
                };
                let result = verify(
                    &mut client,
                    dir,
                    &both,
                    10,
                    PACKAGE,
                    id,
                    preview["approvalDigest"].as_str(),
                );
                assert_eq!(client.installs, writes, "{fault}");
                if reason.is_empty() {
                    let restored = result.unwrap();
                    assert_eq!(restored["verifiedInstalledFiles"], 3);
                    assert_eq!(restored["installedState"], "Enabled");
                    assert_eq!(restored["enabledSetting"], 0);
                    assert_eq!(restored["stopped"], true);
                } else {
                    assert!(result.unwrap_err().contains(reason), "{fault}");
                }
            }
        }
        let restored = install(&mut sim).unwrap();
        assert_eq!(sim.installs, 1);
        assert_eq!(restored["installedState"], "Enabled");
        assert_eq!(restored.get("enabledSetting"), Some(&Value::Null));
        assert_eq!(restored.get("stopped"), Some(&Value::Null));
        assert_eq!(restored["verifiedInstalledFiles"], parts);
        assert_eq!(restored["pathsRechecked"], true);
        assert!(
            install(&mut sim)
                .unwrap_err()
                .contains("Device or profile changed")
        );
        assert_eq!(sim.installs, 1);
    }
}

#[test]
#[ignore = "Run python docs/build-apk-corpus.py first"]
fn guarded_split_roundtrip() {
    use std::{cell::RefCell, rc::Rc};
    #[derive(Clone, Default)]
    struct Channel(Rc<RefCell<Sim>>);
    impl Transport for Channel {
        fn run(&mut self, a: &[&str]) -> R<String> {
            self.0.borrow_mut().run(a)
        }
    }
    for (once, accept) in [(false, false), (false, true), (true, false), (true, true)] {
        let tmp = tempfile::tempdir().unwrap();
        let dir = tmp.path();
        fs::create_dir(dir.join("logs")).unwrap();
        let initial_mode = if once { "read" } else { "advanced" };
        guard::change(dir, DEVICE, initial_mode).unwrap();
        let mut t = Channel::default();
        let mut rollback = t.clone();
        let d = scan(&mut t, DEVICE).unwrap();
        let request = |to, snapshot: Option<String>| safe::Request {
            trial_days: None,
            resume: None,
            once: once && snapshot.is_none(),
            user: 10,
            packages: vec![PACKAGE.into()],
            to,
            snapshot,
        };
        let context = crate::dispatch::fixture_plan(&d, [(10, 42)].into());
        let rollback_state = t.clone();
        if once {
            let denied = safe::run(
                &mut t,
                &mut rollback,
                &d,
                dir,
                request(Status::Disabled, None),
                &context,
                |point| {
                    assert_eq!(point, "once-disable");
                    Err("declined".into())
                },
            );
            assert_eq!(denied.unwrap_err(), "declined");
            assert_eq!(guard::mode(dir, DEVICE), "read");
            assert!(!t.0.borrow().disabled);
        }
        let report = safe::run(
            &mut t,
            &mut rollback,
            &d,
            dir,
            request(Status::Uninstalled, None),
            &context,
            |point| {
                if point == "once-remove" {
                    assert!(once && !rollback_state.0.borrow().disabled);
                    return Ok(());
                }
                assert!(rollback_state.0.borrow().disabled);
                assert!(load_snapshot(dir, DEVICE, point).is_ok());
                if accept {
                    Ok(())
                } else {
                    Err("declined".into())
                }
            },
        )
        .unwrap();
        assert_eq!(report["applied"], accept, "{report}");
        assert_eq!(guard::mode(dir, DEVICE), initial_mode);
        assert_eq!(t.0.borrow().removed, accept);
        if accept {
            guard::change(dir, DEVICE, "advanced").unwrap();
            let removed = scan(&mut t, DEVICE).unwrap();
            let point = report["snapshot"].as_str().unwrap().to_string();
            assert_eq!(report["kit"]["manifest"]["profileGeneration"], 42);
            t.0.borrow_mut().fault = "replaced";
            let mismatch = safe::run(
                &mut t,
                &mut rollback,
                &removed,
                dir,
                request(Status::Enabled, Some(point.clone())),
                &context,
                |_| panic!(),
            )
            .unwrap_err();
            assert_eq!(mismatch, "Android profile was replaced");
            assert!(t.0.borrow().removed);
            t.0.borrow_mut().fault = "";
            let undo = safe::run(
                &mut t,
                &mut rollback,
                &removed,
                dir,
                request(Status::Enabled, Some(point)),
                &context,
                |_| panic!(),
            )
            .unwrap();
            assert_eq!(undo["recovery"]["complete"], true, "{undo}");
        } else {
            assert_eq!(report["error"], "declined");
            assert_eq!(report["recovery"]["complete"], true, "{report}");
        }
        let state = t.0.borrow();
        assert!(!state.removed && !state.disabled);
    }
}

#[test]
#[ignore = "Run python docs/build-apk-corpus.py first"]
fn encrypted_split_transfer_replay() {
    let tmp = tempfile::tempdir().unwrap();
    let dir = tmp.path();
    let mut sim = Sim::default();
    let before = scan(&mut sim, DEVICE).unwrap();
    let saved = lab::backup(&mut sim, &before, 10, PACKAGE, dir, 42).unwrap();
    let transfer = |action: &str, user: u32, archive: &Value, token: &Value| {
        let request = serde_json::from_value(json!({"action":action,"user":user,"package":PACKAGE,
            "archiveId":archive,"transferId":token,"passphrase":"test-only local transfer"}))
        .unwrap();
        let trace = std::cell::RefCell::new(vec![]);
        let result = crate::transfer::run(dir, DEVICE, request, &|v| trace.borrow_mut().push(v));
        let trace = trace.into_inner();
        for entry in &trace {
            assert_eq!(entry["transfer"], action);
            assert_eq!(entry.as_object().unwrap().len(), 4);
        }
        assert!(
            trace
                .windows(2)
                .all(|pair| pair[0]["ms"].as_u64() <= pair[1]["ms"].as_u64())
        );
        if result.is_ok() {
            let stages = trace
                .iter()
                .filter(|v| v["status"] == "running")
                .map(|v| v["stage"].as_str().unwrap())
                .collect::<Vec<_>>();
            if action == "export" {
                assert_eq!(stages, ["prepare", "lock", "stage", "verify", "encrypt"]);
            } else {
                assert_eq!(
                    stages,
                    [
                        "prepare", "lock", "open", "unlock", "unpack", "verify", "metadata",
                        "store"
                    ]
                );
            }
            assert_eq!(trace.last().unwrap()["status"], "ok");
        } else {
            assert_eq!(trace.last().unwrap()["status"], "failed");
        }
        result
    };
    let null = Value::Null;
    let export = transfer("export", 10, &saved["archiveId"], &null).unwrap();
    assert_eq!(export["files"].as_array().unwrap().len(), 3);
    assert_eq!(export["profileGeneration"], 42);
    let id = &export["transferId"];
    assert_eq!(id.as_str().unwrap().len(), 32);
    let data = fs::read(export["path"].as_str().unwrap()).unwrap();
    assert!(data.starts_with(b"age-encryption.org/v1"));
    assert!(transfer("import", 10, &null, &json!("../other")).is_err());
    assert!(transfer("import", 11, &null, id).is_err());
    let first = transfer("import", 10, &null, id).unwrap();
    assert_eq!(first["files"], saved["files"]);
    assert_eq!(first["profileGeneration"], 42);
    let imported = first["archiveId"].as_str();
    let same = verify(&mut sim, dir, &before, 10, PACKAGE, imported, None).unwrap();
    assert_eq!(same["profileIdentity"], "matched");
    let mut replaced = Sim {
        fault: "replaced",
        removed: true,
        ..Default::default()
    };
    let after = scan(&mut replaced, DEVICE).unwrap();
    let mismatch = verify(&mut replaced, dir, &after, 10, PACKAGE, imported, None).unwrap();
    assert_eq!(mismatch["profileIdentity"], "replaced");
    assert_eq!(mismatch["sourceGeneration"], 42);
    assert_eq!(mismatch["targetGeneration"], 43);
    guard::change(dir, DEVICE, "advanced").unwrap();
    assert_eq!(
        verify(
            &mut replaced,
            dir,
            &after,
            10,
            PACKAGE,
            imported,
            mismatch["approvalDigest"].as_str()
        )
        .unwrap_err(),
        "Archived Android profile was replaced"
    );
    assert_eq!(replaced.installs, 0);
    assert_eq!(first["replayed"], false);
    assert_eq!(first["transferSha256"], hash(&data));
    let replay = transfer("import", 10, &null, id).unwrap();
    assert_eq!(replay["archiveId"], first["archiveId"]);
    assert_eq!(replay["replayed"], true);
    assert_eq!(sim.installs, 0);
}
