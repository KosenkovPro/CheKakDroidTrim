//! Route Android jobs independently of the desktop window and IPC.
use super::*;
pub(super) use trim_core::plan::PlanContext;

#[cfg(test)]
pub(crate) fn fixture_plan(
    d: &Scan,
    generations: std::collections::BTreeMap<u32, u32>,
) -> PlanContext {
    PlanContext {
        serial: d.serial.clone(),
        current: d.current.unwrap(),
        sdk: d.sdk.unwrap(),
        fingerprint: d.props["ro.build.fingerprint"].clone(),
        generations,
    }
}

#[derive(Deserialize)]
#[serde(tag = "kind")]
pub(super) enum Job {
    PrivacyFile,
    PrivacyWatch {
        user: u32,
        generation: u32,
        package: String,
        seconds: u32,
    },
    PrivacyScan {
        user: u32,
        generation: u32,
        package: String,
    },
    RegistryInventory {
        user: u32,
        generation: u32,
        versions: bool,
    },
    Reactivations {
        acknowledge: Option<String>,
    },
    Performance {
        request: performance::Request,
    },
    PrivacyProfile {
        request: privacy_profile::Request,
        digest: Option<String>,
    },
    InspectArchive {
        country: Option<String>,
        #[serde(rename = "deviceGroups")]
        groups: Option<Vec<String>>,
    },
    OemAudit,
    OemCatalog {
        sample: Option<String>,
    },
    Transfer {
        request: transfer::Request,
    },
    RecoveryKit {
        user: u32,
        packages: Vec<String>,
        snapshot: String,
        verify: Option<String>,
    },
    Guarded {
        request: safe::Request,
        context: PlanContext,
    },
    SystemHealth {
        user: u32,
    },
    SourceLibrary {
        request: decompile::library::Request,
    },
    Sources {
        browse: decompile::Browse,
    },
    ServiceCandidates {
        user: u32,
        actions: Vec<String>,
    },
    ProfileLinks {
        user: u32,
        packages: Option<Vec<String>>,
    },
    Links {
        user: u32,
    },
    Policy {
        mode: String,
        context: Option<PlanContext>,
    },
    Probe {
        user: u32,
        package: String,
        op: String,
        approved: Option<String>,
        archive: Option<String>,
        context: Option<PlanContext>,
    },
    Wireless {
        op: String,
        addr: String,
        pin: String,
    },
    Storage,
    List,
    Scan,
    Inspect {
        user: u32,
        package: String,
    },
    Profile {
        user: u32,
    },
    Backup,
    Forecast {
        user: u32,
        goals: Vec<Goal>,
    },
    Preview {
        goals: Vec<Goal>,
        context: PlanContext,
    },
    RestorePlan {
        request: selection::Request,
    },
    Apply {
        goals: Vec<Goal>,
        context: PlanContext,
        selection: Option<selection::Approval>,
        expert: bool,
    },
    Reboot {
        context: PlanContext,
    },
}

type Confirmation<'a> = dyn Fn(u32, &[String], &str) -> R<()> + 'a;
pub(super) struct Context<'a> {
    pub id: u64,
    pub dir: &'a Path,
    pub serial: &'a str,
    pub adb_path: &'a str,
    pub event: &'a dyn Fn(Value),
    pub confirm: &'a Confirmation<'a>,
}
fn free_bytes(t: &mut impl Transport, s: &str) -> Option<i64> {
    let df = shell(t, s, "df -k /data").ok()?;
    let line = df.lines().last()?;
    if !line.ends_with("/data") {
        return None;
    }
    line.split_whitespace()
        .nth(3)?
        .parse::<i64>()
        .ok()
        .filter(|n| *n >= 0)?
        .checked_mul(1024)
}

fn revalidate(
    t: &mut impl Transport,
    d: &Scan,
    g: &Goal,
    expected: Status,
    mode: &str,
    cats: &[Value],
) -> R<()> {
    let live = scan(t, &d.serial)?;
    let fingerprint = d
        .props
        .get("ro.build.fingerprint")
        .filter(|f| firmware::readable(f).is_some())
        .ok_or("Firmware unavailable")?;
    if live.props.get("ro.build.fingerprint") != Some(fingerprint) || live.sdk != d.sdk {
        return Err("Firmware changed".into());
    }
    if d.current.is_none() || d.current != live.current {
        return Err("Active user changed or unavailable".into());
    }
    if !live.users.iter().any(|u| {
        u.id == Some(g.user) && u.issues.is_empty() && u.rows.get(&g.package) == Some(&expected)
    }) {
        return Err("Target changed or unavailable".into());
    }
    if g.to != Status::Enabled || g.clear || g.stop {
        let (roles, missing) = guard::role_report(t, &d.serial, g.user);
        guard::check(mode, g, cats, &roles)?;
        let sdk = d.sdk.ok_or("SDK ?")?;
        if missing.iter().any(|role| {
            sdk >= match role.as_str() {
                "wallet" => 35,
                "dialer" | "sms" | "browser" | "emergency" | "call screening" => 29,
                "autofill" => 26,
                "always-on VPN" | "home" => 24,
                _ => 0,
            }
        }) {
            return Err("Role check incomplete".into());
        }
    }
    if stopped() {
        return Err("cancelled".into());
    }
    Ok(())
}

