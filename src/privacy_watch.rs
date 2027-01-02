//! Read-only observation. Report Android's accounting, never packet contents.
use super::*;
use std::collections::{BTreeMap, BTreeSet};
use std::time::{Duration, Instant};

fn age_ms(text: &str) -> Option<u64> {
    let mut s = text
        .strip_suffix(" ago (running)")
        .or_else(|| text.strip_suffix(" ago"))?;
    if s == "0" {
        return Some(0);
    }
    s = s.strip_prefix('+')?;
    let mut total = 0u64;
    let mut previous = u64::MAX;
    while !s.is_empty() {
        let n = s.find(|c: char| !c.is_ascii_digit())?;
        let amount = s[..n].parse::<u64>().ok()?;
        s = &s[n..];
        let (unit, factor) = [
            ("ms", 1u64),
            ("s", 1000),
            ("m", 60000),
            ("h", 3600000),
            ("d", 86400000),
        ]
        .into_iter()
        .find(|(unit, _)| s.starts_with(unit))?;
        if factor >= previous {
            return None;
        }
        previous = factor;
        total = total.checked_add(amount.checked_mul(factor)?)?;
        s = &s[unit.len()..];
    }
    (previous != u64::MAX).then_some(total)
}

type Traffic = [u64; 2];
fn counters(raw: &str, uid: u32) -> Option<Traffic> {
    let mut lines = raw.lines().map(str::trim);
    lines.find(|l| *l == "mAppUidStatsMap:")?;
    if lines.next()? != "uid rxBytes rxPackets txBytes txPackets" {
        return None;
    }
    let mut result = None;
    for line in lines {
        if line.starts_with('m') && line.ends_with(':') {
            return Some(result.unwrap_or([0, 0]));
        }
        if line.is_empty() {
            continue;
        }
        let mut fields = line.split_whitespace();
        let id = fields.next()?.parse::<u32>().ok()?;
        let mut counts = [0u64; 4];
        for v in &mut counts {
            *v = fields.next()?.parse().ok()?;
        }
        if fields.next().is_some() {
            return None;
        }
        if id == uid && result.replace([counts[0], counts[2]]).is_some() {
            return None;
        }
    }
    None // Truncated or unsupported format.
}
fn delta(before: Option<Traffic>, after: Option<Traffic>) -> Option<Traffic> {
    let [a, b] = before?;
    let [x, y] = after?;
    Some([x.checked_sub(a)?, y.checked_sub(b)?])
}

