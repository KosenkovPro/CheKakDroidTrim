//! Profile-wide static evidence. APKs are read one package at a time.
use super::*;
use std::collections::{BTreeMap, BTreeSet, HashMap};

#[derive(Default)]
struct Index {
    owners: HashMap<String, Vec<usize>>,
    references: Vec<(usize, String)>,
    bytes: usize,
}

impl Index {
    fn add(&mut self, package: usize, mut symbols: dex::Symbols) -> R<()> {
        symbols
            .references
            .retain(|ty| !symbols.definitions.contains(ty));
        self.bytes += symbols
            .references
            .iter()
            .chain(&symbols.definitions)
            .map(|s| s.len() + 96)
            .sum::<usize>();
        if self.bytes > 512 * 1024 * 1024 {
            return Err("DEX index budget exceeded. Select fewer packages.".into());
        }
        for ty in symbols.definitions {
            self.owners.entry(ty).or_default().push(package)
        }
        self.references
            .extend(symbols.references.into_iter().map(|s| (package, s)));
        Ok(())
    }
    fn matches(self, ids: &[String]) -> R<Vec<Value>> {
        let mut pairs = BTreeMap::new();
        let mut budget = 4_000_000usize;
        for (from, ty) in self.references {
            let Some(owners) = self.owners.get(&ty) else {
                continue;
            };
            budget = budget.checked_sub(owners.len()).ok_or("DEX match limit")?;
            for &to in owners {
                let (count, examples) = pairs
                    .entry((from, to, owners.len() > 1))
                    .or_insert((0usize, Vec::new()));
                *count += 1;
                if examples.len() < 5 {
                    examples.push(ty.clone())
                }
            }
        }
        Ok(pairs.into_iter().map(|((from,to,ambiguous),(count,examples))|json!({
            "from":ids[from],"to":ids[to],"kind":"dexType","source":"DEX type_ids / class_defs",
            "confidence":"candidate","ambiguous":ambiguous,"count":count,"examples":examples
        })).collect())
    }
}
fn number(s: &str) -> Option<u32> {
    if let Some(h) = s.strip_prefix("0x") {
        u32::from_str_radix(h, 16).ok()
    } else {
        s.parse().ok()
    }
}
fn version(attrs: &Value) -> Option<u64> {
    let low = number(attrs["android:versionCode"].as_str()?)?;
    let high = match attrs.get("android:versionCodeMajor") {
        Some(x) => number(x.as_str()?)?,
        None => 0,
    };
    Some(((high as u64) << 32) | low as u64)
}
fn versions(t: &mut impl Transport, d: &Scan, user: u32) -> BTreeMap<String, u64> {
    if d.sdk.unwrap_or(0) < 28 {
        return BTreeMap::new();
    }
    let raw = shell(
        t,
        &d.serial,
        &format!("pm list packages -s -u --show-versioncode --user {user}"),
    )
    .unwrap_or_default();
    raw.lines()
        .filter_map(|s| {
            let (p, v) = s
                .trim()
                .strip_prefix("package:")?
                .split_once(" versionCode:")?;
            Some((p.to_string(), v.parse().ok()?))
        })
        .collect()
}
fn compact(part: &mut Value) {
    if let Some(decls) = part["declarations"].as_array_mut() {
        decls.retain(|e| {
            matches!(
                e["tag"].as_str(),
                Some(
                    "permission"
                        | "uses-permission"
                        | "uses-permission-sdk-23"
                        | "uses-permission-sdk-m"
                        | "queries"
                        | "uses-feature"
                        | "overlay"
                )
            )
        });
    }
    if let Some(components) = part["components"].as_array_mut() {
        for c in components {
            if let Some(attrs) = c["attrs"].as_object_mut() {
                attrs.retain(|k, _| {
                    matches!(
                        k.as_str(),
                        "android:permission"
                            | "android:readPermission"
                            | "android:writePermission"
                            | "android:exported"
                            | "android:enabled"
                    )
                })
            }
            if let Some(filters) = c["filters"].as_array_mut() {
                for f in filters {
                    if let Some(entries) = f["children"].as_array_mut() {
                        entries
                            .retain(|e| matches!(e["tag"].as_str(), Some("action" | "category")));
                    }
                }
            }
        }
    }
}

