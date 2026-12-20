//! Read-only relationships reported by PackageManager. Never persist raw dumps.
use super::*;
use std::collections::{BTreeMap, BTreeSet};

pub fn read(t: &mut impl Transport, d: &Scan, user: u32) -> R<Value> {
    let u = d
        .users
        .iter()
        .find(|x| x.id == Some(user) && x.issues.is_empty())
        .ok_or("Profile unavailable")?;
    let raw = shell(t, &d.serial, "dumpsys package packages")?;
    let libs = shell(t, &d.serial, "dumpsys package libraries");
    let mut result = parse(&raw, libs.as_deref().unwrap_or_default(), &u.rows)?;
    result["libraryIssue"] = json!(libs.err());
    Ok(result)
}
fn parse(raw: &str, libraries: &str, rows: &Rows) -> R<Value> {
    let mut providers = BTreeMap::new();
    for line in libraries.lines() {
        if let Some((name, provider)) = line.split_once(" ->")
            && let Some(pkg) = provider.trim().strip_prefix("(apk) ")
        {
            providers.insert(name.split_whitespace().next().unwrap_or(""), pkg.trim());
        }
    }
    let mut declared = BTreeMap::new();
    let mut requests = vec![];
    let mut edges = BTreeSet::new();
    let mut pkg = "";
    let mut section = "";
    let mut scanned = 0;
    for line in raw.lines() {
        if line.starts_with("Hidden system packages:") {
            break;
        }
        if let Some((id, _)) = line
            .strip_prefix("  Package [")
            .and_then(|v| v.split_once(']'))
        {
            pkg = if rows.contains_key(id) {
                scanned += 1;
                id
            } else {
                ""
            };
            section = "";
            continue;
        }
        if pkg.is_empty() {
            continue;
        }
        if !line.starts_with("      ") {
            section = line.trim();
            if let Some(v) = section
                .strip_prefix("queriesPackages=[")
                .and_then(|x| x.strip_suffix(']'))
            {
                for other in v
                    .split(',')
                    .map(str::trim)
                    .filter(|x| *x != pkg && rows.contains_key(*x))
                {
                    edges.insert((pkg, other, "visibility", "queriesPackages"));
                }
            }
            continue;
        }
        let value = line.trim().split([':', ' ']).next().unwrap_or("");
        if value.is_empty() {
            continue;
        }
        match section {
            "declared permissions:" => {
                declared.insert(value, pkg);
            }
            "requested permissions:" => requests.push((pkg, value)),
            "usesLibraries:" | "usesStaticLibraries:" | "usesOptionalLibraries:" => {
                let provider = providers.get(value).copied().unwrap_or(value);
                if pkg != provider && rows.contains_key(provider) {
                    edges.insert((
                        pkg,
                        provider,
                        if section == "usesOptionalLibraries:" {
                            "optionalLibrary"
                        } else {
                            "library"
                        },
                        value,
                    ));
                }
            }
            _ => {}
        }
    }
    if scanned == 0 {
        return Err("No readable Android packages".into());
    }
    for (from, permission) in requests {
        if let Some(&to) = declared.get(permission)
            && to != from
            && to != "android"
        {
            edges.insert((from, to, "requestedPermission", permission));
        }
    }
    let items:Vec<_>=edges.into_iter().map(|(from,to,kind,evidence)|json!({"from":from,"to":to,"kind":kind,"evidence":evidence})).collect();
    Ok(json!({"scanned":scanned,"items":items}))
}
#[test]
fn filters_profiles_and_keeps_evidence() {
    let rows = ["a", "b"]
        .into_iter()
        .map(|s| (s.into(), Status::Enabled))
        .collect();
    let v=parse("  Package [a] (1):\n    requested permissions:\n      test.permission\n    queriesPackages=[b, hidden]\n    usesLibraries:\n      shared\n  Package [b] (2):\n    declared permissions:\n      test.permission: prot=signature\nHidden system packages:\n  Package [a] (1):"," shared ->  (apk) b",&rows).unwrap();
    assert_eq!(v["scanned"], 2);
    assert_eq!(v["items"].as_array().unwrap().len(), 3);
}
