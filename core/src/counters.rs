//! Independent, read-only system counters. Never expose raw adb failures in recordings.
use crate::{Transport, shell};
use std::{collections::BTreeMap, time::Instant};

#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Issue {
    Denied,
    Unavailable,
    Malformed,
    CounterReset,
    NoTicks,
    InterfacesChanged,
    BadInterval,
    Overflow,
}
use Issue::*;
type Reading<T> = Result<T, Issue>;
type Network = BTreeMap<String, (u64, u64)>;
type Cpu = [u64; 8];
pub struct Counters {
    cpu: Reading<Cpu>,
    net: Reading<Network>,
    pub at: Instant,
}

fn source(result: crate::R<String>) -> Reading<String> {
    let text = match &result {
        Ok(v) | Err(v) => v,
    };
    let lower = text.to_ascii_lowercase();
    if lower.contains("permission denied") || lower.contains("operation not permitted") {
        return Err(Denied);
    }
    result.map_err(|_| Unavailable).and_then(|v| {
        if v.trim().is_empty() {
            Err(Unavailable)
        } else {
            Ok(v)
        }
    })
}

fn cpu(text: &str) -> Reading<Cpu> {
    let mut fields = text.split_whitespace();
    if fields.next() != Some("cpu") {
        return Err(Malformed);
    }
    let mut values = [0; 8];
    for v in &mut values {
        *v = fields
            .next()
            .ok_or(Malformed)?
            .parse()
            .map_err(|_| Malformed)?;
    }
    Ok(values)
}

fn network(text: &str) -> Reading<Network> {
    let mut rows = Network::new();
    let mut lines = text.lines();
    let header = lines.next().ok_or(Malformed)?;
    if !header.contains("Receive")
        || !header.contains("Transmit")
        || lines.next().ok_or(Malformed)?.matches("bytes").count() != 2
    {
        return Err(Malformed);
    }
    for line in lines {
        let (name, values) = line.split_once(':').ok_or(Malformed)?;
        let name = name.trim();
        if name == "lo" {
            continue;
        }
        let mut fields = values.split_whitespace();
        let mut numbers = [0; 16];
        for n in &mut numbers {
            *n = fields
                .next()
                .ok_or(Malformed)?
                .parse()
                .map_err(|_| Malformed)?;
        }
        if fields.next().is_some()
            || name.is_empty()
            || rows
                .insert(name.to_owned(), (numbers[0], numbers[8]))
                .is_some()
        {
            return Err(Malformed);
        }
    }
    if rows.is_empty() {
        Err(Unavailable)
    } else {
        Ok(rows)
    }
}

pub fn read(t: &mut impl Transport, s: &str) -> Counters {
    let cpu = source(shell(t, s, "head -1 /proc/stat")).and_then(|v| cpu(&v));
    let net = source(shell(t, s, "cat /proc/net/dev")).and_then(|v| network(&v));
    Counters {
        cpu,
        net,
        at: Instant::now(),
    }
}
impl Counters {
    pub fn utilization(&self, next: &Self) -> Reading<f64> {
        let mut busy = 0u64;
        let mut total = 0u64;
        for (i, (a, b)) in self.cpu?.into_iter().zip(next.cpu?).enumerate() {
            let delta = b.checked_sub(a).ok_or(CounterReset)?;
            total = total.checked_add(delta).ok_or(Overflow)?;
            if !matches!(i, 3 | 4) {
                busy += delta
            }
        }
        if total == 0 {
            return Err(NoTicks);
        }
        Ok(100. * busy as f64 / total as f64)
    }
    pub fn rates(&self, next: &Self) -> Reading<(f64, f64)> {
        let a = self.net.as_ref().map_err(|e| *e)?;
        let b = next.net.as_ref().map_err(|e| *e)?;
        let elapsed = next.at.saturating_duration_since(self.at).as_secs_f64();
        if elapsed <= 0. {
            return Err(BadInterval);
        }
        if !a.keys().eq(b.keys()) {
            return Err(InterfacesChanged);
        }
        let mut rx = 0u64;
        let mut tx = 0u64;
        for ((r, t), (r2, t2)) in a.values().zip(b.values()) {
            rx = rx
                .checked_add(r2.checked_sub(*r).ok_or(CounterReset)?)
                .ok_or(Overflow)?;
            tx = tx
                .checked_add(t2.checked_sub(*t).ok_or(CounterReset)?)
                .ok_or(Overflow)?;
        }
        Ok((rx as f64 / elapsed / 1024., tx as f64 / elapsed / 1024.))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    const DATA: &str = "Inter-| Receive | Transmit\n face |bytes packets |bytes packets\n lo: 30\n eth0: 1024 0 0 0 0 0 0 0 2048 0 0 0 0 0 0 0";
    #[test]
    fn deltas() {
        let a = Counters {
            cpu: cpu("cpu 10 5 5 60 10 5 5 0 7 0"),
            net: network(DATA),
            at: Instant::now(),
        };
        let mut b = Counters {
            cpu: cpu("cpu 20 5 15 90 10 5 5 0 9 0"),
            net: network(&DATA.replace("1024", "3072").replace("2048", "6144")),
            at: a.at + std::time::Duration::from_secs(2),
        };
        assert_eq!(a.utilization(&b), Ok(40.));
        assert_eq!(b.utilization(&a), Err(CounterReset));
        assert_eq!(a.utilization(&a), Err(NoTicks));
        b.cpu = cpu("cpu 9 50 15 90 10 5 5 0");
        assert_eq!(a.utilization(&b), Err(CounterReset));
        b.cpu = Ok([u64::MAX; 8]);
        assert_eq!(a.utilization(&b), Err(Overflow));
        assert_eq!(a.net.as_ref().unwrap().len(), 1);
        assert_eq!(a.rates(&b), Ok((1., 2.)));
        assert_eq!(a.rates(&a), Err(BadInterval));
        b.net = network(&DATA.replace("eth0", "wlan0"));
        assert_eq!(a.rates(&b), Err(InterfacesChanged));
        b.net = network(&DATA.replace("2048", "0"));
        assert_eq!(a.rates(&b), Err(CounterReset));
        b.net = Err(Denied);
        assert_eq!(a.rates(&b), Err(Denied));
    }
    #[test]
    fn invalid_sources() {
        assert_eq!(source(Err("Permission denied".into())), Err(Denied));
        assert_eq!(source(Ok("Operation not permitted".into())), Err(Denied));
        assert_eq!(source(Err("offline".into())), Err(Unavailable));
        assert_eq!(source(Ok(" ".into())), Err(Unavailable));
        assert_eq!(cpu("cpu 1 2 3"), Err(Malformed));
        assert_eq!(cpu("cpu0 1"), Err(Malformed));
        assert_eq!(network("bad"), Err(Malformed));
        assert_eq!(network(DATA.trim_end_matches('0')), Err(Malformed));
        assert_eq!(network(&DATA.replace("eth0", "lo")), Err(Unavailable));
        assert_eq!(network(&DATA.replace("2048", "n/a")), Err(Malformed));
    }
}
