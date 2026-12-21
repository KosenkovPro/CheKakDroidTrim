//! System and optional package measurements. Counter deltas never span boots or interface resets.
use super::*;
use std::collections::BTreeMap;
use std::time::{Duration, Instant};

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Request {
    action: String,
    package: Option<String>,
    user: Option<u32>,
    samples: Option<u32>,
    interval_ms: Option<u32>,
    id: Option<String>,
    before: Option<String>,
}
#[derive(serde::Serialize, PartialEq, Debug)]
struct Target {
    package: String,
    user: u32,
    generation: u32,
    uid: u32,
}
fn target(t: &mut impl Transport, s: &str, r: &Request) -> R<Option<Target>> {
    match (&r.package, r.user) {
        (None, None) => Ok(None),
        (Some(p), Some(user)) if valid(p) => {
            let uid = privacy_profile::uid(
                &shell(t, s, &format!("pm list packages -U --user {user}"))?,
                p,
            )?;
            if uid / 100000 != user {
                return Err("Package UID profile mismatch".into());
            }
            let ids = reactivation::generations(&shell(
                t,
                s,
                "dumpsys user | grep 'UserInfo.*serialNo='",
            )?)?;
            let generation = *ids.get(&user).ok_or("Unknown profile identity")?;
            Ok(Some(Target {
                package: p.clone(),
                user,
                generation,
                uid,
            }))
        }
        _ => Err("Choose a package and profile together".into()),
    }
}
fn app_processes(text: &str, target: &Target) -> Option<(usize, u64, Vec<Value>)> {
    let mut lines = text.lines();
    if !lines
        .next()?
        .split_whitespace()
        .eq(["UID", "PID", "RSS", "NAME"])
    {
        return None;
    }
    let mut total = 0u64;
    let mut processes = vec![];
    let mut count = 0;
    for line in lines {
        let mut f = line.split_whitespace();
        let uid = f.next()?.parse::<u32>().ok()?;
        let pid = f.next()?.parse::<u32>().ok()?;
        let rss = f.next()?.parse::<u64>().ok()?;
        let name = f.next()?;
        count += 1;
        if uid != target.uid {
            continue;
        }
        total = total.checked_add(rss)?;
        processes.push((rss, pid, name));
    }
    if count == 0 {
        return None;
    }
    processes.sort_unstable_by_key(|r| std::cmp::Reverse(r.0));
    Some((processes.len(),total,processes.into_iter().take(32).map(|(rss,pid,name)|json!({"rssKiB":rss,"pid":pid,"name":name.chars().take(160).collect::<String>()})).collect()))
}
fn app_services(text: &str, target: &Target) -> Option<Vec<String>> {
    let mut profile = None;
    let mut found = false;
    let mut names = vec![];
    for line in text.lines().map(str::trim) {
        if line.ends_with(':') {
            profile = line
                .strip_prefix("User ")
                .and_then(|v| v.strip_suffix(" active services:"))
                .and_then(|id| id.parse::<u32>().ok());
            found |= profile == Some(target.user);
        } else if profile == Some(target.user)
            && let Some(data) = line.strip_prefix("* ServiceRecord{")
        {
            let mut fields = data.split_whitespace();
            fields.next()?;
            if fields.next()?.strip_prefix('u')?.parse::<u32>().ok()? != target.user {
                return None;
            }
            let (package, name) = fields.next()?.trim_end_matches('}').split_once('/')?;
            if package == target.package {
                names.push(name.chars().take(200).collect())
            }
        }
    }
    found.then_some(names)
}
fn app_jobs(text: &str, target: &Target) -> Option<usize> {
    let mut lines = text.lines();
    let expected = lines
        .next()?
        .trim()
        .strip_prefix("Registered ")?
        .strip_suffix(" jobs:")?
        .parse::<usize>()
        .ok()?;
    let mut count = 0;
    let mut matches = 0;
    for line in lines {
        let mut fields = line.trim().strip_prefix("Source: uid=")?.split_whitespace();
        fields.next()?;
        let id = fields.next()?.strip_prefix("user=")?.parse::<u32>().ok()?;
        let p = fields.next()?.strip_prefix("pkg=")?;
        if id == target.user && p == target.package {
            matches += 1
        }
        count += 1;
    }
    (count == expected).then_some(matches)
}
type Network = BTreeMap<String, (u64, u64)>;
fn network(text: &str) -> Option<Network> {
    let mut rows = Network::new();
    for line in text.lines().skip(2) {
        let (name, values) = line.split_once(':')?;
        let name = name.trim();
        if name == "lo" {
            continue;
        }
        let mut fields = values.split_whitespace();
        let rx = fields.next()?.parse().ok()?;
        let tx = fields.nth(7)?.parse().ok()?;
        if name.is_empty() || rows.insert(name.to_owned(), (rx, tx)).is_some() {
            return None;
        }
    }
    (!rows.is_empty()).then_some(rows)
}
fn rate(a: &Network, b: &Network, elapsed: f64) -> Option<(f64, f64)> {
    if a.len() != b.len() || elapsed <= 0.0 {
        return None;
    }
    let mut rx = 0u64;
    let mut tx = 0u64;
    for (name, (r, t)) in a {
        let (r2, t2) = b.get(name)?;
        rx = rx.checked_add(r2.checked_sub(*r)?)?;
        tx = tx.checked_add(t2.checked_sub(*t)?)?;
    }
    Some((rx as f64 / elapsed / 1024., tx as f64 / elapsed / 1024.))
}
fn cpu(text: &str) -> Option<(u64, u64)> {
    let mut fields = text.split_whitespace();
    if fields.next()? != "cpu" {
        return None;
    }
    let mut idle = 0u64;
    let mut busy = 0u64;
    for i in 0..8 {
        let n = fields.next()?.parse::<u64>().ok()?;
        if matches!(i, 3 | 4) {
            idle = idle.checked_add(n)?
        } else {
            busy = busy.checked_add(n)?
        }
    }
    Some((busy, idle))
}
fn utilization(a: (u64, u64), b: (u64, u64)) -> Option<f64> {
    let busy = b.0.checked_sub(a.0)?;
    let total = busy.checked_add(b.1.checked_sub(a.1)?)?;
    (total > 0).then(|| 100. * busy as f64 / total as f64)
}
fn field(text: &str, key: &str) -> Option<f64> {
    text.lines()
        .find_map(|line| line.trim().strip_prefix(key))?
        .split_whitespace()
        .next()?
        .parse::<i64>()
        .ok()
        .map(|n| n as f64)
}
fn services(text: &str) -> Option<usize> {
    let mut active = false;
    let mut found = false;
    let mut count = 0;
    for line in text.lines().map(str::trim) {
        if line.ends_with("services:") {
            active = line.starts_with("User ") && line.ends_with("active services:");
            found |= active;
        } else if active && line.starts_with("* ServiceRecord{") {
            count += 1;
        }
    }
    found.then_some(count)
}
fn processes(text: &str) -> Option<(usize, Vec<Value>)> {
    let mut lines = text.lines();
    if !lines.next()?.split_whitespace().eq(["PID", "RSS", "NAME"]) {
        return None;
    }
    let mut rows = vec![];
    for line in lines {
        let mut fields = line.split_whitespace();
        let pid = fields.next()?.parse::<u32>().ok()?;
        let rss = fields.next()?.parse::<u64>().ok()?;
        let name = fields.next()?;
        rows.push((rss, pid, name));
    }
    if rows.is_empty() {
        return None;
    }
    let count = rows.len();
    rows.sort_unstable_by_key(|r| std::cmp::Reverse(r.0));
    Some((count,rows.into_iter().take(12).map(|(rss,pid,name)|json!({"rssKiB":rss,"pid":pid,"name":name.chars().take(160).collect::<String>()})).collect()))
}
struct Counters {
    cpu: Option<(u64, u64)>,
    net: Option<Network>,
    at: Instant,
}
fn counters(t: &mut impl Transport, s: &str) -> Counters {
    let cpu = shell(t, s, "head -1 /proc/stat").ok().and_then(|v| cpu(&v));
    let net = shell(t, s, "cat /proc/net/dev")
        .ok()
        .and_then(|v| network(&v));
    Counters {
        cpu,
        net,
        at: Instant::now(),
    }
}
fn boot(t: &mut impl Transport, s: &str) -> R<String> {
    let id = shell(t, s, "cat /proc/sys/kernel/random/boot_id")?;
    if id.len() != 36 || !id.bytes().all(|b| b.is_ascii_hexdigit() || b == b'-') {
        return Err("Unknown boot identity".into());
    }
    Ok(hash(id.as_bytes()))
}
fn sample(
    t: &mut impl Transport,
    s: &str,
    old: &Counters,
    interval: u32,
    scope: Option<&Target>,
) -> R<(Value, Counters)> {
    let mut values = BTreeMap::new();
    let mut missing = vec![];
    let mut add = |name: &str, value: Option<f64>| {
        if let Some(n) = value.filter(|n| n.is_finite()) {
            values.insert(name.to_string(), n);
        } else {
            missing.push(name.to_string());
        }
    };
    let mem = shell(t, s, "head -4 /proc/meminfo").unwrap_or_default();
    add(
        "availableMiB",
        field(&mem, "MemAvailable:").map(|v| v / 1024.),
    );
    let battery = shell(t, s, "dumpsys battery").unwrap_or_default();
    let percent = field(&battery, "level:")
        .zip(field(&battery, "scale:"))
        .filter(|(l, n)| *n > 0. && *l >= 0. && l <= n)
        .map(|(l, n)| 100. * l / n);
    add("batteryPct", percent);
    add("batteryC", field(&battery, "temperature:").map(|n| n / 10.));
    let charging = field(&battery, "status:").map(|n| n as i64);
    let disk = shell(t, s, "df -k /data").unwrap_or_default();
    add(
        "dataFreeMiB",
        disk.lines()
            .last()
            .filter(|l| {
                l.split_whitespace()
                    .last()
                    .is_some_and(|p| p == "/data" || p.starts_with("/data/"))
            })
            .and_then(|l| l.split_whitespace().nth(3)?.parse::<u64>().ok())
            .map(|n| n as f64 / 1024.),
    );
    let ps = shell(t, s, "ps -A -o PID,RSS,NAME")
        .ok()
        .and_then(|v| processes(&v));
    add("processes", ps.as_ref().map(|p| p.0 as f64));
    let service_dump=shell(t,s,"dumpsys activity services | grep -E '^[[:space:]]{2}(User |\\* ServiceRecord|[A-Za-z].*services:)'").ok();
    add(
        "services",
        service_dump.as_deref().and_then(services).map(|n| n as f64),
    );
    let jobs = shell(
        t,
        s,
        if scope.is_some() {
            "dumpsys jobscheduler | sed -n '/^Registered /,/^[^[:space:]]/p' | grep -E '^Registered |^[[:space:]]{4}Source: uid='"
        } else {
            "dumpsys jobscheduler | grep '^Registered '"
        },
    )
    .ok();
    add(
        "registeredJobs",
        jobs.as_deref()
            .and_then(|v| {
                v.lines()
                    .next()?
                    .strip_prefix("Registered ")?
                    .strip_suffix(" jobs:")?
                    .parse::<u32>()
                    .ok()
            })
            .map(f64::from),
    );
    let mut app = Value::Null;
    if let Some(target) = scope {
        let procs = shell(t, s, "ps -A -o UID,PID,RSS,NAME")
            .ok()
            .and_then(|text| app_processes(&text, target));
        add("appProcesses", procs.as_ref().map(|p| p.0 as f64));
        add("appRssMiB", procs.as_ref().map(|p| p.1 as f64 / 1024.));
        let running = service_dump
            .as_deref()
            .and_then(|text| app_services(text, target));
        add("appServices", running.as_ref().map(|v| v.len() as f64));
        add(
            "appJobs",
            jobs.as_deref()
                .and_then(|text| app_jobs(text, target))
                .map(|n| n as f64),
        );
        app = json!({"processes":procs.map(|p|p.2),"services":running.map(|v|v.into_iter().take(64).collect::<Vec<_>>())});
    }
    let min = Duration::from_millis(interval.into());
    while old.at.elapsed() < min {
        if stopped() {
            return Err("cancelled".into());
        }
        std::thread::sleep(
            min.saturating_sub(old.at.elapsed())
                .min(Duration::from_millis(100)),
        );
    }
    let current = counters(t, s);
    let elapsed = current.at.duration_since(old.at).as_secs_f64();
    add(
        "cpuPct",
        old.cpu
            .zip(current.cpu)
            .and_then(|(a, b)| utilization(a, b)),
    );
    let rates = old
        .net
        .as_ref()
        .zip(current.net.as_ref())
        .and_then(|(a, b)| rate(a, b, elapsed));
    add("rxKiBs", rates.map(|v| v.0));
    add("txKiBs", rates.map(|v| v.1));
    if stopped() {
        return Err("cancelled".into());
    }
    if values.is_empty() {
        return Err("No performance readings".into());
    }
    Ok((
        json!({"at":now(),"elapsedMs":(elapsed*1000.).round() as u64,"metrics":values,"missing":missing,"batteryStatus":charging,"app":app,"topRss":ps.map(|p|p.1)}),
        current,
    ))
}
fn summary(samples: &[Value]) -> Value {
    let mut series = BTreeMap::<String, Vec<f64>>::new();
    for sample in samples {
        if let Some(metrics) = sample["metrics"].as_object() {
            for (key, n) in metrics {
                if let Some(v) = n.as_f64() {
                    series.entry(key.clone()).or_default().push(v)
                }
            }
        }
    }
    let mut stats = json!({});
    for (key, mut values) in series {
        values.sort_by(f64::total_cmp);
        let n = values.len();
        let median = (values[(n - 1) / 2] + values[n / 2]) / 2.;
        stats[key] = json!({"min":values[0],"median":median,"max":values[n-1],"count":n});
    }
    stats
}
fn read(root: &Path, s: &str, id: &str) -> R<Value> {
    if id.len() != 32 || !id.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Err("Invalid series ID".into());
    }
    let file = root.join(format!("{id}.json"));
    let meta = fs::symlink_metadata(&file).map_err(err)?;
    if !meta.is_file() || meta.len() > 4 * 1024 * 1024 {
        return Err("Invalid series file".into());
    }
    let mut v: Value = serde_json::from_slice(&fs::read(file).map_err(err)?).map_err(err)?;
    if v["id"] != id
        || v["serial"] != s
        || v["mode"] != "performance_series"
        || !v["build"].is_string()
    {
        return Err("Series mismatch".into());
    }
    let rows = v["samples"]
        .as_array()
        .filter(|a| (2..=30).contains(&a.len()))
        .ok_or("Invalid sample count")?;
    if v["count"] != rows.len()
        || !v["intervalMs"]
            .as_u64()
            .is_some_and(|n| (1000..=30000).contains(&n))
        || !v["startedAt"].is_u64()
        || !v["endedAt"].is_u64()
        || v["startedAt"].as_u64() > v["endedAt"].as_u64()
        || !v["boot"].is_string()
        || rows.iter().any(|row| {
            !row["at"].is_u64()
                || !row["elapsedMs"].is_u64()
                || !row["metrics"].is_object()
                || !(row["topRss"].is_array() || row["topRss"].is_null())
        })
    {
        return Err("Invalid series metadata".into());
    }
    v["summary"] = summary(rows);
    Ok(v)
}
fn compare(a: &Value, b: &Value) -> R<Value> {
    if a["id"] == b["id"]
        || a["serial"] != b["serial"]
        || a["target"] != b["target"]
        || a["build"] != b["build"]
        || a["intervalMs"] != b["intervalMs"]
        || a["count"] != b["count"]
        || a["endedAt"].as_u64() > b["startedAt"].as_u64()
    {
        return Err("Choose chronological non-overlapping series with the same device, target, build, size and interval".into());
    }
    let mut delta = json!({});
    for (key, row) in a["summary"].as_object().ok_or("Missing summary")? {
        if let Some((x, y)) = row["median"]
            .as_f64()
            .zip(b["summary"][key]["median"].as_f64())
        {
            delta[key] = json!({"before":x,"after":y,"change":y-x,"beforeCount":row["count"],"afterCount":b["summary"][key]["count"]});
        }
    }
    if delta.as_object().unwrap().is_empty() {
        return Err("No common measurements".into());
    }
    Ok(
        json!({"mode":"performance_comparison","target":a["target"],"before":a["id"],"id":b["id"],"sameBoot":a["boot"]==b["boot"],"delta":delta,"count":a["count"],"intervalMs":a["intervalMs"]}),
    )
}

