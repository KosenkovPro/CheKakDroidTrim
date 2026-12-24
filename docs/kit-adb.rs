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
            println!("  UserInfo{{11:B:10}} serialNo={target}");
        }
        "shell pm enable --user 11 app.a" | "shell pm enable --user 11 app.b" => {
            fs::write("writes", old + args.last().unwrap() + "\n").unwrap();
            println!("Success");
        }
        s if s.starts_with("shell pm list packages -s ") => {
            let pkg = args.last().unwrap();
            assert!(s.ends_with(&format!("--user 11 {pkg}")));
            let enabled = (old.contains(pkg) || (case == "state" && changed))
                && !(case == "final" && pkg == "app.a" && old.contains("app.b"));
            if !(s.contains(" -d ") && enabled || s.contains(" -e ") && !enabled) {
                println!("package:{pkg}");
            }
        }
        _ => {
            fs::write(Path::new("unexpected"), &command).unwrap();
            panic!("{command}");
        }
    }
}
