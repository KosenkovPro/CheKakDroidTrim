//! Resolve a precise subset from a saved inventory or a verified batch.
use super::*;
use std::collections::{BTreeMap, BTreeSet};

#[derive(Deserialize, serde::Serialize)]
pub struct Request {
    pub serial: String,
    pub user: u32,
    pub packages: Vec<String>,
    pub snapshot: Option<String>,
    pub batch: Option<String>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Confirmation {
    pub request: Request,
    pub digest: String,
}

#[derive(Deserialize)]
#[serde(untagged, deny_unknown_fields)]
pub enum Approval {
    Single(Confirmation),
    Batch { profiles: Vec<Confirmation> },
    Snapshot { full: FullSnapshot },
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct FullSnapshot {
    id: Option<String>,
    external: Option<String>,
    digest: String,
}

pub fn snapshot_source(v: &Value) -> R<Value> {
    validate(v)?;
    let mut generations = BTreeMap::new();
    for profile in v["users"].as_array().ok_or("Missing profiles")? {
        let id = profile["id"].as_u64().ok_or("Invalid user")? as u32;
        if let Ok(n) = recovery::saved_generation(v, id) {
            generations.insert(id, n);
        }
    }
    // Keep the original integer precision when returning an external file via WebView.
    let raw = v.to_string();
    Ok(json!({"digest":hash(raw.as_bytes()), "raw":raw, "generations":generations}))
}

impl FullSnapshot {
    fn recheck(&self, dir: &Path, d: &Scan, goals: &[Goal]) -> R<BTreeMap<u32, u32>> {
        let v = match (&self.id, &self.external) {
            (Some(id), None) => load_snapshot(dir, &d.serial, id)?,
            (None, Some(raw)) => serde_json::from_str(raw).map_err(err)?,
            _ => return Err("Choose exactly one snapshot".into()),
        };
        validate(&v)?;
        if goals.is_empty()
            || v["device_id"] != d.serial
            || hash(v.to_string().as_bytes()) != self.digest
        {
            return Err("Snapshot changed since confirmation".into());
        }
        let mut generations = BTreeMap::new();
        let mut remaining = goals.iter();
        for src in v["users"].as_array().ok_or("Missing profiles")? {
            let id = src["id"].as_u64().ok_or("Invalid user")? as u32;
            let Some(u) = d
                .users
                .iter()
                .find(|u| u.id == Some(id) && u.issues.is_empty())
            else {
                continue;
            };
            if src.get("issues").is_some_and(|issues| issues != &json!([])) {
                continue;
            }
            for package in src["packages"].as_array().ok_or("Missing packages")? {
                let name = package["name"].as_str().ok_or("Invalid package")?;
                let Some(&from) = u.rows.get(name) else {
                    continue;
                };
                let to: Status = serde_json::from_value(package["state"].clone()).map_err(err)?;
                if from == to {
                    continue;
                }
                let g = remaining.next().ok_or("Missing snapshot target")?;
                if g.user != id
                    || g.package != name
                    || g.from != from
                    || g.to != to
                    || g.stop
                    || g.clear
                    || [from, to].contains(&Status::Unknown)
                {
                    return Err("Snapshot targets changed since confirmation".into());
                }
                if let std::collections::btree_map::Entry::Vacant(slot) = generations.entry(id) {
                    slot.insert(recovery::saved_generation(&v, id)?);
                }
            }
        }
        if remaining.next().is_some() {
            return Err("Unexpected snapshot target".into());
        }
        Ok(generations)
    }
}

impl Approval {
    pub fn recheck(&self, dir: &Path, d: &Scan, goals: &[Goal]) -> R<BTreeMap<u32, u32>> {
        let profiles = match self {
            Self::Snapshot { full } => return full.recheck(dir, d, goals),
            Self::Single(one) => {
                return Ok([(one.request.user, recheck(dir, d, one, goals)?)].into());
            }
            Self::Batch { profiles } => profiles,
        };
        let batch = profiles
            .first()
            .and_then(|c| c.request.batch.as_ref())
            .ok_or("Missing rollback batch")?;
        let mut users = BTreeMap::new();
        let mut remaining = goals;
        // Every profile must still match before the first device write.
        for confirmation in profiles {
            let r = &confirmation.request;
            if r.batch.as_ref() != Some(batch) || users.contains_key(&r.user) {
                return Err("Mixed or duplicate rollback profiles".into());
            }
            let (part, rest) = remaining
                .split_at_checked(r.packages.len())
                .ok_or("Missing rollback targets")?;
            users.insert(r.user, recheck(dir, d, confirmation, part)?);
            remaining = rest;
        }
        if !remaining.is_empty() {
            return Err("Unexpected rollback targets".into());
        }
        Ok(users)
    }
}

pub fn history(dir: &Path, serial: &str) -> Vec<Value> {
    fs::read_to_string(dir.join("logs/history.jsonl"))
        .unwrap_or_default()
        .lines()
        .rev()
        .filter(|l| l.contains("\"batch\""))
        .filter_map(|l| serde_json::from_str::<Value>(l).ok())
        .filter(|v| v["serial"] == serial && v["entry"]["batch"].is_number())
        .take(10000)
        .collect()
}

fn source(dir: &Path, r: &Request) -> R<(String, BTreeMap<String, Goal>)> {
    let mut verified = BTreeMap::new();
    match (&r.snapshot, &r.batch) {
        (Some(id), None) if !id.is_empty() => Ok((id.clone(), verified)),
        (None, Some(batch)) if !batch.is_empty() => {
            let batch = batch
                .parse::<u64>()
                .ok()
                .filter(|n| n.to_string() == *batch)
                .ok_or("Invalid batch ID")?;
            let mut point = None;
            for row in history(dir, &r.serial) {
                let entry = &row["entry"];
                if entry["batch"] != batch {
                    continue;
                }
                if let Some(id) = entry["point"].as_str() {
                    if point.replace(id.to_owned()).is_some() {
                        return Err("Ambiguous batch".into());
                    }
                } else if entry["goal"]["user"] == r.user && entry["result"]["Ok"].is_string() {
                    let g: Goal = serde_json::from_value(entry["goal"].clone()).map_err(err)?;
                    if json!(g.to) != entry["result"]["Ok"]
                        || verified.insert(g.package.clone(), g).is_some()
                    {
                        return Err("Inconsistent batch".into());
                    }
                }
            }
            Ok((point.ok_or("Batch missing")?, verified))
        }
        _ => Err("Choose exactly one snapshot or batch".into()),
    }
}

pub fn resolve(dir: &Path, d: &Scan, r: &Request) -> R<Value> {
    if d.serial != r.serial || r.serial.is_empty() {
        return Err("Device mismatch".into());
    }
    let u = d
        .users
        .iter()
        .find(|u| u.id == Some(r.user) && u.issues.is_empty())
        .ok_or("Incomplete current profile")?;
    let mut unique = BTreeSet::new();
    if r.packages.is_empty() || r.packages.iter().any(|p| !valid(p) || !unique.insert(p)) {
        return Err("Empty, duplicate or invalid selection".into());
    }
    let (id, verified) = source(dir, r)?;
    let v = load_snapshot(dir, &d.serial, &id)?;
    let old = v["users"]
        .as_array()
        .ok_or("Invalid snapshot")?
        .iter()
        .find(|x| x["id"] == r.user)
        .ok_or("Profile missing in snapshot")?;
    if old
        .get("issues")
        .is_some_and(|x| !x.as_array().is_some_and(Vec::is_empty))
    {
        return Err("Incomplete saved profile".into());
    }
    let states = old["packages"]
        .as_array()
        .ok_or("Snapshot packages")?
        .iter()
        .filter_map(|x| Some((x["name"].as_str()?, &x["state"])))
        .collect::<BTreeMap<_, _>>();
    let mut goals = vec![];
    let mut unchanged = vec![];
    for p in &r.packages {
        if stopped() {
            return Err("cancelled".into());
        }
        let from = *u
            .rows
            .get(p)
            .ok_or_else(|| format!("Missing in profile: {p}"))?;
        let to: Status = serde_json::from_value(
            (*states
                .get(p.as_str())
                .ok_or_else(|| format!("Missing in snapshot: {p}"))?)
            .clone(),
        )
        .map_err(err)?;
        if [from, to].contains(&Status::Unknown) {
            return Err(format!("Unknown state: {p}"));
        }
        if r.batch.is_some() {
            let g = verified
                .get(p)
                .ok_or_else(|| format!("Not verified in batch: {p}"))?;
            if g.from != to || g.to != from {
                return Err(format!("Batch state changed: {p}"));
            }
        }
        if from == to {
            unchanged.push(p);
            continue;
        }
        goals.push(Goal {
            user: r.user,
            package: p.clone(),
            from,
            to,
            stop: false,
            clear: false,
        });
    }
    let current = d.props.get("ro.build.fingerprint");
    let build = v["props"]["ro.build.fingerprint"].as_str();
    let same_build = build.is_some_and(|b| {
        !matches!(b, "" | "?" | "unknown") && current.map(String::as_str) == Some(b)
    });
    let digest = hash(json!([r, v, current, goals]).to_string().as_bytes());
    Ok(
        json!({"snapshot":id,"batch":r.batch,"profile":r.user,"profileGeneration":recovery::saved_generation(&v,r.user).ok(),"sameBuild":same_build,"goals":goals,"unchanged":unchanged,"digest":digest}),
    )
}

fn recheck(dir: &Path, d: &Scan, confirmation: &Confirmation, goals: &[Goal]) -> R<u32> {
    let live = resolve(dir, d, &confirmation.request)?;
    if goals.is_empty() || live["digest"] != confirmation.digest || live["goals"] != json!(goals) {
        return Err("Restore plan changed since confirmation".into());
    }
    live["profileGeneration"]
        .as_u64()
        .map(|n| n as u32)
        .ok_or_else(|| "Snapshot lacks profile identity".into())
}

#[cfg(test)]
mod tests {
    use super::*;
    use Status::{Disabled, Enabled, Unknown};
    fn setup() -> (tempfile::TempDir, Scan, Request) {
        let dir = tempfile::tempdir().unwrap();
        fs::create_dir(dir.path().join("logs")).unwrap();
        let mut d = Scan {
            serial: "emulator-test".into(),
            ..Default::default()
        };
        d.props.insert("ro.build.fingerprint".into(), "lab".into());
        for id in [0, 10] {
            d.users.push(Profile {
                id: Some(id),
                rows: BTreeMap::from([
                    ("app.one".into(), Enabled),
                    ("app.two".into(), Enabled),
                    ("app.three".into(), Disabled),
                ]),
                ..Default::default()
            });
        }
        let path = backup(
            dir.path(),
            &d,
            json!({"profileGenerations":{"0":0,"10":42}}),
        )
        .unwrap();
        for u in &mut d.users {
            u.rows.insert("app.one".into(), Disabled);
            u.rows.insert("app.two".into(), Disabled);
        }
        let r = Request {
            serial: d.serial.clone(),
            user: 10,
            packages: vec!["app.one".into(), "app.three".into()],
            snapshot: Some(
                Path::new(&path)
                    .file_name()
                    .unwrap()
                    .to_str()
                    .unwrap()
                    .to_owned(),
            ),
            batch: None,
        };
        (dir, d, r)
    }
    #[test]
    fn external_snapshot_requires_exact_full_diff() {
        let (dir, d, r) = setup();
        let v = load_snapshot(dir.path(), &d.serial, r.snapshot.as_ref().unwrap()).unwrap();
        let source = snapshot_source(&v).unwrap();
        let full = json!({"external":source["raw"],"digest":source["digest"]});
        let check = |source: Value, goals: &[Goal]| {
            serde_json::from_value::<Approval>(json!({"full":source}))
                .unwrap()
                .recheck(dir.path(), &d, goals)
        };
        let mut goals = vec![];
        for user in [0, 10] {
            for package in ["app.one", "app.two"] {
                goals.push(Goal {
                    user,
                    package: package.into(),
                    from: Disabled,
                    to: Enabled,
                    stop: false,
                    clear: false,
                });
            }
        }
        assert_eq!(
            check(full.clone(), &goals).unwrap(),
            BTreeMap::from([(0, 0), (10, 42)])
        );
        assert!(check(full.clone(), &goals[..3]).is_err());
        assert!(check(full.clone(), &goals[1..]).is_err());
        goals[0].clear = true;
        assert!(check(full.clone(), &goals).is_err());
        goals[0].clear = false;
        let mut ambiguous = full.clone();
        ambiguous["id"] = json!(r.snapshot);
        assert!(check(ambiguous, &goals).is_err());
        goals.push(Goal {
            user: 0,
            package: "app.three".into(),
            from: Disabled,
            to: Enabled,
            stop: false,
            clear: false,
        });
        assert!(check(full, &goals).is_err());
    }

