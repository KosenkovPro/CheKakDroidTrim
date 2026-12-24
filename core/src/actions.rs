use super::*;
pub fn reboot(t: &mut impl Transport, s: &str, stop: impl Fn() -> bool) -> R<Scan> {
    reboot_checked(t, s, stop, |_| Ok(()))
}

/// PackageManager can defer writing per-user restrictions. Allow time for
/// persistence even when the change came from an earlier CLI process.
pub fn reboot_checked<T: Transport>(
    t: &mut T,
    s: &str,
    stop: impl Fn() -> bool,
    validate: impl FnOnce(&mut T) -> R<()>,
) -> R<Scan> {
    reboot_after(t, s, Duration::from_secs(12), stop, validate)
}

fn reboot_after<T: Transport>(
    t: &mut T,
    s: &str,
    delay: Duration,
    stop: impl Fn() -> bool,
    validate: impl FnOnce(&mut T) -> R<()>,
) -> R<Scan> {
    if stop() {
        return Err("cancelled".into());
    }
    let boot_id = |t: &mut T| {
        shell(t, s, "cat /proc/sys/kernel/random/boot_id")
            .ok()
            .filter(|v| !v.is_empty())
    };
    let before = boot_id(t);
    let waiting = Instant::now();
    while let Some(left) = delay.checked_sub(waiting.elapsed()) {
        if stop() {
            return Err("cancelled".into());
        }
        thread::sleep(left.min(Duration::from_millis(100)));
    }
    if stop() {
        return Err("cancelled".into());
    }
    validate(t)?;
    if before.is_some() && boot_id(t) != before {
        return Err("Boot changed before reboot".into());
    }
    if stop() {
        return Err("cancelled".into());
    }
    t.run(&["-s", s, "reboot"])?;
    let start = Instant::now();
    let mut down = false;
    while start.elapsed() < Duration::from_secs(120) {
        if stop() {
            return Err("cancelled".into());
        }
        thread::sleep(Duration::from_secs(1));
        if shell(t, s, "getprop sys.boot_completed").as_deref() != Ok("1") {
            down = true;
            continue;
        }
        if !down
            && !before.as_ref().is_some_and(|v| {
                shell(t, s, "cat /proc/sys/kernel/random/boot_id")
                    .is_ok_and(|new| !new.is_empty() && new != *v)
            })
        {
            continue;
        }
        if let Ok(d) = scan(t, s)
            && d.users.iter().any(|u| !u.rows.is_empty())
        {
            return Ok(d);
        }
    }
    Err("timeout".into())
}
#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct Goal {
    pub user: u32,
    pub package: String,
    pub from: Status,
    pub to: Status,
    pub stop: bool,
    pub clear: bool,
}
#[derive(Default)]
pub struct Caps {
    pm: String,
    cmd: String,
    am: String,
}
impl Caps {
    pub fn read(t: &mut impl Transport, s: &str) -> Self {
        Self {
            pm: shell(t, s, "pm help").unwrap_or_default(),
            cmd: shell(t, s, "cmd package help").unwrap_or_default(),
            am: shell(t, s, "cmd activity help").unwrap_or_default(),
        }
    }
    pub fn supports_default_state(&self) -> bool {
        self.supports("pm default-state")
    }
    fn supports(&self, verb: &str) -> bool {
        let help = match verb.split_whitespace().next() {
            Some("cmd") => &self.cmd,
            Some("am") => &self.am,
            _ => &self.pm,
        };
        let k = verb.split_whitespace().last().unwrap();
        help.lines()
            .any(|l| l.split_whitespace().next() == Some(k) && l.contains("--user"))
    }
}
pub fn plan(d: &Scan, g: &Goal, c: &Caps) -> R<Vec<String>> {
    let sdk = d.sdk.ok_or("SDK ?")?;
    let u = d
        .users
        .iter()
        .find(|u| u.id == Some(g.user))
        .ok_or("profile ?")?;
    if !valid(&g.package)
        || !u.issues.is_empty()
        || u.rows.get(&g.package) != Some(&g.from)
        || [g.from, g.to].contains(&Unknown)
    {
        return Err("unknown / stale".into());
    }
    if g.from == g.to {
        return Ok(vec![]);
    }
    let install = if c.supports("cmd package install-existing") {
        "cmd package install-existing"
    } else {
        "pm install-existing"
    };
    let (remove, restore) = match sdk {
        0..=18 => return Err("SDK <19".into()),
        19..=20 => ("pm block", "pm unblock"),
        21..=22 => ("pm hide", "pm unhide"),
        _ => ("pm uninstall", install),
    };
    let mut steps = vec![];
    if g.to == Uninstalled {
        if !c.supports(restore) {
            return Err(format!("unsupported: {restore} --user"));
        }
        steps.push(remove)
    } else {
        if g.from == Uninstalled {
            steps.push(restore)
        }
        if g.to == Disabled {
            if sdk < 23 {
                return Err("SDK <23".into());
            }
            steps.push("pm disable-user");
            if g.stop || g.clear {
                steps.push("am force-stop")
            }
        } else if g.from == Disabled {
            steps.push("pm enable")
        }
    }
    if g.clear {
        if g.to == Enabled && !(sdk < 21 && g.from == Uninstalled) {
            return Err("clear".into());
        }
        steps.push("pm clear")
    }
    steps
        .into_iter()
        .map(|v| {
            if c.supports(v) {
                Ok(format!("{v} --user {} {}", g.user, g.package))
            } else {
                Err(format!("unsupported: {v} --user"))
            }
        })
        .collect()
}
pub fn execute(t: &mut impl Transport, d: &Scan, g: &Goal, c: &Caps) -> R<Status> {
    execute_checked(t, d, g, c, |_, _| Ok(()))
}

