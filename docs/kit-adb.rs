//! Stand-in for adb, used only inside check-kit-drift.py's temporary directory.
use std::{env, fs, path::Path};

fn main() {
    let args = env::args().skip(1).collect::<Vec<_>>();
    assert_eq!(args[..2], ["-s", "kit-fixture"]);
    let case = env::var("KIT_CASE").unwrap();
    let command = args[2..].join(" ");
    let old = fs::read_to_string("writes").unwrap_or_default();
    let mut scans = fs::read_to_string("scans").unwrap_or_default();
    let changed = scans.len() >= 2;
    match command.as_str() {
        "get-state" => {
            scans.push('x');
            fs::write("scans", scans).unwrap();
            println!("device");
            if case == "multiline" {
                println!("device");
            }
        }
        "shell getprop ro.build.fingerprint" => println!("fixture/build"),
        "shell getprop ro.build.version.sdk" => {
            println!("{}", if changed && case == "sdk" { 35 } else { 36 })
        }
        "shell am get-current-user" => println!("10"),
        "shell pm list users" | "shell dumpsys user" => {
            let active = if changed && case == "active" { 15 } else { 12 };
            let target = if changed && case == "target" { 16 } else { 13 };
            println!("  UserInfo{{10:A:10}} serialNo={active}");
            if case == "spoof" && command == "shell pm list users" {
                println!("  UserInfo{{12:UserInfo{{11:B:10}}:10}} serialNo=14");
                return;
            }
            println!("  UserInfo{{11:B:C}} serialNo=42:10}} serialNo={target}");
            if command == "shell dumpsys user" {
                match case.as_str() {
                    "duplicate" => println!("  UserInfo{{12:X:10}} serialNo=13"),
                    "foreground" => println!("  UserInfo{{12:X:10}} serialNo=12"),
                    "ambiguous" => println!("  UserInfo{{11:X:10}} serialNo=15"),
                    "overflow" => println!("  UserInfo{{12:X:10}} serialNo=2147483648"),
                    "malformed" => println!("  UserInfo{{12:X:10}} serialNo=015"),
                    "repeated" => println!("  UserInfo{{12:X:10}} serialNo=15 serialNo=16"),
                    _ => {}
                }
            }
        }
        "shell pm install-existing --user 11 app.a" if case == "restore" => {
            fs::write("writes", old + "install-a\n").unwrap();
            println!("Package app.a installed for user: 11");
        }
        "shell pm enable --user 11 app.a" | "shell pm enable --user 11 app.b" => {
            fs::write("writes", old + args.last().unwrap() + "\n").unwrap();
            println!("Success");
        }
        s if s.starts_with("shell pm list packages -s ") => {
            let pkg = args.last().unwrap();
            assert!(s.ends_with(&format!("--user 11 {pkg}")));
            if case == "restore" && pkg == "app.a" && old.is_empty() && !s.contains(" -u ") {
                return;
            }
            let enabled = (old.contains(pkg)
                || (case == "state" && changed)
                || (case == "second" && changed && pkg == "app.b")
                || (case == "late" && scans.len() >= 3 && pkg == "app.a"))
                && !(case == "final" && pkg == "app.a" && old.contains("app.b"));
            if !(s.contains(" -d ") && enabled || s.contains(" -e ") && !enabled) {
                println!("package:{pkg}");
                if case == "duplicate-package" {
                    println!("package:{pkg}");
                }
            }
        }
        _ => {
            fs::write(Path::new("unexpected"), &command).unwrap();
            panic!("{command}");
        }
    }
}
