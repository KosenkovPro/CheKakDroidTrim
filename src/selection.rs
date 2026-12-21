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
pub struct Confirmation {
    pub request: Request,
    pub digest: String,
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
        json!({"snapshot":id,"batch":r.batch,"profile":r.user,"sameBuild":same_build,"goals":goals,"unchanged":unchanged,"digest":digest}),
    )
}

pub fn recheck(dir: &Path, d: &Scan, confirmation: &Confirmation, goals: &[Goal]) -> R<()> {
    let live = resolve(dir, d, &confirmation.request)?;
    if goals.is_empty() || live["digest"] != confirmation.digest || live["goals"] != json!(goals) {
        return Err("Restore plan changed since confirmation".into());
    }
    Ok(())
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
        let path = backup(dir.path(), &d, Value::Null).unwrap();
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