pub fn read(
    t: &mut impl Transport,
    d: &Scan,
    dir: &Path,
    user: u32,
    packages: Option<Vec<String>>,
    progress: impl Fn(usize, usize, &str),
) -> R<Value> {
    let profile = d
        .users
        .iter()
        .find(|u| u.id == Some(user) && u.issues.is_empty())
        .ok_or("Incomplete profile")?;
    let rows = &profile.rows;
    let full = packages.is_none();
    let ids = packages.unwrap_or_else(|| rows.keys().cloned().collect());
    let mut seen = BTreeSet::new();
    if ids.is_empty()
        || ids
            .iter()
            .any(|id| !valid(id) || !rows.contains_key(id) || !seen.insert(id))
    {
        return Err("Select distinct system packages in this profile".into());
    }
    let mut live = links::read(t, d, user)?;
    let (roles, missing) = guard::role_report(t, &d.serial, user);
    match shell(t, &d.serial, "dumpsys package providers")
        .and_then(|v| links::authorities(&v, rows))
    {
        Ok(providers) => live["providers"] = json!(providers),
        Err(issue) => live["providerIssue"] = json!(issue),
    }
    let before = versions(t, d, user);
    let mut targets = Vec::new();
    let mut index = Index::default();
    let mut wire = 0;
    for (i, p) in ids.iter().enumerate() {
        if stopped() {
            return Err("cancelled".into());
        }
        progress(i + 1, ids.len(), p);
        let mut symbols = dex::Symbols::default();
        let mut target =
            json!({"package":p,"state":rows[p],"pmVersion":before.get(p).map(u64::to_string)});
        if matches!(rows[p], Status::Uninstalled | Status::Unknown) {
            target["issue"] = json!("No confirmed installed package");
        } else {
            match lab::inspect_indexed(t, d, user, p, dir, "apk_components", Some(&mut symbols)) {
                Err(e) => target["issue"] = json!(e),
                Ok(mut report) => {
                    let code = version(&report["parts"][0]["attrs"]);
                    target["version"] = json!(code.map(|v| v.to_string()));
                    if code.zip(before.get(p)).is_some_and(|(a, b)| a != *b) {
                        target["issue"] = json!("Manifest and PackageManager version mismatch");
                    } else {
                        for part in report["parts"].as_array_mut().ok_or("Missing parts")? {
                            compact(part)
                        }
                        target["parts"] = report["parts"].take();
                        if let Some(e) = report.get("dexIssue") {
                            target["dexIssue"] = e.clone()
                        } else {
                            target["dexFiles"] = json!(symbols.dex_count);
                            target["classes"] = json!(symbols.definitions.len());
                            index.add(i, symbols)?;
                        }
                    }
                }
            }
        }
        wire += serde_json::to_vec(&target).map_err(err)?.len();
        if wire > 64 * 1024 * 1024 {
            return Err("Profile report exceeds 64 MiB. Select fewer packages.".into());
        }
        targets.push(target);
    }
    let mut latest = Profile {
        id: Some(user),
        ..Default::default()
    };
    inventory(t, &d.serial, &mut latest);
    let after = versions(t, d, user);
    if stopped() {
        return Err("cancelled".into());
    }
    if !latest.issues.is_empty()
        || latest.rows != *rows
        || ids.iter().any(|p| before.get(p) != after.get(p))
    {
        return Err("Profile or package versions changed during scan. Sync and retry.".into());
    }
    live["dexLinks"] = json!(index.matches(&ids)?);
    live["profile"] = json!(user);
    live["full"] = json!(full);
    live["roles"] = json!(roles);
    live["missingRoles"] = json!(missing);
    live["states"] = json!(rows);
    live["targets"] = Value::Array(targets);
    Ok(live)
}

#[cfg(test)]
mod tests {
    use super::*;
    fn symbols(def: &[&str], refs: &[&str]) -> dex::Symbols {
        dex::Symbols {
            definitions: def.iter().map(|x| x.to_string()).collect(),
            references: refs.iter().map(|x| x.to_string()).collect(),
            dex_count: 1,
        }
    }
    #[test]
    fn exact_classes_exclude_split_local_and_flag_multiple_owners() {
        let mut idx = Index::default();
        idx.add(
            0,
            symbols(
                &["Lpkg/Local;"],
                &["Lpkg/Local;", "Lpkg/Absent;", "Lpkg/A;", "Lpkg/Common;"],
            ),
        )
        .unwrap();
        idx.add(1, symbols(&["Lpkg/A;", "Lpkg/Common;", "Lpkg/Local;"], &[]))
            .unwrap();
        idx.add(2, symbols(&["Lpkg/Common;", "Lpkg/AbsentSuffix;"], &[]))
            .unwrap();
        let v = idx
            .matches(&["client".into(), "provider".into(), "other".into()])
            .unwrap();
        assert_eq!(v.len(), 3);
        assert!(v.iter().all(|x| x["count"] == 1 && x["from"] == "client"));
        assert_eq!(v[0]["examples"], json!(["Lpkg/A;"]));
        assert_eq!(v[0]["ambiguous"], false);
        for e in &v[1..] {
            assert_eq!(e["ambiguous"], true);
            assert_eq!(e["examples"], json!(["Lpkg/Common;"]))
        }
    }
    #[test]
    fn compare_long_version_and_invalid_values() {
        assert_eq!(
            version(&json!({"android:versionCodeMajor":"2","android:versionCode":"0xff"})),
            Some((2u64 << 32) + 255)
        );
        assert_eq!(version(&json!({"android:versionCode":"3"})), Some(3));
        assert_eq!(version(&json!({"android:versionCode":"@bad"})), None);
        assert_eq!(version(&json!({})), None);
    }
}