    #[test]
    fn exact_subset_and_recheck() {
        let (dir, mut d, r) = setup();
        let v = resolve(dir.path(), &d, &r).unwrap();
        assert_eq!(v["sameBuild"], true);
        assert_eq!(v["unchanged"], json!(["app.three"]));
        assert_eq!(
            v["goals"],
            json!([{"user":10,"package":"app.one","from":"Disabled","to":"Enabled","stop":false,"clear":false}])
        );
        let c = Confirmation {
            request: r,
            digest: v["digest"].as_str().unwrap().into(),
        };
        let mut goals: Vec<Goal> = serde_json::from_value(v["goals"].clone()).unwrap();
        recheck(dir.path(), &d, &c, &goals).unwrap();
        goals[0].clear = true;
        assert!(recheck(dir.path(), &d, &c, &goals).is_err());
        goals[0].clear = false;
        d.users[1].rows.insert("app.three".into(), Enabled);
        assert!(recheck(dir.path(), &d, &c, &goals).is_err());
        d.users[1].rows.insert("app.three".into(), Disabled);
        d.props.clear();
        assert_eq!(
            resolve(dir.path(), &d, &c.request).unwrap()["sameBuild"],
            false
        );
        assert!(recheck(dir.path(), &d, &c, &goals).is_err());
    }
    #[test]
    fn reject_incomplete_or_ambiguous_targets() {
        let (dir, mut d, mut r) = setup();
        for ids in [
            vec![],
            vec!["app.one", "app.one"],
            vec!["missing"],
            vec!["../bad"],
        ] {
            r.packages = ids.into_iter().map(String::from).collect();
            assert!(resolve(dir.path(), &d, &r).is_err());
        }
        r.packages = vec!["app.one".into()];
        r.batch = Some("12".into());
        assert!(resolve(dir.path(), &d, &r).is_err());
        r.batch = None;
        d.users[1].rows.insert("app.one".into(), Unknown);
        assert!(resolve(dir.path(), &d, &r).is_err());
        d.users[1].rows.insert("app.one".into(), Disabled);
        d.users[1].issues.push("denied".into());
        assert!(resolve(dir.path(), &d, &r).is_err());
        let path = backup(dir.path(), &d, Value::Null).unwrap();
        r.snapshot = Some(
            Path::new(&path)
                .file_name()
                .unwrap()
                .to_str()
                .unwrap()
                .into(),
        );
        d.users[1].issues.clear();
        assert_eq!(
            resolve(dir.path(), &d, &r).unwrap_err(),
            "Incomplete saved profile"
        );
        r.serial = "other".into();
        assert_eq!(resolve(dir.path(), &d, &r).unwrap_err(), "Device mismatch");
    }
    #[test]
    fn rollback_binds_each_profile_to_the_same_verified_batch() {
        let (dir, mut d, mut request) = setup();
        let dir = dir.path();
        let point = request.snapshot.take();
        log(
            dir,
            &json!({"serial":d.serial,"entry":{"batch":42,"point":point}}),
        )
        .unwrap();
        request.batch = Some("42".into());
        request.packages = vec!["app.one".into()];
        let mut profiles = vec![];
        let mut goals: Vec<Goal> = vec![];
        for user in [0, 10] {
            request.user = user;
            let entry = json!({"batch":42, "goal":{"package":"app.one","user":user,
                "from":"Enabled","to":"Disabled","stop":false,"clear":false},
                "result":{"Ok":"Disabled"}});
            log(dir, &json!({"serial":d.serial,"entry":entry})).unwrap();
            let plan = resolve(dir, &d, &request).unwrap();
            profiles.push(json!({"request":request,"digest":plan["digest"]}));
            goals.push(serde_json::from_value(plan["goals"][0].clone()).unwrap());
        }
        let check = |v: Value, targets: &[Goal]| {
            serde_json::from_value::<Approval>(v)
                .unwrap()
                .recheck(dir, &d, targets)
        };
        let all = json!({"profiles":profiles});
        check(all.clone(), &goals).unwrap();
        check(profiles[1].clone(), &goals[1..]).unwrap();
        assert!(check(json!({"profiles":[]}), &goals).is_err());
        assert!(check(json!({"profiles":[profiles[0]]}), &goals).is_err());
        assert!(check(all.clone(), &goals[..1]).is_err());
        assert!(check(json!({"profiles":[profiles[0],profiles[0]]}), &goals).is_err());
        let mut mixed = all.clone();
        mixed["profiles"][1]["request"]["batch"] = json!("43");
        assert!(check(mixed, &goals).is_err());
        let mut stale = all.clone();
        stale["profiles"][1]["digest"] = json!("stale");
        assert!(check(stale, &goals).is_err());
        goals.reverse();
        assert!(check(all.clone(), &goals).is_err());
        goals.reverse();
        d.users[1].rows.insert("app.one".into(), Enabled);
        assert!(
            serde_json::from_value::<Approval>(all)
                .unwrap()
                .recheck(dir, &d, &goals)
                .is_err()
        );
    }