pub(super) fn run(
    ctx: Context<'_>,
    job: Job,
    t: &mut impl Transport,
    rollback: &mut impl Transport,
) -> R<Value> {
    let Context {
        id,
        dir,
        serial: s,
        adb_path,
        event,
        confirm,
    } = ctx;
    if let Job::Reactivations { acknowledge } = job {
        return reactivation::history(dir, s, acknowledge.as_deref());
    }
    if matches!(job, Job::PrivacyFile) {
        return privacy_scan::choose();
    }
    if let Job::PrivacyWatch {
        user,
        generation,
        ref package,
        seconds,
    } = job
    {
        return privacy_watch::observe(t, s, user, generation, package, seconds);
    }
    if let Job::PrivacyScan {
        user,
        generation,
        ref package,
    } = job
    {
        return privacy_scan::installed(t, s, user, generation, package);
    }
    if let Job::InspectArchive { country, groups } = job {
        let scenario = containers::selection::Scenario::new(s, country, groups)?;
        let mut report = containers::choose(dir)?;
        if !s.is_empty() {
            report["selection"] = containers::selection::simulate(t, s, &report, scenario)?;
        }
        return Ok(report);
    }
    if let Job::Transfer { request } = job {
        return transfer::run(dir, s, request, event);
    }
    if let Job::RecoveryKit {
        user,
        packages,
        snapshot,
        verify,
    } = job
    {
        return recovery::kit(dir, s, user, &snapshot, &packages, verify.as_deref());
    }
    if let Job::OemCatalog { sample } = job {
        return oem::offline(sample.as_deref());
    }
    if let Job::SourceLibrary { request } = job {
        return decompile::library::run(dir, s, request);
    }
    if let Job::Sources { browse } = job {
        return decompile::browse(dir, s, browse);
    }
    // A concurrent write may change the inventory mid-scan. In that case
    // retain the previous watch baseline and still serve the inventory.
    let watch_lease = if matches!(job, Job::Scan) {
        acquire_device(dir).ok()
    } else {
        None
    };
    // Independent MCP and desktop instances must not interleave writes.
    let _lease = if matches!(
        job,
        Job::PrivacyProfile { .. }
            | Job::Apply { .. }
            | Job::Reboot { .. }
            | Job::Policy { .. }
            | Job::Guarded { .. }
    ) || matches!(&job,Job::Probe{op,..} if op=="install_apk" || op=="backup_apk")
    {
        Some(acquire_device(dir)?)
    } else {
        None
    };
    // Revoking local write access never requires a live connection. Keep
    // the device lease above so this cannot race a write already in progress.
    if let Job::Policy { mode, .. } = &job
        && mode == "read"
    {
        return guard::change(dir, s, mode);
    }
    if adb_path.is_empty() {
        return Err("ADB ?".into());
    }
    if let Job::Performance { request } = job {
        return performance::run(t, dir, s, request, |index, total| {
            event(
                json!({"stage":format!("Performance {index}/{total}"),"status":"sample","ms":0,"lines":0}),
            )
        });
    }
    if let Job::Wireless { op, addr, pin } = job {
        return lab::wireless(t, &op, &addr, &pin);
    }
    if matches!(job, Job::List) {
        let version = t.run(&["version"])?;
        return Ok(json!({"path":adb_path,"version":version,"devices":devices(t)?}));
    }
    if let Job::RegistryInventory {
        user,
        generation,
        versions,
    } = job
    {
        return registry_inventory(t, s, user, generation, versions);
    }
    if let Job::Profile { user } = job {
        let mut u = Profile {
            id: Some(user),
            ..Default::default()
        };
        inventory(t, s, &mut u);
        return Ok(json!(u));
    }
    if let Job::SystemHealth { user } = job {
        let report = match scan(t, s) {
            Ok(d) => health::diagnose(t, &d, user),
            Err(e) if e == "offline" => health::Report::disconnected(user),
            Err(e) => return Err(e),
        };
        if stopped() {
            return Err("cancelled".into());
        }
        return Ok(json!(report));
    }
    let context = match &job {
        Job::Reboot { context } => Some(context),
        Job::Policy { context, .. } => Some(context.as_ref().ok_or("Missing approval context")?),
        Job::Probe {
            context: None, op, ..
        } if op == "backup_apk" => {
            return Err("Missing approval context".into());
        }
        Job::Apply { context, goals, .. } | Job::Preview { context, goals } => {
            if goals
                .iter()
                .any(|g| !context.generations.contains_key(&g.user))
            {
                return Err("Missing profile identity".into());
            }
            Some(context)
        }
        Job::Guarded { context, request } => {
            if !context.generations.contains_key(&request.user) {
                return Err("Missing profile identity".into());
            }
            Some(context)
        }
        Job::Probe {
            context: Some(context),
            user,
            ..
        } => {
            if !context.generations.contains_key(user) {
                return Err("Missing profile identity".into());
            }
            Some(context)
        }
        _ => None,
    };
    if let Some(context) = context {
        if context.serial != s {
            return Err("Device mismatch".into());
        }
        context.check_profiles(&identity::generations(t, s)?)?;
    }
    let initial_ids = matches!(job, Job::Scan | Job::Backup)
        .then(|| identity::generations(t, s).ok())
        .flatten();
    let d = scan(t, s)?;
    if let Some(context) = context {
        context.check_scan(&d)?;
        context.check_profiles(&identity::generations(t, s)?)?;
    }
    if stopped() {
        return Err("cancelled".into());
    }
    let policy = guard::mode(dir, s);
    let mut roles = std::collections::BTreeMap::new();
    let mut role_issues = std::collections::BTreeMap::new();
    if matches!(job, Job::Scan | Job::Preview { .. } | Job::Apply { .. }) {
        for uid in d
            .users
            .iter()
            .filter(|u| u.issues.is_empty())
            .filter_map(|u| u.id)
        {
            if matches!(job, Job::Scan) {
                let (found, missing) = guard::role_report(t, s, uid);
                roles.insert(uid, found);
                role_issues.insert(uid, missing);
            } else {
                roles.insert(uid, guard::roles(t, s, uid));
            }
        }
    }
    match job {
        Job::Performance { .. }
        | Job::SourceLibrary { .. }
        | Job::Sources { .. }
        | Job::Wireless { .. }
        | Job::SystemHealth { .. } => unreachable!(),
        Job::PrivacyProfile { request, digest } => {
            privacy_profile::run(t, dir, &d, request, digest)
        }
        Job::Guarded { request, context } => {
            let user = request.user;
            let ids = request.packages.clone();
            safe::run(t, rollback, &d, dir, request, &context, |point| {
                confirm(user, &ids, point)
            })
        }
        Job::Reactivations { .. }
        | Job::PrivacyWatch { .. }
        | Job::PrivacyScan { .. }
        | Job::PrivacyFile
        | Job::InspectArchive { .. }
        | Job::Transfer { .. }
        | Job::RecoveryKit { .. }
        | Job::OemCatalog { .. } => {
            unreachable!()
        }
        Job::OemAudit => Ok(oem::audit(t, &d)),
        Job::ServiceCandidates { user, actions } => {
            if !d
                .users
                .iter()
                .any(|u| u.id == Some(user) && u.issues.is_empty())
                || actions.is_empty()
                || actions.len() > 32
                || actions.iter().any(|a| !valid(a))
            {
                return Err("Invalid service actions or incomplete profile".into());
            }
            let mut rows = std::collections::BTreeMap::new();
            for action in actions {
                if stopped() {
                    return Err("cancelled".into());
                }
                let text = shell(
                    t,
                    s,
                    &format!("cmd package query-services --components --user {user} -a {action}"),
                )?;
                let mut components = std::collections::BTreeSet::new();
                if text.trim() != "No services found" {
                    for line in text.lines().map(str::trim).filter(|v| !v.is_empty()) {
                        let (pkg, class) =
                            line.split_once('/').ok_or("Unexpected service result")?;
                        if !valid(pkg)
                            || class.is_empty()
                            || !class
                                .bytes()
                                .all(|b| b.is_ascii_alphanumeric() || b"._$".contains(&b))
                            || components.len() >= 512
                        {
                            return Err("Invalid or oversized service result".into());
                        }
                        components.insert(line.to_owned());
                    }
                    if components.is_empty() {
                        return Err("Empty service response".into());
                    }
                }
                rows.insert(action, components);
            }
            Ok(json!(rows))
        }
        Job::ProfileLinks { user, packages } => {
            profile_links::read(t, &d, dir, user, packages, |i, n, p| {
                event(
                    json!({"stage":format!("APK {i}/{n} · {p}"),"ms":0,"lines":0,"status":"scan"}),
                )
            })
        }
        Job::Links { user } => links::read(t, &d, user),
        Job::Policy { mode, .. } => guard::change(dir, s, &mode),
        Job::Storage => Ok(
            json!({"data":shell(t,s,"df -k /data")?,"battery":shell(t,s,"dumpsys battery").ok(),"boot":shell(t,s,"getprop sys.boot_completed").ok()}),
        ),
        Job::Probe {
            user,
            package,
            op,
            approved,
            archive,
            ..
        } if op == "verify_apk" || op == "install_apk" => archive::verify(
            t,
            dir,
            &d,
            user,
            &package,
            archive.as_deref(),
            if op == "install_apk" {
                Some(approved.as_deref().ok_or("Archive confirmation missing")?)
            } else {
                None
            },
        ),
        Job::Probe {
            user, package, op, ..
        } if op == "archive_versions" => vault::list(dir, &d, user, &package),
        Job::Probe {
            user,
            package,
            op,
            context: Some(context),
            ..
        } if op == "backup_apk" => {
            lab::backup(t, &d, user, &package, dir, context.generations[&user])
        }
        Job::Probe {
            user, package, op, ..
        } => lab::inspect(t, &d, user, &package, dir, &op),
        Job::Profile { .. } | Job::RegistryInventory { .. } | Job::List => unreachable!(),
        Job::Scan => {
            let mut v = json!(d);
            v["policy"] = json!(policy);
            v["meta"] = inventory_meta(t, &d, dir);
            let stable = initial_ids.filter(|ids| v["meta"]["profileGenerations"] == json!(ids));
            if stable.is_none() {
                v["meta"]["profileGenerations"] = Value::Null;
            }
            v["reactivation"] = if watch_lease.is_some() {
                stable
                    .as_ref()
                    .ok_or_else(|| "Profile identity unavailable or changed during scan".to_owned())
                    .and_then(|ids| reactivation::observe(dir, &d, ids))
                    .unwrap_or_else(|e| json!({"issue":e}))
            } else {
                json!({"issue":"busy"})
            };
            v["oem"] = oem::detect(t, &d);
            v["oem"]["firmware"] = v["meta"]["firmware"].clone();
            v["roles"] = json!(roles);
            v["roleIssues"] = json!(role_issues);
            v["critical"] = json!(
                d.users
                    .iter()
                    .flat_map(|u| u.rows.keys())
                    .filter(|p| guard::critical(p))
                    .collect::<std::collections::BTreeSet<_>>()
            );
            Ok(v)
        }
        Job::Reboot { .. } if policy == "read" => Err("Read only".into()),
        Job::Inspect { user, package } => {
            let profile = d
                .users
                .iter()
                .find(|u| u.id == Some(user) && u.rows.contains_key(&package))
                .ok_or("Unknown target")?;
            if profile.issues.iter().any(|e| e.ends_with("denied")) {
                return Err("denied".into());
            }
            Ok(json!(package_flags(t, s, user, &package)?))
        }
        Job::Backup => {
            let mut meta = inventory_meta(t, &d, dir);
            if meta["profileGenerations"] != json!(initial_ids) {
                meta["profileGenerations"] = Value::Null;
            }
            Ok(json!(backup(dir, &d, meta)?))
        }
        Job::Reboot { context } => {
            event(json!({"stage":"reboot","status":"waiting","ms":0,"lines":0}));
            let result = reboot_checked(t, s, stopped, |t| {
                context.check_profiles(&identity::generations(t, s)?)?;
                context.check_scan(&scan(t, s)?)?;
                context.check_profiles(&identity::generations(t, s)?)?;
                if guard::mode(dir, s) != policy {
                    return Err("Access mode changed".into());
                }
                Ok(())
            })?;
            Ok(json!(result))
        }
        Job::Forecast { user, goals } => {
            let profile = d
                .users
                .iter()
                .find(|u| u.id == Some(user) && u.issues.is_empty())
                .ok_or("Incomplete profile")?;
            let mut seen = std::collections::BTreeSet::new();
            if goals.is_empty()
                || goals.iter().any(|g| {
                    g.user != user
                        || !valid(&g.package)
                        || !seen.insert(&g.package)
                        || profile.rows.get(&g.package) != Some(&g.from)
                        || g.from == Status::Unknown
                        || g.to == Status::Unknown
                        || g.stop
                        || g.clear
                })
            {
                return Err("Invalid or stale forecast targets".into());
            }
            let mut live = links::read(t, &d, user)?;
            let (roles, missing) = guard::role_report(t, s, user);
            let cats = catalogs(dir);
            let caps = Caps::read(t, s);
            let mut targets = vec![];
            let mut bytes = 0;
            for g in &goals {
                if stopped() {
                    return Err("cancelled".into());
                }
                let check =
                    guard::check(&policy, g, &cats, &roles).and_then(|_| plan(&d, g, &caps));
                let mut target = json!({"package":g.package,"from":g.from,"to":g.to,"critical":guard::critical(&g.package),"conflict":guard::conflict(&cats,&g.package),"check":check});
                match lab::inspect(t, &d, user, &g.package, dir, "apk_components") {
                    Ok(mut report) => {
                        bytes += serde_json::to_vec(&report).map_err(err)?.len();
                        if bytes > 32 * 1024 * 1024 {
                            return Err(
                                "Manifest batch exceeds 32 MiB. Select fewer packages.".into()
                            );
                        }
                        target["parts"] = report["parts"].take()
                    }
                    Err(e) => target["issue"] = json!(e),
                }
                targets.push(target);
            }
            if stopped() {
                return Err("cancelled".into());
            }
            let mut latest = Profile {
                id: Some(user),
                ..Default::default()
            };
            inventory(t, s, &mut latest);
            if !latest.issues.is_empty() || latest.rows != profile.rows {
                return Err("Profile changed or stale during forecast".into());
            }
            match shell(t, s, "dumpsys package providers")
                .and_then(|raw| links::authorities(&raw, &profile.rows))
            {
                Ok(providers) => live["providers"] = json!(providers),
                Err(issue) => live["providerIssue"] = json!(issue),
            }
            if stopped() {
                return Err("cancelled".into());
            }
            live["states"] = json!(profile.rows);
            live["roles"] = json!(roles);
            live["missingRoles"] = json!(missing);
            live["targets"] = json!(targets);
            live["policy"] = json!(policy);
            live["profile"] = json!(user);
            Ok(live)
        }
        Job::Preview { goals, .. } => {
            let cats = catalogs(dir);
            let caps = Caps::read(t, s);
            Ok(json!(
                goals
                    .iter()
                    .map(|g| roles
                        .get(&g.user)
                        .ok_or_else(|| String::from("Profile unavailable"))
                        .and_then(|r| guard::check(&policy, g, &cats, r))
                        .and_then(|_| plan(&d, g, &caps)))
                    .collect::<Vec<_>>()
            ))
        }
        Job::RestorePlan { request } => {
            let mut plan = selection::resolve(dir, &d, &request)?;
            let live = identity::generations(t, s)
                .ok()
                .and_then(|ids| ids.get(&request.user).copied());
            plan["profileIdentity"] = json!(match (plan["profileGeneration"].as_u64(), live) {
                (Some(saved), Some(current)) if saved == u64::from(current) => "matched",
                (Some(_), Some(_)) => "replaced",
                _ => "unknown",
            });
            Ok(plan)
        }
        Job::Apply {
            goals,
            context,
            expert,
            selection,
        } => {
            let caps = Caps::read(t, s);
            let cats = catalogs(dir);
            if policy == "read" {
                return Err("Read only".into());
            }
            let mut seen = std::collections::BTreeSet::new();
            if goals.is_empty() || goals.iter().any(|g| !seen.insert((g.user, &g.package))) {
                return Err("Empty or duplicate targets".into());
            }
            let effective = if policy == "expert" && !expert {
                "advanced"
            } else {
                &policy
            };
            if let Some(confirmation) = &selection {
                let saved = confirmation.recheck(dir, &d, &goals)?;
                if saved
                    .iter()
                    .any(|(id, expected)| context.generations.get(id) != Some(expected))
                {
                    return Err("Android profile was replaced".into());
                }
                for g in &goals {
                    guard::check(
                        effective,
                        g,
                        &cats,
                        roles.get(&g.user).ok_or("Profile unavailable")?,
                    )?;
                    plan(&d, g, &caps)?;
                }
            }
            let meta = inventory_meta(t, &d, dir);
            let ids = serde_json::from_value(meta["profileGenerations"].clone())
                .map_err(|_| "Missing profile identity")?;
            context.check_profiles(&ids)?;
            let point = backup(dir, &d, meta)?;
            let batch = now();
            log(
                dir,
                &json!({"time":batch,"serial":s,"entry":{"batch":batch,"point":Path::new(&point).file_name().and_then(|x|x.to_str())}}),
            )?;
            let before = free_bytes(t, s);
            let mut result = vec![];
            for g in goals {
                if stopped() {
                    break;
                }
                let restricted = roles
                    .get(&g.user)
                    .ok_or_else(|| String::from("Profile unavailable"))
                    .and_then(|r| guard::check(effective, &g, &cats, r));
                log(
                    dir,
                    &json!({"time":now(),"id":id,"serial":s,"entry":{"start":g}}),
                )?;
                let res = if let Err(reason) = restricted {
                    Err(reason)
                } else {
                    execute_checked(t, &d, &g, &caps, |t, expected| {
                        revalidate(t, &d, &g, expected, effective, &cats)?;
                        context.check_profiles(&identity::generations(t, s)?)
                    })
                };
                let row = json!({"goal":g,"result":res,"batch":batch});
                event(row.clone());
                result.push(row);
                if let Err(ref e) = res
                    && (selection.is_some()
                        || !matches!(e.as_str(), "denied" | "unsupported" | "failure" | "Unsafe"))
                {
                    break;
                }
            }
            if let (Some(a), Some(b), Some(row)) = (before, free_bytes(t, s), result.last_mut()) {
                row["observedDataFreeDeltaBytes"] = json!(b - a);
            }
            Ok(json!(result))
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::RefCell;
    #[derive(Default)]
    struct Sim {
        scans: usize,
        identity_reads: usize,
        fault: &'static str,
        disabled: bool,
        writes: Vec<String>,
    }
    impl Transport for Sim {
        fn run(&mut self, args: &[&str]) -> R<String> {
            match args {
                ["devices", "-l"] => {
                    self.scans += 1;
                    return Ok(if self.fault == "offline" {
                        ""
                    } else {
                        "sim device"
                    }
                    .into());
                }
                ["version"] => return Ok("lab".into()),
                ["-s", "sim", "shell", ..] => (),
                _ => panic!("{args:?}"),
            }
            let cmd = args[3..].join(" ");
            if cmd == "dumpsys user | grep 'UserInfo.*serialNo='" {
                self.identity_reads += 1;
            }
            let changed = self.scans >= 2;
            let response = match cmd.as_str() {
                "getprop ro.build.version.sdk" => "36",
                "getprop ro.build.fingerprint" if changed && self.fault == "ota" => "new",
                c if c.starts_with("getprop ") => "lab",
                "am get-current-user"
                    if (changed && self.fault == "user")
                        || (self.scans >= 3 && self.fault == "late") =>
                {
                    "0"
                }
                "am get-current-user" => "10",
                "pm list users" => "UserInfo{10:Lab:10}",
                "pm list packages -s -u --show-versioncode --user 10" => {
                    "package:org.test.app versionCode:100"
                }
                c if c.starts_with("pm list packages -s") && c.ends_with("--user 10") => {
                    let disabled = self.disabled || (changed && self.fault == "state");
                    if c.contains(" -d ") {
                        if disabled { "package:org.test.app" } else { "" }
                    } else if c.contains(" -e ") && disabled {
                        "package:org.test.other"
                    } else {
                        "package:org.test.app\npackage:org.test.other"
                    }
                }
                "pm help" => "disable-user --user\nenable --user\nclear --user",
                "cmd activity help" => "force-stop --user",
                "cmd package help" => "",
                "settings --user 10 get secure default_input_method"
                    if changed && self.fault == "keyboard" =>
                {
                    "org.test.app/.Ime"
                }
                "settings --user 10 get secure assistant" if changed && self.fault == "missing" => {
                    return Err("denied".into());
                }
                c if c.starts_with("settings --user 10 get ")
                    || c.starts_with("cmd role get-role-holders ") =>
                {
                    "null"
                }
                c if c.starts_with("cmd package resolve-activity ") => "org.launcher/.Home",
                "df -k /data" if self.disabled => "data 100 9 91 9% /data",
                "df -k /data" => "data 100 10 90 10% /data",
                "dumpsys battery" => "level: 55",
                "dumpsys package packages" => {
                    "  Package [org.test.app] (1):\n    queriesPackages=[org.test.other]\n  Package [org.test.other] (2):"
                }
                "dumpsys package libraries" => "",
                "dumpsys package providers" | "pm path --user 10 org.test.app" => {
                    return Err("denied".into());
                }
                "dumpsys package org.test.app" => {
                    "Package [org.test.app]\nUser 10: installed=true enabled=0"
                }
                "dumpsys user | grep 'UserInfo.*serialNo='"
                    if self.fault == "reused"
                        || (self.fault == "scan_reuse" && self.identity_reads >= 2)
                        || (self.fault == "backup_reuse" && self.identity_reads >= 3)
                        || (self.fault == "late_reuse" && self.scans >= 2) =>
                {
                    "UserInfo{10:Lab:10} serialNo=13"
                }
                "dumpsys user | grep 'UserInfo.*serialNo='" => {
                    "UserInfo{0:Owner:13} serialNo=0\nUserInfo{10:Lab:10} serialNo=12"
                }
                "pm disable-user --user 10 org.test.app" | "pm enable --user 10 org.test.app" => {
                    self.disabled = cmd.contains("disable-user");
                    self.writes.push(cmd);
                    "Success"
                }
                "cat /proc/sys/kernel/random/boot_id" => "12345678-1234-1234-1234-123456789abc",
                "getprop ro.boot.slot_suffix" => "_a",
                _ => panic!("Unexpected shell command: {cmd}"),
            };
            Ok(response.into())
        }
    }
    struct NoRollback;
    impl Transport for NoRollback {
        fn run(&mut self, args: &[&str]) -> R<String> {
            panic!("{args:?}")
        }
    }
    fn invoke(dir: &Path, t: &mut Sim, job: Job) -> R<Value> {
        fs::create_dir_all(dir.join("logs")).unwrap();
        let events = RefCell::new(Vec::new());
        let apply = matches!(job, Job::Apply { .. });
        let value = run(
            Context {
                id: 7,
                dir,
                serial: "sim",
                adb_path: "fake",
                event: &|v| events.borrow_mut().push(v),
                confirm: &|_, _, _| panic!(),
            },
            job,
            t,
            &mut NoRollback,
        )?;
        if apply {
            assert_eq!(events.borrow().len(), value.as_array().unwrap().len());
        }
        Ok(value)
    }
    fn goal() -> Goal {
        Goal {
            user: 10,
            package: "org.test.app".into(),
            from: Status::Enabled,
            to: Status::Disabled,
            stop: false,
            clear: false,
        }
    }
    fn context() -> PlanContext {
        PlanContext {
            serial: "sim".into(),
            current: 10,
            sdk: 36,
            fingerprint: "lab".into(),
            generations: [(10, 12)].into(),
        }
    }
    fn apply(goals: Vec<Goal>) -> Job {
        Job::Apply {
            goals,
            context: context(),
            expert: false,
            selection: None,
        }
    }
    #[test]
    #[ignore = "TRIM_APPROVAL_AVD=emulator-5584, isolated Api36 profiles 0 and 10, read only"]
    fn backup_approval_avd() {
        const SERIAL: &str = "emulator-5584";
        const PACKAGE: &str = "com.android.egg";
        assert_eq!(std::env::var("TRIM_APPROVAL_AVD").as_deref(), Ok(SERIAL));
        let mut adb = Adb {
            path: "adb".into(),
            cancelled: || false,
            report: |_: &str, _: u128, _: i32, _: usize, _: &str, _: &str| {},
        };
        assert_eq!(
            devices(&mut adb).unwrap(),
            vec![(SERIAL.into(), "device".into())]
        );
        for (key, value) in [
            ("ro.kernel.qemu", "1"),
            ("ro.boot.qemu.avd_name", "Api36"),
            ("ro.build.version.sdk", "36"),
            ("sys.boot_completed", "1"),
        ] {
            assert_eq!(
                shell(&mut adb, SERIAL, &format!("getprop {key}")).unwrap(),
                value
            );
        }
        let d = scan(&mut adb, SERIAL).unwrap();
        assert_eq!(d.current, Some(0));
        let generations = identity::generations(&mut adb, SERIAL).unwrap();
        let fingerprint = d.props["ro.build.fingerprint"].clone();
        struct Probe<'a, T>(&'a mut T, bool, bool);
        impl<T: Transport> Transport for Probe<'_, T> {
            fn run(&mut self, args: &[&str]) -> R<String> {
                if args.get(2) == Some(&"pull") {
                    self.1 = true;
                }
                if self.1 && self.2 && args.join(" ").contains("dumpsys user") {
                    return Ok("UserInfo{0:Owner:13} serialNo=0".into());
                }
                self.0.run(args)
            }
        }
        for interrupted in [true, false] {
            let tmp = tempfile::tempdir().unwrap();
            let dir = tmp.path();
            let mut probe = Probe(&mut adb, false, interrupted);
            let result = run(
                Context {
                    id: 7,
                    dir,
                    serial: SERIAL,
                    adb_path: "adb",
                    event: &|_| {},
                    confirm: &|_, _, _| panic!(),
                },
                Job::Probe {
                    user: 10,
                    package: PACKAGE.into(),
                    op: "backup_apk".into(),
                    archive: None,
                    approved: None,
                    context: Some(PlanContext {
                        serial: SERIAL.into(),
                        current: 0,
                        sdk: 36,
                        fingerprint: fingerprint.clone(),
                        generations: generations.clone(),
                    }),
                },
                &mut probe,
                &mut NoRollback,
            );
            assert!(probe.1, "APK not pulled: {result:?}");
            let root = vault::root(dir, SERIAL, 10, PACKAGE);
            if interrupted {
                assert!(result.unwrap_err().contains("Android profile was replaced"));
                assert_eq!(fs::read_dir(root).unwrap().count(), 0);
            } else {
                let v = result.unwrap();
                assert_eq!(v["profileGeneration"], generations[&10]);
                let manifest: Value = serde_json::from_slice(
                    &fs::read(
                        root.join(v["archiveId"].as_str().unwrap())
                            .join("manifest.json"),
                    )
                    .unwrap(),
                )
                .unwrap();
                assert_eq!(manifest["profileGeneration"], generations[&10]);
                assert_eq!(manifest["fingerprint"], fingerprint);
            }
        }
    }

    #[test]
    fn device_approvals_expire_on_profile_and_build_changes() {
        let tmp = tempfile::tempdir().unwrap();
        let dir = tmp.path();
        guard::change(dir, "sim", "safe").unwrap();
        let archive = |context| Job::Probe {
            user: 10,
            package: goal().package,
            op: "backup_apk".into(),
            approved: None,
            archive: None,
            context,
        };
        let elevate = |context| Job::Policy {
            mode: "expert".into(),
            context,
        };
        for job in [archive(None), elevate(None)] {
            let mut t = Sim::default();
            assert_eq!(
                invoke(dir, &mut t, job).unwrap_err(),
                "Missing approval context"
            );
            assert_eq!(t.scans, 0);
        }
        for (fault, reason) in [
            ("reused", "Android profile was replaced"),
            ("scan_reuse", "Android profile was replaced"),
            ("ota", "Firmware changed"),
            ("user", "Active user changed or unavailable"),
        ] {
            for job in [
                Job::Reboot { context: context() },
                elevate(Some(context())),
                archive(Some(context())),
            ] {
                let mut t = Sim {
                    fault,
                    scans: 1,
                    ..Default::default()
                };
                assert_eq!(invoke(dir, &mut t, job).unwrap_err(), reason);
                assert_eq!(guard::mode(dir, "sim"), "safe");
                assert!(t.writes.is_empty());
            }
        }
    }

    #[test]
    fn confirmation_does_not_follow_recycled_ids_or_new_builds() {
        let tmp = tempfile::tempdir().unwrap();
        let dir = tmp.path();
        guard::change(dir, "sim", "safe").unwrap();
        let mut t = Sim::default();
        let preview = invoke(
            dir,
            &mut t,
            Job::Preview {
                goals: vec![goal()],
                context: context(),
            },
        )
        .unwrap();
        assert!(preview[0]["Ok"].is_array());
        t.fault = "reused";
        let archive = Job::Probe {
            user: 10,
            package: goal().package,
            op: "backup_apk".into(),
            approved: None,
            archive: None,
            context: Some(context()),
        };
        assert_eq!(
            invoke(dir, &mut t, archive).unwrap_err(),
            "Android profile was replaced"
        );
        let guarded = Job::Guarded {
            request: safe::Request {
                once: false,
                user: 10,
                packages: vec![goal().package],
                to: Status::Disabled,
                snapshot: None,
            },
            context: context(),
        };
        assert_eq!(
            invoke(dir, &mut t, guarded).unwrap_err(),
            "Android profile was replaced"
        );
        assert_eq!(
            invoke(dir, &mut t, apply(vec![goal()])).unwrap_err(),
            "Android profile was replaced"
        );
        for fault in ["scan_reuse", "backup_reuse"] {
            let mut probe = Sim {
                fault,
                ..Default::default()
            };
            assert_eq!(
                invoke(dir, &mut probe, apply(vec![goal()])).unwrap_err(),
                "Android profile was replaced"
            );
            assert!(probe.writes.is_empty());
        }
        t.fault = "";
        for (field, reason) in [
            ("serial", "Device mismatch"),
            ("foreground", "Active user changed or unavailable"),
            ("build", "Firmware changed"),
            ("sdk", "Firmware changed"),
            ("profile", "Missing profile identity"),
        ] {
            let mut job = apply(vec![goal()]);
            let Job::Apply { context, .. } = &mut job else {
                unreachable!()
            };
            match field {
                "serial" => context.serial = "other".into(),
                "foreground" => {
                    context.current = 0;
                    context.generations.insert(0, 0);
                }
                "build" => context.fingerprint = "old".into(),
                "sdk" => context.sdk = 35,
                _ => context.generations.clear(),
            }
            assert_eq!(invoke(dir, &mut t, job).unwrap_err(), reason);
        }
        assert!(t.writes.is_empty());
        assert!(snapshots(dir, "sim").unwrap().is_empty());
    }

    #[test]
    fn drift_aborts_batch_before_writing() {
        for (fault, reason) in [
            ("ota", "Firmware changed"),
            ("late_reuse", "Android profile was replaced"),
            ("user", "Active user changed or unavailable"),
            ("state", "Target changed or unavailable"),
            ("keyboard", "Critical system role"),
            ("missing", "Role check incomplete"),
        ] {
            let tmp = tempfile::tempdir().unwrap();
            let dir = tmp.path();
            guard::change(dir, "sim", "safe").unwrap();
            let mut t = Sim {
                fault,
                ..Default::default()
            };
            let rows = invoke(
                dir,
                &mut t,
                apply(vec![
                    goal(),
                    Goal {
                        package: "org.test.other".into(),
                        ..goal()
                    },
                ]),
            )
            .unwrap();
            assert_eq!(rows[0]["result"]["Err"], reason);
            assert_eq!(rows.as_array().unwrap().len(), 1);
            assert!(t.writes.is_empty());
        }
    }
    #[test]
    fn second_command_rechecks_intermediate_state() {
        let tmp = tempfile::tempdir().unwrap();
        guard::change(tmp.path(), "sim", "advanced").unwrap();
        let mut t = Sim {
            fault: "late",
            ..Default::default()
        };
        let rows = invoke(
            tmp.path(),
            &mut t,
            apply(vec![Goal {
                clear: true,
                ..goal()
            }]),
        )
        .unwrap();
        assert_eq!(
            rows[0]["result"]["Err"],
            "Active user changed or unavailable"
        );
        assert_eq!(t.writes, ["pm disable-user --user 10 org.test.app"]);
        assert_eq!(snapshots(tmp.path(), "sim").unwrap().len(), 1);
    }
    #[test]
    fn dispatch_and_restore() {
        let tmp = tempfile::tempdir().unwrap();
        let dir = tmp.path();
        let mut t = Sim::default();
        assert_eq!(invoke(dir, &mut t, Job::List).unwrap()["version"], "lab");
        assert_eq!(
            invoke(dir, &mut t, Job::Profile { user: 10 }).unwrap()["id"],
            10
        );
        assert_eq!(invoke(dir, &mut t, Job::Scan).unwrap()["policy"], "read");
        invoke(dir, &mut t, Job::Backup).unwrap();
        invoke(
            dir,
            &mut t,
            Job::Inspect {
                user: 10,
                package: goal().package,
            },
        )
        .unwrap();
        invoke(dir, &mut t, Job::Storage).unwrap();
        assert!(invoke(dir, &mut t, Job::Reboot { context: context() }).is_err());
        assert!(invoke(dir, &mut t, apply(vec![goal()])).is_err());
        invoke(
            dir,
            &mut t,
            Job::Policy {
                mode: "safe".into(),
                context: Some(context()),
            },
        )
        .unwrap();
        for goals in [vec![], vec![goal(), goal()]] {
            assert!(invoke(dir, &mut t, apply(goals)).is_err());
        }
        let preview = invoke(
            dir,
            &mut t,
            Job::Preview {
                goals: vec![goal()],
                context: context(),
            },
        )
        .unwrap();
        assert_eq!(
            preview[0]["Ok"][0],
            "pm disable-user --user 10 org.test.app"
        );
        assert!(t.writes.is_empty());
        let rows = invoke(dir, &mut t, apply(vec![goal()])).unwrap();
        assert_eq!(rows[0]["observedDataFreeDeltaBytes"], 1024);
        let rows = invoke(
            dir,
            &mut t,
            apply(vec![Goal {
                from: Status::Disabled,
                to: Status::Enabled,
                ..goal()
            }]),
        )
        .unwrap();
        assert_eq!(rows[0]["observedDataFreeDeltaBytes"], -1024);
        assert!(!t.disabled);
        assert_eq!(t.writes.len(), 2);
        assert_eq!(snapshots(dir, "sim").unwrap().len(), 3);
        t.fault = "offline";
        invoke(dir, &mut t, Job::SystemHealth { user: 10 }).unwrap();
        invoke(dir, &mut t, Job::OemCatalog { sample: None }).unwrap();
    }

    #[test]
    fn forecast_partial_evidence_and_bad_plans() {
        let tmp = tempfile::tempdir().unwrap();
        let dir = tmp.path();
        let mut t = Sim::default();
        for goals in [
            vec![],
            vec![goal(), goal()],
            vec![Goal { user: 0, ..goal() }],
            vec![Goal {
                clear: true,
                ..goal()
            }],
        ] {
            let error = invoke(dir, &mut t, Job::Forecast { user: 10, goals }).unwrap_err();
            assert!(error.contains("Invalid or stale"));
        }
        let v = invoke(
            dir,
            &mut t,
            Job::Forecast {
                user: 10,
                goals: vec![goal()],
            },
        )
        .unwrap();
        assert_eq!(v["providerIssue"], "denied");
        assert!(v["targets"][0]["issue"].is_string());
        assert_eq!(v["targets"][0]["check"]["Err"], "Read only");
        assert_eq!(v["states"]["org.test.app"], "Enabled");
        assert_eq!(v["profile"], 10);
        assert!(t.writes.is_empty());
    }
    #[test]
    fn offline_revocation_does_not_authorize_an_upgrade() {
        let tmp = tempfile::tempdir().unwrap();
        let dir = tmp.path();
        guard::change(dir, "sim", "advanced").unwrap();
        let mut t = Sim {
            fault: "offline",
            ..Default::default()
        };
        let policy = |mode: &str| Job::Policy {
            mode: mode.into(),
            context: (mode != "read").then(context),
        };
        let lease = acquire_device(dir).unwrap();
        assert!(invoke(dir, &mut t, policy("read")).is_err());
        drop(lease);
        assert_eq!(invoke(dir, &mut t, policy("read")).unwrap(), "read");
        assert_eq!(t.scans, 0);
        assert!(invoke(dir, &mut t, policy("safe")).is_err());
        assert_eq!(guard::mode(dir, "sim"), "read");
        assert!(t.writes.is_empty());
    }

    #[test]
    fn rollback_approval_checks_saved_evidence_before_a_write() {
        let tmp = tempfile::tempdir().unwrap();
        let dir = tmp.path();
        let mut t = Sim::default();
        guard::change(dir, "sim", "safe").unwrap();
        let applied = invoke(dir, &mut t, apply(vec![goal()])).unwrap();
        log(dir, &json!({"serial":"sim","entry":applied[0]})).unwrap();
        let request = selection::Request {
            serial: "sim".into(),
            user: 10,
            packages: vec![goal().package],
            snapshot: None,
            batch: Some(applied[0]["batch"].to_string()),
        };
        let input = json!(request);
        let plan = invoke(dir, &mut t, Job::RestorePlan { request }).unwrap();
        let approval = json!({"request":input,"digest":plan["digest"]});
        let job = |profiles: Value| {
            serde_json::from_value::<Job>(json!({
                "kind":"Apply", "expert":false, "goals":plan["goals"],
                "context":{"serial":"sim","current":10,"sdk":36,"fingerprint":"lab","generations":{"10":12}},
                "selection":{"profiles":profiles}
            }))
            .unwrap()
        };
        let mut invalid = approval.clone();
        invalid["digest"] = json!("changed");
        for bad in [json!([]), json!([invalid]), json!([approval, approval])] {
            assert!(invoke(dir, &mut t, job(bad)).is_err());
            assert_eq!(t.writes.len(), 1);
            assert_eq!(snapshots(dir, "sim").unwrap().len(), 1);
        }
        let verified = invoke(dir, &mut t, job(json!([approval]))).unwrap();
        assert_eq!(verified[0]["result"]["Ok"], "Enabled");
        assert_eq!(t.writes.len(), 2);
        assert!(!t.disabled);
    }

    #[test]
    fn full_snapshot_rechecks_identity_and_source_before_backup() {
        let tmp = tempfile::tempdir().unwrap();
        let dir = tmp.path();
        let mut t = Sim::default();
        guard::change(dir, "sim", "safe").unwrap();
        invoke(dir, &mut t, apply(vec![goal()])).unwrap();
        let id = snapshots(dir, "sim").unwrap().remove(0);
        let saved = load_snapshot(dir, "sim", &id).unwrap();
        let source = selection::snapshot_source(&saved).unwrap();
        let restore = |full: Value| Job::Apply {
            context: context(),
            goals: vec![Goal {
                from: Status::Disabled,
                to: Status::Enabled,
                ..goal()
            }],
            selection: Some(serde_json::from_value(json!({"full":full})).unwrap()),
            expert: false,
        };
        let mut altered = saved.clone();
        for generation in [json!(13), Value::Null] {
            altered["meta"]["profileGenerations"]["10"] = generation;
            let external = selection::snapshot_source(&altered).unwrap();
            let bad = json!({"external":external["raw"],"digest":external["digest"]});
            assert!(invoke(dir, &mut t, restore(bad)).is_err());
        }
        let stored = json!({"id":id,"digest":source["digest"]});
        let path = dir.join("backups").join(hash(b"sim")).join(&id);
        fs::write(&path, altered.to_string()).unwrap();
        assert_eq!(
            invoke(dir, &mut t, restore(stored.clone())).unwrap_err(),
            "Snapshot changed since confirmation"
        );
        fs::write(path, saved.to_string()).unwrap();
        t.fault = "reused";
        assert!(invoke(dir, &mut t, restore(stored.clone())).is_err());
        t.fault = "";
        assert_eq!(t.writes.len(), 1);
        assert_eq!(snapshots(dir, "sim").unwrap().len(), 1);
        let verified = invoke(dir, &mut t, restore(stored)).unwrap();
        assert_eq!(verified[0]["result"]["Ok"], "Enabled");
        assert_eq!(t.writes.len(), 2);
    }

    #[test]
    fn selected_restore_requires_matching_preview() {
        let tmp = tempfile::tempdir().unwrap();
        let dir = tmp.path();
        let mut t = Sim::default();
        guard::change(dir, "sim", "safe").unwrap();
        invoke(dir, &mut t, apply(vec![goal()])).unwrap();
        let id = snapshots(dir, "sim").unwrap().remove(0);
        let request = || selection::Request {
            serial: "sim".into(),
            user: 10,
            packages: vec![goal().package],
            snapshot: Some(id.clone()),
            batch: None,
        };
        let preview = invoke(dir, &mut t, Job::RestorePlan { request: request() }).unwrap();
        assert_eq!(preview["profileIdentity"], "matched");
        let restore = |digest: String| Job::Apply {
            context: context(),
            goals: serde_json::from_value(preview["goals"].clone()).unwrap(),
            selection: Some(selection::Approval::Single(selection::Confirmation {
                request: request(),
                digest,
            })),
            expert: false,
        };
        assert!(invoke(dir, &mut t, restore("invalid".into())).is_err());
        t.fault = "reused";
        assert_eq!(
            invoke(dir, &mut t, Job::RestorePlan { request: request() }).unwrap()["profileIdentity"],
            "replaced"
        );
        assert_eq!(
            invoke(
                dir,
                &mut t,
                restore(preview["digest"].as_str().unwrap().into())
            )
            .unwrap_err(),
            "Android profile was replaced"
        );
        t.fault = "";
        assert_eq!(t.writes.len(), 1);
        let verified = invoke(
            dir,
            &mut t,
            restore(preview["digest"].as_str().unwrap().into()),
        )
        .unwrap();
        assert_eq!(verified[0]["result"]["Ok"], "Enabled");
        assert_eq!(t.writes.len(), 2);
        assert!(!t.disabled);
    }
}

