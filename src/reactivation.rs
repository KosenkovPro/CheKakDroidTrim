//! Rolling device-local comparison, independent of user-created snapshots.
use super::*;
use serde::Serialize;
use std::collections::BTreeMap;

#[derive(Serialize, Deserialize)]
struct Baseline {
    generation: u32,
    build: Option<String>,
    at: u64,
    inactive: Rows,
}
#[derive(Serialize, Deserialize)]
struct Change {
    package: String,
    before: Status,
}
#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Event {
    id: String,
    profile: u32,
    generation: u32,
    from: Option<String>,
    to: Option<String>,
    from_at: u64,
    at: u64,
    changes: Vec<Change>,
    acknowledged: bool,
}
#[derive(Serialize, Deserialize)]
struct Watch {
    device: String,
    baselines: BTreeMap<u32, Baseline>,
    events: Vec<Event>,
    dropped: u64,
}
const MAX_EVENTS: usize = 100;
const MAX_SIZE: usize = 16 * 1024 * 1024;
fn path_for(dir: &Path, s: &str) -> PathBuf {
    dir.join(format!("reactivation-{}.json", hash(s.as_bytes())))
}
fn load(dir: &Path, s: &str) -> R<Watch> {
    if s.is_empty() {
        return Err("Device required".into());
    }
    let path = path_for(dir, s);
    let device = hash(s.as_bytes());
    if !path.try_exists().map_err(err)? {
        return Ok(Watch {
            device,
            baselines: BTreeMap::new(),
            events: vec![],
            dropped: 0,
        });
    }
    let meta = fs::symlink_metadata(&path).map_err(err)?;
    if !meta.is_file() || meta.len() > MAX_SIZE as u64 {
        return Err("Invalid reactivation history".into());
    }
    let state: Watch = serde_json::from_slice(&fs::read(path).map_err(err)?).map_err(err)?;
    if state.device != device || state.events.len() > MAX_EVENTS {
        return Err("Reactivation history mismatch".into());
    }
    Ok(state)
}
fn save_watch(dir: &Path, s: &str, state: &Watch) -> R<()> {
    let data = serde_json::to_vec(state).map_err(err)?;
    if data.len() > MAX_SIZE {
        return Err("Reactivation history exceeds limit".into());
    }
    save(&path_for(dir, s), &data)
}
pub(super) fn generations(text: &str) -> R<BTreeMap<u32, u32>> {
    let mut ids = BTreeMap::new();
    for line in text.lines() {
        let Some((id, body)) = line
            .trim()
            .strip_prefix("UserInfo{")
            .and_then(|v| v.split_once(':'))
        else {
            continue;
        };
        let Some((_, tail)) = body.rsplit_once('}') else {
            continue;
        };
        let Some(serial) = tail
            .split_whitespace()
            .find_map(|x| x.strip_prefix("serialNo="))
        else {
            continue;
        };
        if ids
            .insert(id.parse().map_err(err)?, serial.parse().map_err(err)?)
            .is_some()
        {
            return Err("Duplicate profile".into());
        }
    }
    if ids.is_empty() {
        return Err("Missing profile serial numbers".into());
    }
    Ok(ids)
}
impl Watch {
    fn unread(&self) -> usize {
        self.events.iter().filter(|e| !e.acknowledged).count()
    }
    fn update(&mut self, d: &Scan, ids: &BTreeMap<u32, u32>, at: u64) -> Value {
        let build = d
            .props
            .get("ro.build.fingerprint")
            .filter(|b| !matches!(b.as_str(), "" | "?" | "unknown"))
            .cloned();
        let mut skipped = vec![];
        let mut initialized = vec![];
        let mut compared = vec![];
        let mut added = 0;
        let mut reactivated = 0;
        for u in &d.users {
            let Some((id, generation)) = u.id.and_then(|id| ids.get(&id).map(|g| (id, *g))) else {
                skipped.push(u.id);
                continue;
            };
            if !u.issues.is_empty()
                || u.rows.is_empty()
                || u.rows.values().any(|v| *v == Status::Unknown)
            {
                skipped.push(u.id);
                continue;
            }
            let inactive = u
                .rows
                .iter()
                .filter(|(_, v)| matches!(v, Status::Disabled | Status::Uninstalled))
                .map(|(p, v)| (p.clone(), *v))
                .collect();
            let next = Baseline {
                generation,
                build: build.clone(),
                at,
                inactive,
            };
            let Some(previous) = self
                .baselines
                .insert(id, next)
                .filter(|b| b.generation == generation)
            else {
                initialized.push(id);
                continue;
            };
            compared.push(id);
            let changes = previous
                .inactive
                .into_iter()
                .filter(|(p, v)| {
                    matches!(v, Status::Disabled | Status::Uninstalled)
                        && u.rows.get(p) == Some(&Status::Enabled)
                })
                .map(|(package, before)| Change { package, before })
                .collect::<Vec<_>>();
            let changed = previous
                .build
                .as_ref()
                .zip(build.as_ref())
                .is_some_and(|(a, b)| a != b);
            if !changed && changes.is_empty() {
                continue;
            }
            added += 1;
            reactivated += changes.len();
            let key = hash(
                json!([
                    self.device,
                    id,
                    generation,
                    at,
                    previous.at,
                    previous.build,
                    build,
                    changes
                ])
                .to_string()
                .as_bytes(),
            );
            self.events.insert(
                0,
                Event {
                    id: key,
                    profile: id,
                    generation,
                    from: previous.build,
                    to: build.clone(),
                    from_at: previous.at,
                    at,
                    changes,
                    acknowledged: false,
                },
            );
            if self.events.len() > MAX_EVENTS {
                self.events.pop();
                self.dropped += 1;
            }
        }
        // Only retire a profile when both Android sources agree it is absent.
        if !d.users.is_empty()
            && d.users.iter().all(|u| u.id.is_some())
            && !d.issues.iter().any(|e| e.starts_with("pm list users"))
        {
            self.baselines
                .retain(|id, _| ids.contains_key(id) || d.users.iter().any(|u| u.id == Some(*id)));
        }
        json!({"initialized":initialized,"compared":compared,"skipped":skipped,"added":added,"reactivated":reactivated,"unread":self.unread()})
    }
}
pub fn observe(t: &mut impl Transport, dir: &Path, d: &Scan) -> R<Value> {
    let s = &d.serial;
    let ids = generations(&shell(t, s, "dumpsys user | grep 'UserInfo.*serialNo='")?)?;
    let mut state = load(dir, s)?;
    let result = state.update(d, &ids, now() as u64);
    if stopped() {
        return Err("cancelled".into());
    }
    save_watch(dir, s, &state)?;
    Ok(result)
}
pub fn history(dir: &Path, s: &str, acknowledge: Option<&str>) -> R<Value> {
    let _lease = if acknowledge.is_some() {
        Some(acquire_device(dir)?)
    } else {
        None
    };
    let mut state = load(dir, s)?;
    if let Some(id) = acknowledge {
        let event = state
            .events
            .iter_mut()
            .find(|e| e.id == id)
            .ok_or("Unknown reactivation event")?;
        event.acknowledged = true;
        save_watch(dir, s, &state)?;
    }
    Ok(
        json!({"mode":"reactivation_history","events":state.events,"unread":state.unread(),"dropped":state.dropped}),
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    fn scan_fixture(build: &str, state: Status) -> Scan {
        let mut d = Scan {
            serial: "emulator-test".into(),
            ..Default::default()
        };
        d.props.insert("ro.build.fingerprint".into(), build.into());
        for id in [0, 10] {
            let mut user = Profile {
                id: Some(id),
                ..Default::default()
            };
            user.rows.insert("demo.app".into(), state);
            d.users.push(user);
        }
        d
    }
    #[test]
    fn profile_identity_and_partial_inventory() {
        let dir = tempfile::tempdir().unwrap();
        let mut state = load(dir.path(), "emulator-test").unwrap();
        let ids=generations("UserInfo{0:null:4c13} serialNo=0 isPrimary=true\n  UserInfo{10:A:B:400} serialNo=42 isPrimary=false").unwrap();
        assert_eq!(ids[&10], 42);
        assert!(generations("UserInfo{0:null:13}").is_err());
        assert!(generations("UserInfo{0:a:13} serialNo=1\nUserInfo{0:b:13} serialNo=2").is_err());
        let before = scan_fixture("old", Status::Disabled);
        assert_eq!(
            state.update(&before, &ids, 1)["initialized"],
            json!([0, 10])
        );
        let mut next = scan_fixture("new", Status::Enabled);
        next.users[1].issues.push("denied".into());
        let partial = state.update(&next, &ids, 2);
        assert_eq!(partial["skipped"], json!([10]));
        assert_eq!(partial["reactivated"], 1);
        assert_eq!(state.events[0].profile, 0);
        assert_eq!(state.events[0].from.as_deref(), Some("old"));
        next.users[1].issues.clear();
        let recovered = state.update(&next, &ids, 3);
        assert_eq!(recovered["reactivated"], 1);
        assert_eq!(state.events[0].profile, 10);
        assert_eq!(state.events[0].from_at, 1);
        assert_eq!(state.update(&next, &ids, 4)["added"], 0);
        state.update(&before, &ids, 5);
        let new_ids = BTreeMap::from([(0, 0), (10, 43)]);
        let replaced = state.update(&next, &new_ids, 6);
        assert_eq!(replaced["initialized"], json!([10]));
        assert_eq!(replaced["reactivated"], 1);
        assert_eq!(state.events[0].profile, 0);
    }
    #[test]
    fn persists_firmware_changes_without_package_changes_and_bounds_retention() {
        let dir = tempfile::tempdir().unwrap();
        let s = "emulator-test";
        let mut state = load(dir.path(), s).unwrap();
        let ids = BTreeMap::from([(0, 0)]);
        for n in 0..103 {
            let d = scan_fixture(&format!("simulated-{n}"), Status::Enabled);
            state.update(&d, &ids, n);
        }
        assert_eq!(state.events.len(), 100);
        assert_eq!(state.dropped, 2);
        assert!(state.events[0].changes.is_empty());
        save_watch(dir.path(), s, &state).unwrap();
        let id = &state.events[0].id;
        for _ in 0..2 {
            assert_eq!(history(dir.path(), s, Some(id)).unwrap()["unread"], 99);
        }
        assert!(history(dir.path(), s, Some("unknown")).is_err());
        assert_eq!(history(dir.path(), "other", None).unwrap()["unread"], 0);
        fs::write(path_for(dir.path(), s), b"broken").unwrap();
        assert!(history(dir.path(), s, None).is_err());
    }
    #[test]
    fn unavailable_or_unknown_states_never_imply_activation() {
        let dir = tempfile::tempdir().unwrap();
        let mut state = load(dir.path(), "emulator-test").unwrap();
        let ids = BTreeMap::from([(0, 0), (10, 10)]);
        let mut d = scan_fixture("unknown", Status::Uninstalled);
        state.update(&d, &ids, 1);
        d = scan_fixture("unknown", Status::Unknown);
        assert_eq!(state.update(&d, &ids, 2)["skipped"], json!([0, 10]));
        d = scan_fixture("unknown", Status::Enabled);
        assert_eq!(state.update(&d, &ids, 3)["reactivated"], 2);
        assert!(state.events[0].from.is_none() && state.events[0].to.is_none());
        assert_eq!(state.events[0].changes[0].before, Status::Uninstalled);
    }
}