/// Revalidate against the actual intermediate state before every command.
pub fn execute_checked<T: Transport>(
    t: &mut T,
    d: &Scan,
    g: &Goal,
    c: &Caps,
    mut before: impl FnMut(&mut T, Status) -> R<()>,
) -> R<Status> {
    let s = &d.serial;
    let steps = plan(d, g, c)?;
    let mut state = g.from;
    for cmd in steps {
        before(t, state)?;
        let answer = shell(t, s, &cmd)?;
        if cmd.starts_with("pm clear") && answer != "Success" {
            return Err("clear ?".into());
        }
        let mut profile = Profile {
            id: Some(g.user),
            ..Default::default()
        };
        inventory(t, s, &mut profile);
        state = *profile.rows.get(&g.package).unwrap_or(&Unknown);
        if cmd.contains("install-existing") && g.to == Disabled && state == Enabled {
            continue;
        }
        if state != g.to {
            return Err(format!("verification: {state:?}"));
        }
    }
    Ok(state)
}
#[cfg(test)]
mod tests {
    use super::*;
    struct Device {
        state: Status,
        commands: Vec<String>,
        refuse: bool,
    }
    impl Transport for Device {
        fn run(&mut self, a: &[&str]) -> R<String> {
            assert_eq!(a[..3], ["-s", "A", "shell"]);
            let cmd = a[3..].join(" ");
            if cmd.starts_with("pm list packages") {
                assert!(cmd.ends_with("--user 10"));
                let has = if a.contains(&"-u") {
                    true
                } else if a.contains(&"-e") {
                    self.state == Enabled
                } else if a.contains(&"-d") {
                    return Ok(if self.state == Disabled {
                        "package:a"
                    } else {
                        ""
                    }
                    .into());
                } else {
                    self.state != Uninstalled
                };
                return Ok(if has {
                    "package:android\npackage:a"
                } else {
                    "package:android"
                }
                .into());
            }
            let answer = match cmd.as_str() {
                "pm help" => {
                    return Ok(
                        "disable-user --user\nenable --user\nuninstall --user\nclear --user".into(),
                    );
                }
                "cmd package help" => return Ok("install-existing --user".into()),
                "cmd activity help" => return Ok("force-stop --user".into()),
                "cmd package install-existing --user 10 a" | "pm enable --user 10 a" => Enabled,
                "pm uninstall --user 10 a" => Uninstalled,
                "pm disable-user --user 10 a" => Disabled,
                "am force-stop --user 10 a" | "pm clear --user 10 a" => self.state,
                _ => panic!("Unexpected command {cmd}"),
            };
            self.commands.push(cmd);
            if !self.refuse {
                self.state = answer;
            }
            Ok("Success".into())
        }
    }
    #[test]
    fn execution_verifies_each_write_and_refuses_stale_or_unsafe_plans() {
        let mut d = scan(&mut crate::tests::Fake, "A").unwrap();
        d.sdk = Some(36);
        let mut t = Device {
            state: Enabled,
            commands: vec![],
            refuse: false,
        };
        let caps = Caps::read(&mut t, "A");
        let mut g = Goal {
            user: 10,
            package: "a".into(),
            from: Enabled,
            to: Disabled,
            stop: false,
            clear: true,
        };
        // Android may return Success while ignoring disable. Never clear in that case.
        t.refuse = true;
        assert_eq!(
            execute(&mut t, &d, &g, &caps).unwrap_err(),
            "verification: Enabled"
        );
        assert_eq!(t.commands, ["pm disable-user --user 10 a"]);
        t.commands.clear();
        t.refuse = false;
        assert_eq!(execute(&mut t, &d, &g, &caps).unwrap(), Disabled);
        assert_eq!(
            t.commands,
            [
                "pm disable-user --user 10 a",
                "am force-stop --user 10 a",
                "pm clear --user 10 a"
            ]
        );
        g.clear = false;
        for to in [Enabled, Uninstalled, Disabled, Enabled, Enabled] {
            d.users[0].rows.insert("a".into(), t.state);
            g.from = t.state;
            g.to = to;
            assert_eq!(execute(&mut t, &d, &g, &caps).unwrap(), to);
        }
        assert_eq!(
            t.commands[3..],
            [
                "pm enable --user 10 a",
                "pm uninstall --user 10 a",
                "cmd package install-existing --user 10 a",
                "pm disable-user --user 10 a",
                "pm enable --user 10 a"
            ]
        );
        g.from = Disabled;
        assert!(execute(&mut t, &d, &g, &caps).is_err());
        d.users[0].rows.insert("a".into(), Disabled);
        g.clear = true;
        assert!(execute(&mut t, &d, &g, &caps).is_err());
        g.clear = false;
        d.sdk = Some(18);
        assert!(execute(&mut t, &d, &g, &caps).is_err());
        d.sdk = Some(22);
        d.users[0].rows.insert("a".into(), Enabled);
        g.from = Enabled;
        g.to = Disabled;
        assert!(execute(&mut t, &d, &g, &caps).is_err());
        d.sdk = Some(36);
        assert!(execute(&mut t, &d, &g, &Caps::default()).is_err());
        assert_eq!(t.commands.len(), 8);
    }

