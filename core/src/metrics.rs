//! Offline series analysis shared by the desktop and automation clients.
use crate::R;
use serde_json::{Value, json};
use std::collections::BTreeMap;

pub const MAX_SAMPLES: u32 = 120;

pub fn summary(samples: &[Value]) -> Value {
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
        // Do not report a high percentile from fewer than 20 measurements.
        let p95 = (n >= 20).then(|| values[(95 * n).div_ceil(100) - 1]);
        stats[key] = json!({
            "min": values[0], "median": median, "max": values[n - 1],
            "p95": p95, "count": n, "missing": samples.len() - n,
        });
    }
    stats
}
fn comparison_issue(a: &Value, b: &Value) -> Option<&'static str> {
    if a["id"] == b["id"] {
        return Some("baseline");
    }
    for key in ["serial", "target", "build", "intervalMs", "count"] {
        if a[key] != b[key] {
            return Some(key);
        }
    }
    if a["endedAt"].as_u64() > b["startedAt"].as_u64() {
        return Some("order");
    }
    if !a["summary"].as_object().is_some_and(|metrics| {
        metrics
            .iter()
            .any(|(key, row)| row["median"].is_number() && b["summary"][key]["median"].is_number())
    }) {
        return Some("metrics");
    }
    None
}

pub fn history(mut rows: Vec<Value>, unreadable: usize, before: Option<&str>) -> R<Value> {
    rows.sort_by_key(|v| std::cmp::Reverse(v["startedAt"].as_u64()));
    let baseline = if let Some(id) = before {
        Some(
            rows.iter()
                .find(|row| row["id"] == id)
                .ok_or("Unknown baseline")?,
        )
    } else {
        rows.first().and_then(|latest| {
            rows.iter()
                .skip(1)
                .find(|row| comparison_issue(row, latest).is_none())
                .or_else(|| rows.last())
        })
    };
    let series: Vec<_> = rows
        .iter()
        .map(|row| {
            let issue = baseline.and_then(|a| comparison_issue(a, row));
            json!({"id":row["id"],"target":row["target"],"startedAt":row["startedAt"],
            "endedAt":row["endedAt"],"build":row["build"],"count":row["count"],
            "intervalMs":row["intervalMs"],"comparisonIssue":issue})
        })
        .collect();
    Ok(
        json!({"mode":"performance_history","series":series,"unreadable":unreadable,
        "before":baseline.map(|row| &row["id"])}),
    )
}

pub fn compare(a: &Value, b: &Value) -> R<Value> {
    if let Some(issue) = comparison_issue(a, b) {
        if issue == "metrics" {
            return Err("No common measurements".into());
        }
        return Err("Choose chronological non-overlapping series with the same device, target, build, size and interval".into());
    }
    let mut delta = json!({});
    for (key, row) in a["summary"].as_object().ok_or("Missing summary")? {
        if let Some((x, y)) = row["median"]
            .as_f64()
            .zip(b["summary"][key]["median"].as_f64())
        {
            let later = &b["summary"][key];
            let percent = (x > 0.0)
                .then(|| (y - x) / x * 100.0)
                .filter(|n| n.is_finite());
            delta[key] = json!({
                "before":x, "after":y, "change":y-x, "changePercent":percent,
                "beforeCount":row["count"], "afterCount":later["count"],
                "beforeP95":row["p95"], "afterP95":later["p95"],
                "partial":row["count"] != a["count"] || later["count"] != b["count"],
            });
        }
    }
    Ok(
        json!({"mode":"performance_comparison","target":a["target"],"before":a["id"],"id":b["id"],"sameBoot":a["boot"]==b["boot"],"delta":delta,"count":a["count"],"intervalMs":a["intervalMs"]}),
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn percentile_needs_twenty_valid_points() {
        let mut rows: Vec<_> = (1..=20)
            .rev()
            .map(|n| json!({"metrics":{"cpu":n}}))
            .collect();
        assert_eq!(summary(&rows)["cpu"]["p95"], 19.0);
        rows[0] = json!({"metrics":{"cpu":null}});
        let stats = summary(&rows);
        assert!(stats["cpu"]["p95"].is_null());
        assert_eq!(stats["cpu"]["missing"], 1);
        assert_eq!(stats["cpu"]["median"], 10.0);
    }

    #[test]
    fn comparison_marks_gaps_and_does_not_divide_by_zero() {
        let a = json!({"id":"first","count":20,"endedAt":1,"summary":{
            "rx":{"median":0,"count":20},"rss":{"median":40,"count":19}}});
        let b = json!({"id":"next","count":20,"startedAt":2,"summary":{
            "rx":{"median":2,"count":20},"rss":{"median":30,"count":20}}});
        let report = compare(&a, &b).unwrap();
        assert!(report["delta"]["rx"]["changePercent"].is_null());
        assert_eq!(report["delta"]["rx"]["partial"], false);
        assert_eq!(report["delta"]["rss"]["changePercent"], -25.0);
        assert_eq!(report["delta"]["rss"]["partial"], true);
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
    fn history_suggestions_agree_with_comparison() {
        let a = json!({"id":"a","serial":"test","build":"rom","count":3,"intervalMs":1000,
            "startedAt":1,"endedAt":5,"summary":{"cpuPct":{"median":20,"count":3}}});
        let mut b = a.clone();
        b["id"] = json!("b");
        b["startedAt"] = json!(5);
        b["endedAt"] = json!(9);
        for (field, value, reason) in [
            ("target", json!({"user":10}), "target"),
            ("build", json!("rom2"), "build"),
            ("count", json!(5), "count"),
            ("intervalMs", json!(2000), "intervalMs"),
            ("endedAt", json!(6), "order"),
            ("summary", json!({"other":{"median":15}}), "metrics"),
        ] {
            let mut other = a.clone();
            other["startedAt"] = json!(2);
            other["id"] = json!("other");
            other[field] = value;
            let rows = vec![other.clone(), a.clone(), b.clone()];
            let list = history(rows.clone(), 0, None).unwrap();
            assert_eq!(list["before"], "a");
            assert!(list["series"][0]["comparisonIssue"].is_null());
            assert_eq!(list["series"][2]["comparisonIssue"], "baseline");
            assert!(compare(&a, &b).is_ok());
            let list = history(rows, 0, Some("other")).unwrap();
            assert_eq!(list["series"][0]["comparisonIssue"], reason);
            assert!(compare(&other, &b).is_err());
        }
        assert!(history(vec![a], 0, Some("missing")).is_err());
        assert!(history(vec![], 0, None).unwrap()["before"].is_null());
    }
}
