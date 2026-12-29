//! Read-only relationships reported by PackageManager. Never persist raw dumps.
#[cfg(test)]
use crate::Status;
use crate::{R, Rows, Scan, Transport, shell};
use serde_json::{Value, json};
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
    if let Err(message) = libs {
        result["libraryIssue"] = json!(message);
    }
    Ok(result)
}
fn parse(raw: &str, libraries: &str, rows: &Rows) -> R<Value> {
    // Keep ambiguity explicit, never let dump ordering choose the owner.
    let mut providers = BTreeMap::new();
    let mut conflicts = BTreeSet::new();
    for line in libraries.lines() {
        if let Some((name, provider)) = line.split_once(" ->")
            && let Some(pkg) = provider.trim().strip_prefix("(apk) ")
        {
            let (id, version) = name
                .trim()
                .split_once(" version=")
                .map_or((name.trim(), None), |(n, v)| (n, Some(v)));
            let key = (id, version);
            let owner = pkg.trim();
            if providers.insert(key, owner).is_some_and(|old| old != owner) {
                conflicts.insert(key);
            }
        }
    }
    let mut declared = BTreeMap::new();
    let mut ambiguous_permissions = BTreeSet::new();
    let mut requests = vec![];
    let mut edges = BTreeSet::new();
    let mut external = BTreeSet::new();
    let mut pkg = "";
    let mut section = "";
    let mut scanned = BTreeSet::new();
    let mut shared: BTreeMap<&str, BTreeSet<&str>> = BTreeMap::new();
    for line in raw.lines() {
        if line.starts_with("Hidden system packages:") {
            break;
        }
        if let Some((id, _)) = line
            .strip_prefix("  Package [")
            .and_then(|v| v.split_once(']'))
        {
            pkg = if rows.contains_key(id) {
                scanned.insert(id);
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
            if let Some(target) = section.strip_prefix("overlayTarget=")
                && target != pkg
                && rows.contains_key(target)
            {
                edges.insert((pkg, target, "overlay", "overlayTarget"));
            }
            if let Some(value) = section
                .strip_prefix("sharedUser=SharedUserSetting{")
                .and_then(|v| v.strip_suffix('}'))
                .and_then(|v| v.split_whitespace().last())
                && let Some((name, uid)) = value.rsplit_once('/')
                && !name.is_empty()
                && uid.parse::<u32>().is_ok()
            {
                shared.entry(value).or_default().insert(pkg);
            }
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
                if declared.insert(value, pkg).is_some_and(|old| old != pkg) {
                    ambiguous_permissions.insert(value);
                }
            }
            "requested permissions:" => requests.push((pkg, value)),
            "usesLibraries:" | "usesStaticLibraries:" | "usesOptionalLibraries:" => {
                let version = line.trim().split_once(" version:").map(|(_, v)| v.trim());
                if conflicts.contains(&(value, version)) {
                    continue;
                }
                let Some(&provider) = providers.get(&(value, version)) else {
                    continue;
                };
                if !rows.contains_key(provider) {
                    external.insert((
                        pkg,
                        provider,
                        line.trim(),
                        section == "usesOptionalLibraries:",
                    ));
                    continue;
                }
                if pkg != provider {
                    edges.insert((
                        pkg,
                        provider,
                        if section == "usesOptionalLibraries:" {
                            "optionalLibrary"
                        } else {
                            "library"
                        },
                        line.trim(),
                    ));
                }
            }
            _ => {}
        }
    }
    if scanned.is_empty() {
        return Err("No readable Android packages".into());
    }
    for (from, permission) in requests {
        if !ambiguous_permissions.contains(permission)
            && let Some(&to) = declared.get(permission)
            && to != from
            && to != "android"
        {
            edges.insert((from, to, "requestedPermission", permission));
        }
    }
    let items:Vec<_>=edges.into_iter().map(|(from,to,kind,evidence)|json!({"from":from,"to":to,"kind":kind,"evidence":evidence})).collect();
    let external:Vec<_>=external.into_iter().map(|(from,to,evidence,optional)|json!({"from":from,"to":to,"evidence":evidence,"optional":optional})).collect();
    shared.retain(|_, members| members.len() > 1);
    let issue = (!conflicts.is_empty() || !ambiguous_permissions.is_empty())
        .then_some("Conflicting package declarations");
    Ok(json!({
        "scanned": scanned.len(), "items": items, "sharedUsers": shared,
        "externalLibraries": external, "libraryIssue": issue,
        "conflicts": {
            "libraries": conflicts.into_iter().map(|(name, version)| json!({
                "name": name, "version": version,
            })).collect::<Vec<_>>(),
            "permissions": ambiguous_permissions,
        }
    }))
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

#[test]
fn shared_users_are_profile_scoped_and_counted_once() {
    let rows = ["a", "b"]
        .into_iter()
        .map(|s| (s.into(), Status::Enabled))
        .collect();
    let raw = ["a","b","a","hidden"].map(|p|format!("  Package [{p}] (1):\n    sharedUser=SharedUserSetting{{abc android.uid.system/1000}}\n")).concat();
    let v = parse(&raw, "", &rows).unwrap();
    assert_eq!(v["scanned"], 2);
    assert_eq!(
        v["sharedUsers"]["android.uid.system/1000"],
        json!(["a", "b"])
    );
}

#[test]
fn overlay_and_exact_static_library_version() {
    let rows = ["a", "b"]
        .into_iter()
        .map(|s| (s.into(), Status::Enabled))
        .collect();
    let v=parse("  Package [a] (1):\n    overlayTarget=b\n    usesStaticLibraries:\n      test.lib version:4\n      test.lib version:5\n      test.lib version:6\n    usesLibraries:\n      b", " test.lib version=4 ->  (apk) b\n test.lib version=5 ->  (apk) outside", &rows).unwrap();
    assert_eq!(v["items"].as_array().unwrap().len(), 2);
    assert_eq!(v["externalLibraries"].as_array().unwrap().len(), 1);
    assert_eq!(v["externalLibraries"][0]["evidence"], "test.lib version:5");
}

pub fn authorities(raw: &str, rows: &Rows) -> R<BTreeMap<String, String>> {
    let mut result = BTreeMap::new();
    let mut key = None;
    let mut started = false;
    for line in raw.lines() {
        if line.trim() == "ContentProvider Authorities:" {
            started = true;
            continue;
        }
        if !started {
            continue;
        }
        if !line.starts_with(' ') && !line.trim().is_empty() {
            break;
        }
        if let Some(id) = line
            .trim()
            .strip_prefix('[')
            .and_then(|v| v.strip_suffix("]:"))
        {
            key = Some(id);
        } else if let Some(rest) = line.trim().strip_prefix("Provider{")
            && let Some(id) = key.take()
            && let Some((package, _)) = rest
                .split_whitespace()
                .nth(1)
                .and_then(|s| s.split_once('/'))
            && rows.contains_key(package)
            && let Some(old) = result.insert(id.to_owned(), package.to_owned())
            && old != package
        {
            return Err("Conflicting provider authorities".into());
        }
    }
    if result.is_empty() {
        return Err("Provider authorities unavailable".into());
    }
    Ok(result)
}
#[test]
fn profile_provider_owners() {
    let rows = [("demo".into(), Status::Enabled)].into_iter().collect();
    let raw = "ContentProvider Authorities:\n  [hello]:\n    Provider{123 demo/.Service}\n  [hidden]:\n    Provider{abc other/.Service}";
    let out = authorities(raw, &rows).unwrap();
    assert_eq!(out.len(), 1);
    assert_eq!(out["hello"], "demo");
    assert!(authorities("Permission denied", &rows).is_err());
}

#[test]
fn conflicting_owners_are_never_selected_by_dump_order() {
    let rows = ["client", "one", "two"]
        .map(|p| (p.to_string(), Status::Enabled))
        .into();
    let raw = "  Package [client] (1):\n    requested permissions:\n      access\n    usesLibraries:\n      lib\n  Package [one] (2):\n    declared permissions:\n      access: prot=normal\n  Package [two] (3):\n    declared permissions:\n      access: prot=signature";
    for libs in [
        "lib -> (apk) one\nlib -> (apk) two",
        "lib -> (apk) two\nlib -> (apk) one",
    ] {
        let v = parse(raw, libs, &rows).unwrap();
        assert_eq!(v["items"], json!([]));
        assert_eq!(v["conflicts"]["permissions"], json!(["access"]));
        assert_eq!(v["conflicts"]["libraries"][0]["name"], "lib");
        assert!(v["libraryIssue"].is_string());
    }
}
