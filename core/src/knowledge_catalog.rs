//! Schema and comparison rules for offline and downloaded knowledge catalogs.
//! No filesystem, network or desktop dependencies.
use crate::{R, valid};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::collections::{BTreeMap, BTreeSet};

pub const LIMIT: usize = 2 << 20;

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Document {
    schema: u32,
    version: String,
    sources: Sources,
    entries: Vec<Entry>,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Sources {
    original: String,
    project: String,
    guard: String,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Entry {
    package: String,
    ru: Description,
    en: Description,
    updated: String,
    source: String,
    evidence: String,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Description {
    name: String,
    impact: String,
}

fn date(s: &str) -> R<u32> {
    let b = s.as_bytes();
    if b.len() != 10
        || b[4] != b'-'
        || b[7] != b'-'
        || b.iter()
            .enumerate()
            .any(|(i, c)| i != 4 && i != 7 && !c.is_ascii_digit())
    {
        return Err("Invalid catalog date".into());
    }
    let n: u32 = s
        .replace('-', "")
        .parse::<u32>()
        .map_err(|e| e.to_string())?;
    let (year, month, day) = (n / 10000, n / 100 % 100, n % 100);
    let leap = year.is_multiple_of(4) && (!year.is_multiple_of(100) || year.is_multiple_of(400));
    let max = match month {
        2 if leap => 29,
        2 => 28,
        4 | 6 | 9 | 11 => 30,
        1..=12 => 31,
        _ => 0,
    };
    if year < 2000 || day == 0 || day > max {
        return Err("Invalid catalog date".into());
    }
    Ok(n)
}
pub fn version(v: &Value) -> R<(u32, u32)> {
    let (day, revision) = v["version"]
        .as_str()
        .and_then(|s| s.rsplit_once('.'))
        .ok_or("Catalog version")?;
    let n: u32 = revision.parse::<u32>().map_err(|e| e.to_string())?;
    if n == 0 || n.to_string() != revision || day.contains('-') {
        return Err("Catalog revision".into());
    }
    Ok((date(&day.replace('.', "-"))?, n))
}
fn text(v: &Value) -> R<&str> {
    v.as_str()
        .filter(|s| {
            !s.is_empty()
                && s.trim() == *s
                && s.len() <= 1024
                && !s.chars().any(|c| {
                    c.is_control() || matches!(c,'\u{202a}'..='\u{202e}'|'\u{2066}'..='\u{2069}')
                })
        })
        .ok_or_else(|| "Invalid catalog text".into())
}
fn entries(v: &Value) -> R<BTreeMap<&str, &Value>> {
    let mut map = BTreeMap::new();
    for row in v["entries"].as_array().ok_or("Missing entries")? {
        let pkg = text(&row["package"])?;
        if !valid(pkg) || map.insert(pkg, row).is_some() {
            return Err("Invalid or duplicate package".into());
        }
    }
    Ok(map)
}
fn guards(v: &Value) -> R<BTreeSet<&str>> {
    Ok(entries(v)?
        .into_iter()
        .filter_map(|(p, row)| (row["evidence"] == "guard").then_some(p))
        .collect())
}
pub fn validate(bytes: &[u8], builtin: &Value) -> R<Value> {
    if bytes.len() > LIMIT {
        return Err("Catalog too large".into());
    }
    // Reading directly into Value silently keeps the last duplicate key.
    let parsed: Document =
        serde_json::from_slice(bytes).map_err(|_| "Invalid catalog structure")?;
    if parsed.entries.len() > 4096 {
        return Err("Too many entries".into());
    }
    let v = serde_json::to_value(parsed).map_err(|e| e.to_string())?;
    if v["schema"] != 1 || v["sources"] != builtin["sources"] || guards(&v)? != guards(builtin)? {
        return Err("Catalog sources or protection rules require a compatible application".into());
    }
    let release = version(&v)?.0;
    let rows = entries(&v)?;
    for row in rows.values() {
        if !matches!(text(&row["source"])?, "original" | "project")
            || !matches!(text(&row["evidence"])?, "guard" | "editorial")
            || date(text(&row["updated"])?)? > release
        {
            return Err("Invalid catalog metadata".into());
        }
        for lang in ["ru", "en"] {
            text(&row[lang]["name"])?;
            text(&row[lang]["impact"])?;
        }
    }
    Ok(v)
}

pub fn changes(current: &Value, next: &Value) -> R<Value> {
    let old = entries(current)?;
    let new = entries(next)?;
    let mut changes = vec![];
    for p in old.keys().chain(new.keys()).collect::<BTreeSet<_>>() {
        let kind = match (old.get(p), new.get(p)) {
            (None, Some(_)) => "added",
            (Some(_), None) => "removed",
            (Some(a), Some(b)) if a != b => "changed",
            _ => continue,
        };
        let mut change = json!({"package":p,"kind":kind});
        if let (Some(a), Some(b)) = (old.get(p), new.get(p)) {
            let mut fields = Vec::new();
            for lang in ["ru", "en"] {
                for key in ["name", "impact"] {
                    if a[lang][key] != b[lang][key] {
                        fields.push(format!("{lang}.{key}"));
                    }
                }
            }
            for key in ["updated", "source", "evidence"] {
                if a[key] != b[key] {
                    fields.push(key.to_string());
                }
            }
            change["fields"] = json!(fields);
        }
        changes.push(change);
    }

    Ok(Value::Array(changes))
}

#[cfg(test)]
mod tests {
    use super::*;
    const RAW: &str = include_str!("../../knowledge/catalog.json");
    fn base() -> Value {
        serde_json::from_str(RAW).unwrap()
    }

    #[test]
    fn ambiguous_fields_even_with_valid_last_value() {
        let v = base();
        let raw = v.to_string();
        assert_eq!(validate(RAW.as_bytes(), &v).unwrap().to_string(), raw);
        for key in [
            "schema", "version", "sources", "original", "guard", "entries", "package", "ru", "en",
            "name", "impact", "evidence", "updated",
        ] {
            let field = format!(r#""{key}":"#);
            let ambiguous = raw.replacen(&field, &format!(r#"{field}"shadow",{field}"#), 1);
            assert_ne!(raw, ambiguous);
            assert_eq!(serde_json::from_str::<Value>(&ambiguous).unwrap(), v);
            assert!(validate(ambiguous.as_bytes(), &v).is_err(), "{key}");
        }
        let escaped = raw.replacen(r#""name":"#, r#""n\u0061me":"shadow","name":"#, 1);
        assert!(validate(escaped.as_bytes(), &v).is_err());
    }

    #[test]
    fn only_compatible_bounded_catalogs() {
        let v = base();
        let reject = |bad: &Value| assert!(validate(bad.to_string().as_bytes(), &v).is_err());
        assert!(validate(&vec![0; LIMIT + 1], &v).is_err());
        assert!(date("2000-02-29").is_ok());
        for day in [
            "2100-02-29",
            "2024-04-31",
            "2020-13-01",
            "2020-01-00",
            "2020-1a-01",
        ] {
            assert!(date(day).is_err());
        }
        for (path, bad) in [
            ("/version", "2026.01.01.01"),
            ("/version", "2026.01.01.0"),
            ("/entries/0/updated", "9999-12-31"),
            ("/entries/0/package", "../invalid"),
            ("/entries/0/source", "network"),
            ("/entries/0/ru/name", "\u{2066}test"),
            ("/entries/0/en/impact", "x\n"),
            ("/sources/project", "other"),
        ] {
            let mut clone = v.clone();
            *clone.pointer_mut(path).unwrap() = json!(bad);
            reject(&clone);
        }
        let mut bad = v.clone();
        bad["entries"][0]["ru"]["url"] = json!("extra");
        reject(&bad);
        let mut bad = v.clone();
        bad["entries"]
            .as_array_mut()
            .unwrap()
            .retain(|e| e["evidence"] != "guard");
        reject(&bad);
        bad["entries"] = json!([v["entries"][0], v["entries"][0]]);
        reject(&bad);
        bad["entries"] = Value::Array(vec![v["entries"][0].clone(); 4097]);
        let raw = bad.to_string();
        assert!(raw.len() < LIMIT);
        assert_eq!(
            validate(raw.as_bytes(), &v).unwrap_err(),
            "Too many entries"
        );
    }

    #[test]
    fn package_changes_are_sorted_and_skip_identical_rows() {
        let row =
            |p: &str, n: u8| json!({"package":p,"ru":{"name":n},"en":{"impact":n},"updated":n});
        let old = json!({"entries":[row("z",1),row("b",2),row("c",1)]});
        let new = json!({"entries":[row("b",3),row("a",1),row("c",1)]});
        assert_eq!(
            changes(&old, &new).unwrap(),
            json!([
                {"package":"a","kind":"added"},
                {"package":"b","kind":"changed","fields":["ru.name","en.impact","updated"]},
                {"package":"z","kind":"removed"}
            ])
        );
    }
}