// Separate, transient inventory. Do not mix third-party applications into
// removal candidates, automatic snapshots or the reactivation history.
fn registry_inventory(
    t: &mut impl Transport,
    serial: &str,
    user: u32,
    generation: u32,
    versions: bool,
) -> R<Value> {
    let check = |t: &mut _| -> R<()> {
        if identity::generations(t, serial)?.get(&user) != Some(&generation) {
            return Err("Android profile was replaced".into());
        }
        Ok(())
    };
    check(t)?;
    let mut rows = json!({});
    let mut codes = json!({});
    let option = if versions { " --show-versioncode" } else { "" };
    for (flag, state) in [("-e", "Enabled"), ("-d", "Disabled")] {
        let cmd = format!("pm list packages {flag}{option} --user {user}");
        let output = shell(t, serial, &cmd)?;
        for line in output.lines().map(str::trim).filter(|s| !s.is_empty()) {
            if line.starts_with("Warning:") {
                continue;
            }
            let raw = line.strip_prefix("package:").ok_or("Malformed inventory")?;
            let package = if let Some((id, code)) = raw.split_once(" versionCode:") {
                code.parse::<u64>().map_err(err)?;
                codes[id] = json!(code);
                id
            } else {
                raw
            };
            if !valid(package) || rows.get(package).is_some() {
                return Err("Invalid or changing package inventory".into());
            }
            rows[package] = json!(state);
        }
    }
    check(t)?;
    if rows == json!({}) {
        return Err("Empty inventory".into());
    }
    Ok(json!({"rows":rows,"versions":codes}))
}