    #[test]
    fn batch_requires_verified_result_and_original_state() {
        let (dir, mut d, mut r) = setup();
        let record =
            |entry: Value| log(dir.path(), &json!({"serial":d.serial,"entry":entry})).unwrap();
        record(json!({"point":r.snapshot.take(),"batch":123}));
        for (user, p, ok) in [
            (0, "app.two", true),
            (10, "app.one", true),
            (10, "app.two", false),
        ] {
            let goal = Goal {
                user,
                package: p.into(),
                from: Enabled,
                to: Disabled,
                stop: false,
                clear: false,
            };
            let result = if ok {
                json!({"Ok":"Disabled"})
            } else {
                json!({"Err":"denied"})
            };
            record(json!({"batch":123,"goal":goal,"result":result}));
        }
        r.batch = Some("123".into());
        r.packages = vec!["app.one".into()];
        let v = resolve(dir.path(), &d, &r).unwrap();
        assert_eq!(v["goals"][0]["to"], "Enabled");
        r.packages.push("app.two".into());
        assert!(
            resolve(dir.path(), &d, &r)
                .unwrap_err()
                .contains("Not verified")
        );
        r.packages.pop();
        d.users[1].rows.insert("app.one".into(), Enabled);
        assert!(
            resolve(dir.path(), &d, &r)
                .unwrap_err()
                .contains("state changed")
        );
    }
}
