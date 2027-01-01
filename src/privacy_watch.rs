//! Read-only observation. Report Android's accounting, never packet contents.
use super::*;
use std::collections::BTreeSet;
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

pub(super) fn observe(
    t: &mut impl Transport,
    s: &str,
    user: u32,
    generation: u32,
    p: &str,
    seconds: u32,
) -> R<Value> {
    if !valid(p) || s.is_empty() || !(5..=60).contains(&seconds) {
        return Err("Invalid privacy watch target or duration".into());
    }
    let identify = |t: &mut _| -> R<_> {
        if identity::generations(t, s)?.get(&user) != Some(&generation) {
            return Err("Android profile was replaced".into());
        }
        let list = shell(t, s, &format!("pm list packages -U --user {user}"))?;
        let uid = privacy_profile::uid(&list, p)?;
        if uid / 100000 != user {
            return Err("Unexpected UID profile".into());
        }
        Ok((
            uid,
            performance::boot(t, s)?,
            lab::apk_paths(t, s, user, p)?,
        ))
    };
    let target = identify(t)?;
    let mut log = Log::default();
    let mut timeline = vec![];
    let mut start = None::<Instant>;
    let mut previous = None;
    let mut total = Some([0u64; 2]);
    loop {
        if stopped() {
            return Err("cancelled".into());
        }
        let elapsed = start.map(|v| v.elapsed().as_millis() as u64);
        let ops = shell(t, s, &format!("cmd appops get --user {user} {p}"))
            .and_then(|text| privacy::appops(&text));
        if let Ok(ref value) = ops {
            log.sample(value, elapsed)
        }
        let network = shell(t, s, "dumpsys netstats")
            .ok()
            .and_then(|v| counters(&v, target.0));
        let change = delta(previous, network);
        if elapsed.is_some() {
            total = total
                .zip(change)
                .and_then(|([a, b], [x, y])| Some([a.checked_add(x)?, b.checked_add(y)?]));
        }
        timeline.push(json!({"sampleMs":elapsed.unwrap_or(0),"appOpsAvailable":ops.is_ok(),"networkAvailable":network.is_some(),
            "traffic":change.map(|[rx,tx]|json!({"rxBytes":rx,"txBytes":tx}))}));
        previous = network;
        let origin = *start.get_or_insert_with(Instant::now);
        let duration = Duration::from_secs(seconds.into());
        if elapsed.unwrap_or_default() >= duration.as_millis() as u64 {
            break;
        }
        let next = duration.min(origin.elapsed() + Duration::from_secs(2));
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
    if stopped() {
        return Err("cancelled".into());
    }
    Ok(
        json!({"package":p,"user":user,"uid":target.0,"seconds":seconds,"timeline":timeline,
      "events":log.events,"appOpsSamples":log.available,"unparsed":log.skipped,
      "traffic":total.map(|[rx,tx]|json!({"rxBytes":rx,"txBytes":tx})),
      "payloadInspected":false,"destinationsObserved":false}),
    )
}

#[cfg(test)]
mod tests {
    use super::*;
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