pub fn run(
    t: &mut impl Transport,
    dir: &Path,
    s: &str,
    r: Request,
    progress: impl Fn(u32, u32),
) -> R<Value> {
    if s.is_empty() {
        return Err("Choose a device".into());
    }
    let root = dir.join("performance").join(hash(s.as_bytes()));
    let id = r.id.as_deref().unwrap_or_default();
    match r.action.as_str() {
        "history" => {
            let mut rows = vec![];
            let mut unreadable = 0;
            if root.try_exists().map_err(err)? {
                for entry in fs::read_dir(&root).map_err(err)? {
                    let path = entry.map_err(err)?.path();
                    if path.extension().and_then(|e| e.to_str()) != Some("json") {
                        continue;
                    }
                    let key = path
                        .file_stem()
                        .and_then(|x| x.to_str())
                        .ok_or("Invalid series name")?;
                    if stopped() {
                        return Err("cancelled".into());
                    }
                    let Ok(v) = read(&root, s, key) else {
                        unreadable += 1;
                        continue;
                    };
                    rows.push(json!({"id":key,"target":v["target"],"startedAt":v["startedAt"],"build":v["build"],"count":v["count"],"intervalMs":v["intervalMs"]}));
                }
            }
            rows.sort_by_key(|v| std::cmp::Reverse(v["startedAt"].as_u64()));
            Ok(json!({"mode":"performance_history","series":rows,"unreadable":unreadable}))
        }
        "show" => read(&root, s, id),
        "compare" => compare(
            &read(&root, s, r.before.as_deref().ok_or("Baseline required")?)?,
            &read(&root, s, id)?,
        ),
        "record" => {
            let count = r.samples.unwrap_or(5);
            let interval = r.interval_ms.unwrap_or(2000);
            if !(2..=30).contains(&count) || !(1000..=30000).contains(&interval) {
                return Err("Expected 2–30 samples and 1000–30000 ms".into());
            }
            let _lease = acquire_device(dir)?;
            let build = shell(t, s, "getprop ro.build.fingerprint")?;
            if matches!(build.as_str(), "" | "?" | "unknown") {
                return Err("Unknown Android build".into());
            }
            let boot_id = boot(t, s)?;
            let scope = target(t, s, &r)?;
            let start = now();
            let mut previous = counters(t, s);
            let mut samples = vec![];
            for i in 1..=count {
                progress(i, count);
                let (row, next) = sample(t, s, &previous, interval, scope.as_ref())?;
                if boot(t, s)? != boot_id {
                    return Err("Android restarted during sampling".into());
                }
                samples.push(row);
                previous = next;
            }
            if target(t, s, &r)? != scope {
                return Err("Package or profile identity changed".into());
            }
            if shell(t, s, "getprop ro.build.fingerprint")? != build || stopped() {
                return Err("Build changed or cancelled".into());
            }
            let id =
                hash(json!([s, start, boot_id, samples]).to_string().as_bytes())[..32].to_owned();
            let v = json!({"mode":"performance_series","target":scope,"serial":s,"id":id,"startedAt":start,"endedAt":now(),"intervalMs":interval,"count":count,"build":build,"boot":boot_id,"summary":summary(&samples),"samples":samples});
            fs::create_dir_all(&root).map_err(err)?;
            save(&root.join(format!("{id}.json")), v.to_string().as_bytes())?;
            Ok(v)
        }
        _ => Err("Unknown performance action".into()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn package_metrics_require_complete_sources_and_exact_ownership() {
        let t = Target {
            package: "org.app".into(),
            user: 0,
            generation: 0,
            uid: 10123,
        };
        let ps =
            "UID PID RSS NAME\n10123 2 44 other\n1010123 3 55 org.app\n10123 4 100 org.app:service";
        let (n, rss, rows) = app_processes(ps, &t).unwrap();
        assert_eq!((n, rss), (2, 144));
        assert_eq!(rows[0]["pid"], 4);
        for bad in [
            "UID PID RSS NAME",
            "PID RSS NAME\n1 2 app",
            "UID PID RSS NAME\n10123 2 ? app",
        ] {
            assert!(app_processes(bad, &t).is_none());
        }
        let services = "User 0 active services:\n* ServiceRecord{12 u0 org.other/.Service c:org.app}\n* ServiceRecord{13 u0 org.app/.Owned}\nDestroying services:\n* ServiceRecord{14 u0 org.app/.Old}\nUser 10 active services:\n* ServiceRecord{15 u10 org.app/.Different}";
        assert_eq!(app_services(services, &t).unwrap(), [".Owned"]);
        assert!(app_services("User 10 active services:", &t).is_none());
        assert!(
            app_services(
                "User 0 active services:\n* ServiceRecord{12 u10 org.app/.Bad}",
                &t
            )
            .is_none()
        );
        let jobs = "Registered 3 jobs:\n    Source: uid=u0a123 user=0 pkg=org.app\n    Source: uid=u10a123 user=10 pkg=org.app\n    Source: uid=u0a124 user=0 pkg=org.app.other";
        assert_eq!(app_jobs(jobs, &t), Some(1));
        assert_eq!(app_jobs(&jobs.replace("3 jobs", "4 jobs"), &t), None);
    }
    #[test]
    fn rejects_counter_resets_and_excludes_loopback() {
        let a = cpu("cpu  10 5 5 60 10 5 5 0 7 0").unwrap();
        let b = cpu("cpu  20 5 15 90 10 5 5 0 9 0").unwrap();
        assert_eq!(utilization(a, b), Some(40.0));
        assert_eq!(utilization(b, a), None);
        assert_eq!(utilization(a, a), None);
        assert!(cpu("cpu 1 2 3").is_none());
        let data = "header\ncolumns\n lo: 30 0 0 0 0 0 0 0 20\n eth0: 1024 0 0 0 0 0 0 0 2048";
        let base = network(data).unwrap();
        let next = network(&data.replace("1024", "3072").replace("2048", "6144")).unwrap();
        assert_eq!(base.len(), 1);
        assert_eq!(rate(&base, &next, 2.), Some((1., 2.)));
        assert!(rate(&next, &base, 2.).is_none());
        assert!(rate(&base, &network(&data.replace("eth0", "wlan0")).unwrap(), 2.).is_none());
    }
    #[test]
    fn service_scope_rss_and_battery() {
        assert_eq!(
            services(
                "User 0 active services:\n  * ServiceRecord{1}\n  Destroying services:\n  * ServiceRecord{2}\n  User 10 active services:\n  * ServiceRecord{3}"
            ),
            Some(2)
        );
        assert!(services("permission denied").is_none());
        assert_eq!(
            processes(" PID RSS NAME\n1 32 small\n2 987 large")
                .unwrap()
                .1[0]["name"],
            "large"
        );
        assert!(processes("PID RSS NAME\n bad").is_none());
        assert_eq!(field("  temperature: -20", "temperature:"), Some(-20.));
    }
    #[test]
    fn compare_excludes_missing_points_and_mismatches() {
        let stats = summary(&[
            json!({"metrics":{"cpuPct":30}}),
            json!({"metrics":{}}),
            json!({"metrics":{"cpuPct":10}}),
        ]);
        assert_eq!(stats["cpuPct"]["median"], 20.);
        assert_eq!(stats["cpuPct"]["count"], 2);
        let a = json!({"id":"a","serial":"test","build":"rom","count":3,"intervalMs":1000,"startedAt":1,"endedAt":5,"summary":stats,"boot":"old"});
        let mut b = a.clone();
        b["id"] = json!("b");
        b["startedAt"] = json!(6);
        b["endedAt"] = json!(10);
        b["boot"] = json!("new");
        b["summary"]["cpuPct"]["median"] = json!(15.);
        let result = compare(&a, &b).unwrap();
        assert_eq!(result["sameBoot"], false);
        assert_eq!(result["delta"]["cpuPct"]["change"], -5.);
        assert!(compare(&b, &a).is_err());
        let mut scoped = a.clone();
        scoped["target"] = json!({"user":0,"uid":10123,"generation":0,"package":"org.app"});
        assert!(compare(&scoped, &b).is_err());
        let mut later = b.clone();
        later["target"] = scoped["target"].clone();
        assert!(compare(&scoped, &later).is_ok());
        for key in ["user", "uid", "generation", "package"] {
            let mut wrong = later.clone();
            wrong["target"][key] = if key == "package" {
                json!("org.other")
            } else {
                json!(10)
            };
            assert!(compare(&scoped, &wrong).is_err());
        }
        for key in ["serial", "build", "count", "intervalMs"] {
            let mut wrong = b.clone();
            wrong[key] = json!("changed");
            assert!(compare(&a, &wrong).is_err());
        }
    }
    #[test]
    fn history_is_device_scoped_and_skips_corrupt_files() {
        struct NoAdb;
        impl Transport for NoAdb {
            fn run(&mut self, _: &[&str]) -> R<String> {
                panic!("history must not call ADB")
            }
        }
        let tmp = tempfile::tempdir().unwrap();
        let dir = tmp.path();
        let root = dir.join("performance").join(hash(b"lab"));
        fs::create_dir_all(&root).unwrap();
        let id = "f".repeat(32);
        fs::write(root.join(format!("{id}.json")), b"broken").unwrap();
        let list = |serial| {
            run(
                &mut NoAdb,
                dir,
                serial,
                serde_json::from_value(json!({"action":"history"})).unwrap(),
                |_, _| {},
            )
            .unwrap()
        };
        assert_eq!(list("lab")["unreadable"], 1);
        assert_eq!(list("other")["unreadable"], 0);
        assert!(read(&root, "lab", "../other").is_err());
    }
}