#[derive(Default)]
struct Log {
    seen: BTreeSet<(String, String)>,
    events: Vec<Value>,
    skipped: u64,
    available: u32,
}
impl Log {
    fn sample(&mut self, data: &Value, since: Option<u64>) {
        self.available += 1;
        self.skipped += data["unparsed"].as_u64().unwrap_or_default();
        for row in data["events"].as_array().into_iter().flatten() {
            let op = row["op"].as_str().unwrap_or_default();
            let kind = row["kind"].as_str().unwrap_or_default();
            let when = row["when"].as_str().unwrap_or_default();
            let running = kind == "running" || when.ends_with(" (running)");
            let mut add = |k: &str| {
                if self.seen.insert((op.into(), k.into())) {
                    self.events
                        .push(json!({"op":op,"kind":k,"sampleMs":since.unwrap_or(0)}));
                }
            };
            if running {
                add("running")
            }
            if kind == "running" {
                continue;
            }
            // Limit the age to the time from the end of baseline to the START
            // of this request. A changing relative age is not a new event.
            match age_ms(when) {
                None => self.skipped += 1,
                Some(age) if since.is_some_and(|elapsed| age < elapsed) => add(kind),
                _ => {}
            }
        }
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct Request {
    package: String,
    user: u32,
    generation: u32,
    seconds: u32,
    #[serde(default)]
    additional_packages: Vec<String>,
    #[serde(default)]
    include_scan: bool,
    #[serde(default)]
    save_session: bool,
    #[serde(default)]
    connections: bool,
    scenario: Option<String>,
    action: Option<String>,
    session: Option<String>,
    other_session: Option<String>,
}

#[derive(Default)]
struct Peers {
    // One entry per remote endpoint. Never retain local addresses or socket IDs.
    entries: BTreeMap<(String, String), (u64, u64, u32)>,
    available: u32,
    truncated: bool,
}
fn endpoint(raw: &str) -> Option<String> {
    use std::net::{IpAddr, Ipv4Addr, Ipv6Addr, SocketAddr};
    let (hex, p) = raw.split_once(':')?;
    if !hex.bytes().all(|c| c.is_ascii_hexdigit()) || p.len() != 4 {
        return None;
    }
    let port = u16::from_str_radix(p, 16).ok()?;
    let word = |i: usize| {
        u32::from_str_radix(hex.get(i..i + 8)?, 16)
            .ok()
            .map(u32::to_le_bytes)
    };
    let ip = match hex.len() {
        8 => IpAddr::V4(Ipv4Addr::from(word(0)?)),
        32 => {
            let mut addr = [0; 16];
            for i in 0..4 {
                addr[i * 4..i * 4 + 4].copy_from_slice(&word(i * 8)?)
            }
            IpAddr::V6(Ipv6Addr::from(addr)).to_canonical()
        }
        _ => return None,
    };
    (port != 0 && !ip.is_unspecified()).then(|| SocketAddr::new(ip, port).to_string())
}
impl Peers {
    fn sample(&mut self, uid: u32, raw: &str, ms: u64) {
        for line in raw.lines() {
            let mut fields = line.split_whitespace();
            let Some(proto @ ("tcp" | "udp" | "tcp6" | "udp6")) = fields.next() else {
                continue;
            };
            match fields.next() {
                Some("ready") => self.available += 1,
                Some("limit") => self.truncated = true,
                Some(id) if id.parse::<u32>() == Ok(uid) => {
                    let Some(addr) = fields.next().and_then(endpoint) else {
                        continue;
                    };
                    let key = (proto.trim_end_matches('6').to_owned(), addr);
                    if let Some(entry) = self.entries.get_mut(&key) {
                        if entry.1 != ms {
                            entry.1 = ms;
                            entry.2 += 1
                        }
                    } else if self.entries.len() < 128 {
                        self.entries.insert(key, (ms, ms, 1));
                    } else {
                        self.truncated = true
                    }
                }
                _ => {}
            }
        }
    }
    fn report(self, n: usize) -> Value {
        let peers=self.entries.into_iter().map(|((protocol,remote),(first,last,count))|json!({
            "protocol":protocol,"remote":remote,"firstSampleMs":first,"lastSampleMs":last,"samples":count
        })).collect::<Vec<_>>();
        json!({"tablesRead":self.available,"tablesExpected":n*4,"truncated":self.truncated,"peers":peers})
    }
}
fn peer_sample(t: &mut impl Transport, s: &str, uids: &[u32]) -> R<String> {
    // Filter on Android before sending anything over ADB. Only the four
    // fixed tables and numeric UIDs obtained from PackageManager are used.
    let filter = uids
        .iter()
        .map(|uid| format!("$8=={uid}"))
        .collect::<Vec<_>>()
        .join(" || ");
    let cmd = format!(
        r#"for kind in tcp tcp6 udp udp6; do awk -v kind="$kind" 'NR==1 {{if ($2=="local_address" && $10=="uid") ok=1; next}} ok && ({filter}) && $4=="01" {{if(++n<=640) print kind,$8,$3; else if(n==641) print kind,"limit"}} END {{if(ok) print kind,"ready"}}' /proc/net/$kind 2>/dev/null; done; true"#
    );
    shell(t, s, &cmd)
}
struct Series {
    peers: Peers,
    log: Log,
    timeline: Vec<Value>,
    previous: Option<Traffic>,
    total: Option<Traffic>,
}
impl Series {
    fn new() -> Self {
        Self {
            peers: Peers::default(),
            log: Log::default(),
            timeline: vec![],
            previous: None,
            total: Some([0, 0]),
        }
    }
    fn sample(&mut self, elapsed: Option<u64>, ops: Option<&Value>, network: Option<Traffic>) {
        if let Some(value) = ops {
            self.log.sample(value, elapsed)
        }
        let change = delta(self.previous, network);
        if elapsed.is_some() {
            self.total = self
                .total
                .zip(change)
                .and_then(|([a, b], [x, y])| Some([a.checked_add(x)?, b.checked_add(y)?]));
        }
        self.timeline.push(json!({"sampleMs":elapsed.unwrap_or(0),"appOpsAvailable":ops.is_some(),"networkAvailable":network.is_some(),
            "traffic":change.map(|[rx,tx]|json!({"rxBytes":rx,"txBytes":tx}))}));
        self.previous = network;
    }
}

fn folder(dir: &Path, s: &str, user: u32, generation: u32, p: &str) -> PathBuf {
    dir.join("observations")
        .join(hash(json!([s, user, generation, p]).to_string().as_bytes()))
}
fn read_session(dir: &Path, id: &str) -> R<Value> {
    if id.len() != 64 || !id.bytes().all(|c| c.is_ascii_hexdigit()) {
        return Err("Invalid observation ID".into());
    }
    let path = dir.join(format!("{id}.json"));
    let meta = fs::symlink_metadata(&path).map_err(err)?;
    if !meta.is_file() || meta.len() > 1024 * 1024 {
        return Err("Invalid observation file".into());
    }
    let bytes = fs::read(path).map_err(err)?;
    if hash(&bytes) != id {
        return Err("Observation checksum mismatch".into());
    }
    let mut data: Value = serde_json::from_slice(&bytes).map_err(err)?;
    if !data.is_object() || !data["timeline"].is_array() {
        return Err("Malformed observation".into());
    }
    data["session"] = json!(id);
    Ok(data)
}
fn sessions(dir: &Path) -> R<Vec<Value>> {
    if !dir.try_exists().map_err(err)? {
        return Ok(vec![]);
    }
    let mut result = vec![];
    for item in fs::read_dir(dir).map_err(err)? {
        let path = item.map_err(err)?.path();
        if path.extension().and_then(|v| v.to_str()) != Some("json") {
            continue;
        }
        let Some(id) = path.file_stem().and_then(|v| v.to_str()) else {
            continue;
        };
        if let Ok(mut row) = read_session(dir, id) {
            row["samples"] = json!(row["timeline"].as_array().unwrap().len());
            row.as_object_mut().unwrap().remove("timeline");
            result.push(row);
        }
    }
    result.sort_by_key(|r| std::cmp::Reverse(r["startedAt"].as_u64().unwrap_or_default()));
    Ok(result)
}
fn persist_session(dir: &Path, row: &Value) -> R<String> {
    fs::create_dir_all(dir).map_err(err)?;
    let bytes = serde_json::to_vec(row).map_err(err)?;
    if bytes.len() > 1024 * 1024 {
        return Err("Observation too large".into());
    }
    let id = hash(&bytes);
    save(&dir.join(format!("{id}.json")), &bytes)?;
    for v in sessions(dir)?.iter().skip(30) {
        if let Some(old) = v["session"].as_str() {
            if old != id {
                fs::remove_file(dir.join(format!("{old}.json"))).map_err(err)?;
            }
        }
    }
    Ok(id)
}

pub(super) fn observe(
    t: &mut impl Transport,
    dir: &Path,
    s: &str,
    req: Request,
    event: &dyn Fn(Value),
) -> R<Value> {
    let Request {
        package: p,
        user,
        generation,
        seconds,
        additional_packages,
        include_scan,
        save_session,
        connections,
        scenario,
        action,
        session,
        other_session,
    } = req;
    let scenario = scenario.as_deref().unwrap_or("active");
    let action = action.as_deref().unwrap_or("record");
    if !valid(&p)
        || s.is_empty()
        || !(5..=1800).contains(&seconds)
        || !matches!(scenario, "idle" | "active" | "update")
    {
        return Err("Invalid privacy watch target or duration".into());
    }
    let check = |t: &mut _| -> R<()> {
        if identity::generations(t, s)?.get(&user) != Some(&generation) {
            return Err("Android profile was replaced".into());
        }
        Ok(())
    };
    if action != "record" {
        check(t)?;
        let base = folder(dir, s, user, generation, &p);
        let read = |id: Option<String>| -> R<Value> {
            let v = read_session(&base, &id.ok_or("Observation ID required")?)?;
            if v["package"] != p
                || v["user"] != user
                || v["generation"] != generation
                || v["device"] != hash(s.as_bytes())
            {
                return Err("Observation scope mismatch".into());
            }
            Ok(v)
        };
        let report = match action {
            "history" => {
                json!({"package":p,"sessions":sessions(&base)?.into_iter().filter(|v|v["package"]==p&&v["user"]==user&&v["generation"]==generation&&v["device"]==hash(s.as_bytes())).collect::<Vec<_>>()})
            }
            "show" => read(session)?,
            "compare" if session != other_session => {
                json!({"package":p,"before":read(session)?,"after":read(other_session)?})
            }
            _ => return Err("Invalid observation action or identical IDs".into()),
        };
        check(t)?;
        return Ok(report);
    }
    let mut names = vec![p.clone()];
    names.extend(additional_packages);
    if names.len() > 5
        || names.iter().any(|id| !valid(id))
        || names.iter().collect::<BTreeSet<_>>().len() != names.len()
    {
        return Err("Select 1–5 distinct packages".into());
    }
    let identify = |t: &mut _| -> R<_> {
        check(t)?;
        let boot = performance::boot(t, s)?;
        let list = shell(t, s, &format!("pm list packages -U --user {user}"))?;
        let versions = shell(
            t,
            s,
            &format!("pm list packages --show-versioncode --user {user}"),
        )
        .unwrap_or_default();
        let mut targets = vec![];
        for name in &names {
            let uid = privacy_profile::uid(&list, name)?;
            if uid / 100000 != user {
                return Err("Unexpected UID profile".into());
            }
            let prefix = format!("package:{name} versionCode:");
            let version = versions
                .lines()
                .find_map(|line| line.trim().strip_prefix(&prefix)?.parse::<u64>().ok())
                .map(|v| v.to_string());
            targets.push((uid, lab::apk_paths(t, s, user, name)?, version));
        }
        Ok((boot, targets))
    };
    let target = identify(t)?;
    let mut series: Vec<_> = names.iter().map(|_| Series::new()).collect();
    let mut start = None::<Instant>;
    let started = now();
    let duration = Duration::from_secs(seconds.into());
    // Bound a 30 minute session to at most 361 intervals per package.
    let cadence = Duration::from_secs(u64::from(seconds.div_ceil(360).max(2)));
    loop {
        let mut samples = Vec::new();
        let elapsed = start.map(|v| v.elapsed().as_millis() as u64);
        for name in &names {
            if stopped() {
                return Err("cancelled".into());
            }
            let ops = shell(t, s, &format!("cmd appops get --user {user} {name}"))
                .and_then(|text| privacy::appops(&text))
                .ok();
            samples.push(ops);
        }
        let network = shell(t, s, "dumpsys netstats").ok();
        let peers = connections.then(|| {
            peer_sample(
                t,
                s,
                &target.1.iter().map(|entry| entry.0).collect::<Vec<_>>(),
            )
            .unwrap_or_default()
        });
        for (i, item) in series.iter_mut().enumerate() {
            if let Some(raw) = peers.as_deref() {
                item.peers.sample(target.1[i].0, raw, elapsed.unwrap_or(0));
            }
            item.sample(
                elapsed,
                samples[i].as_ref(),
                network.as_deref().and_then(|v| counters(v, target.1[i].0)),
            );
        }
        let origin = *start.get_or_insert_with(Instant::now);
        event(
            json!({"privacyElapsedMs":elapsed.unwrap_or(0),"privacyDurationMs":seconds*1000,"samples":series[0].timeline.len()}),
        );
        if elapsed.unwrap_or_default() >= u64::from(seconds) * 1000 {
            break;
        }
        let next = duration.min(origin.elapsed() + cadence);
        while origin.elapsed() < next {
            if stopped() {
                return Err("cancelled".into());
            }
            std::thread::sleep(Duration::from_millis(100));
        }
    }
    if identify(t)? != target {
        return Err("Boot, package or UID changed during observation".into());
    }
    let mut scan = None;
    let mut scan_error = None;
    if include_scan {
        match privacy_scan::installed(t, s, user, generation, &p) {
            Ok(value) => scan = Some(value),
            Err(e) => scan_error = Some(e),
        }
        if identify(t)? != target {
            return Err("Package changed during inspection".into());
        }
    }
    if stopped() {
        return Err("cancelled".into());
    }
    let mut reports = vec![];
    for (i, item) in series.into_iter().enumerate() {
        let name = &names[i];
        let mut row = json!({"package":name,"user":user,"generation":generation,"device":hash(s.as_bytes()),
            "uid":target.1[i].0,"versionCode":target.1[i].2,"startedAt":started,"scenario":scenario,
            "seconds":seconds,"timeline":item.timeline,"events":item.log.events,"appOpsSamples":item.log.available,
            "unparsed":item.log.skipped,"traffic":item.total.map(|[rx,tx]|json!({"rxBytes":rx,"txBytes":tx})),
            "payloadInspected":false,"destinationsObserved":false});
        if connections {
            row["connections"] = item.peers.report(item.timeline.len());
            row["destinationsObserved"] = json!(
                row["connections"]["peers"]
                    .as_array()
                    .is_some_and(|p| !p.is_empty())
            );
        }
        if save_session {
            let base = folder(dir, s, user, generation, name);
            match persist_session(&base, &row) {
                Ok(id) => row["session"] = json!(id),
                Err(_) => row["saveFailed"] = json!(true),
            }
        }
        reports.push(row)
    }
    let mut report = reports.remove(0);
    if include_scan {
        report["scan"] = json!(scan);
        report["scanError"] = json!(scan_error)
    }
    if !reports.is_empty() {
        report["additional"] = json!(reports)
    }
    Ok(report)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn remote_endpoints_are_uid_scoped_and_counted_by_sample() {
        assert_eq!(endpoint("0202000A:01BB").unwrap(), "10.0.2.2:443");
        assert_eq!(
            endpoint("0000000000000000FFFF00000202000A:0050").unwrap(),
            "10.0.2.2:80"
        );
        assert_eq!(
            endpoint("00000000000000000000000001000000:0050").unwrap(),
            "[::1]:80"
        );
        assert!(endpoint("00000000:0000").is_none());
        let mut peers = Peers::default();
        for ms in [0, 1000] {
            peers.sample(10001,"tcp ready\ntcp 10001 0202000A:01BB\ntcp 10001 0202000A:01BB\ntcp 110001 0202000A:0050\nudp 10001 malformed",ms);
        }
        let v = peers.report(2);
        assert_eq!(v["tablesRead"], 2);
        assert_eq!(v["tablesExpected"], 8);
        assert_eq!(v["peers"].as_array().unwrap().len(), 1);
        assert_eq!(v["peers"][0]["samples"], 2);
    }
    #[test]
    fn history_is_bounded_and_integrity_checked() {
        let tmp = tempfile::tempdir().unwrap();
        let dir = folder(tmp.path(), "device", 10, 4, "org.demo");
        let mut ids = vec![];
        for n in 0..32 {
            let row = json!({"startedAt":n,"timeline":[]});
            ids.push(persist_session(&dir, &row).unwrap());
        }
        let index = sessions(&dir).unwrap();
        assert_eq!(index.len(), 30);
        assert_eq!(index[0]["startedAt"], 31);
        assert!(read_session(&dir, &ids[0]).is_err());
        assert!(read_session(&dir, "../escape").is_err());
        for other in [
            folder(tmp.path(), "device", 10, 5, "org.demo"),
            folder(tmp.path(), "device", 11, 4, "org.demo"),
            folder(tmp.path(), "device", 10, 4, "org.other"),
            folder(tmp.path(), "other", 10, 4, "org.demo"),
        ] {
            assert!(read_session(&other, &ids[31]).is_err());
        }
        fs::write(dir.join(format!("{}.json", ids[31])), b"{}").unwrap();
        assert!(read_session(&dir, &ids[31]).is_err());
        assert_eq!(sessions(&dir).unwrap().len(), 29);
    }

    #[test]
    fn gaps_do_not_turn_into_zero_or_cross_intervals() {
        let mut item = Series::new();
        item.sample(None, None, Some([2, 4]));
        item.sample(Some(2000), None, None);
        item.sample(Some(4000), None, Some([100, 300]));
        item.sample(Some(6000), None, Some([101, 301]));
        assert_eq!(item.total, None);
        assert!(item.timeline[2]["traffic"].is_null());
        assert_eq!(item.timeline[3]["traffic"]["txBytes"], 1);
    }
    #[test]
    fn old_access_is_not_new_and_running_is_separate() {
        let mut log = Log::default();
        for elapsed in [None, Some(3000), Some(5000)] {
            log.sample(&privacy::appops("CAMERA: allow; time=+3m12s1ms ago (running)\nREAD_CONTACTS: ignore; rejectTime=+42ms ago").unwrap(),elapsed);
        }
        assert_eq!(log.events.len(), 2);
        assert_eq!(log.events[0]["kind"], "running");
        assert_eq!(log.events[1]["kind"], "rejection");
        assert_eq!(log.events[1]["sampleMs"], 3000);
        assert_eq!(age_ms("+1d2h3m4s5ms ago"), Some(93784005));
        for v in ["+4s2m ago", "+-3s ago", "+999999999999999d ago", "+ ago"] {
            assert_eq!(age_ms(v), None)
        }
    }
    #[test]
    fn only_complete_uid_counters_are_subtracted() {
        let raw = "mAppUidStatsMap:\n uid rxBytes rxPackets txBytes txPackets\n 10001 14 2 70 3\n 10002 11 1 4 1\nmStatsMapA:";
        assert_eq!(counters(raw, 10001), Some([14, 70]));
        assert_eq!(counters(raw, 10003), Some([0, 0]));
        assert_eq!(counters(&raw.replace("mStatsMapA:", ""), 10001), None);
        assert_eq!(counters(&raw.replace("10002", "10001"), 10001), None);
        assert_eq!(delta(Some([1, 4]), Some([8, 3])), None);
        assert_eq!(delta(Some([1, 4]), Some([8, 6])), Some([7, 2]));
    }
}
