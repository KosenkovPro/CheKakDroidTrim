use super::*;
pub fn reboot(t: &mut impl Transport, s: &str, stop: impl Fn() -> bool) -> R<Scan> {
    let before = shell(t, s, "cat /proc/sys/kernel/random/boot_id")
        .ok()
        .filter(|v| !v.is_empty());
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
    let s = &d.serial;
    let steps = plan(d, g, c)?;
    let mut state = g.from;
    for cmd in steps {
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