    #[test]
    fn reboot_requires_a_new_boot_or_observed_downtime() {
        struct Boot(u8);
        impl Transport for Boot {
            fn run(&mut self, a: &[&str]) -> R<String> {
                match a {
                    ["-s", "A", "reboot"] => Ok(String::new()),
                    ["-s", "A", "shell", "getprop", "sys.boot_completed"] => Ok("1".into()),
                    ["-s", "A", "shell", "cat", "/proc/sys/kernel/random/boot_id"] => {
                        self.0 += 1;
                        Ok(if self.0 < 4 { "before" } else { "after" }.into())
                    }
                    _ => crate::tests::Fake.run(a),
                }
            }
        }
        let mut boot = Boot(0);
        assert_eq!(
            reboot_after(&mut boot, "A", Duration::ZERO, || false, |_| Ok(()))
                .unwrap()
                .current,
            Some(10)
        );
        assert_eq!(boot.0, 4);
        assert_eq!(reboot(&mut boot, "A", || true).unwrap_err(), "cancelled");
    }
    #[test]
    fn cancelled_or_changed_target_never_receives_reboot() {
        struct Before(u32);
        impl Transport for Before {
            fn run(&mut self, a: &[&str]) -> R<String> {
                assert_eq!(
                    a,
                    ["-s", "A", "shell", "cat", "/proc/sys/kernel/random/boot_id"]
                );
                self.0 += 1;
                Ok(self.0.to_string())
            }
        }
        let mut t = Before(0);
        let polls = std::cell::Cell::new(0);
        let cancelled = reboot_checked(
            &mut t,
            "A",
            || {
                polls.set(polls.get() + 1);
                polls.get() > 1
            },
            |_| panic!("no revalidation during cancellation"),
        );
        assert_eq!(cancelled.unwrap_err(), "cancelled");
        assert_eq!(t.0, 1);
        let failed = reboot_after(
            &mut t,
            "A",
            Duration::ZERO,
            || false,
            |_| Err("profile replaced".into()),
        );
        assert_eq!(failed.unwrap_err(), "profile replaced");
        assert_eq!(t.0, 2);
        let changed = reboot_after(&mut t, "A", Duration::ZERO, || false, |_| Ok(()));
        assert_eq!(changed.unwrap_err(), "Boot changed before reboot");
    }

    #[test]
    fn versions() {
        let mut d = scan(&mut crate::tests::Fake, "A").unwrap();
        let mut g = Goal {
            user: 10,
            package: "a".into(),
            from: Enabled,
            to: Uninstalled,
            stop: false,
            clear: false,
        };
        let c = Caps {
            pm: [
                "uninstall",
                "install-existing",
                "disable-user",
                "block",
                "unblock",
                "hide",
                "unhide",
                "clear",
            ]
            .map(|v| format!("{v} --user"))
            .join("\n"),
            am: "force-stop --user".into(),
            ..Default::default()
        };
        for (sdk, v) in [
            (19, "block"),
            (21, "hide"),
            (23, "uninstall"),
            (25, "uninstall"),
            (26, "uninstall"),
            (36, "uninstall"),
        ] {
            d.sdk = Some(sdk);
            assert_eq!(plan(&d, &g, &c).unwrap(), [format!("pm {v} --user 10 a")]);
            assert!(plan(&d, &g, &Caps::default()).is_err())
        }
        g.to = Disabled;
        assert_eq!(plan(&d, &g, &c).unwrap().len(), 1);
        g.clear = true;
        assert_eq!(plan(&d, &g, &c).unwrap().len(), 3);
        g.user = 999;
        assert!(plan(&d, &g, &c).is_err())
    }
}
