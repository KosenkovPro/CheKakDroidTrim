use super::*;
use serde_json::{Value, json};
#[derive(Deserialize)]
struct Snapshot {
    device_id: String,
    users: Vec<User>,
    schema: Option<u32>,
}
#[derive(Deserialize)]
struct User {
    id: u32,
    packages: Vec<Package>,
}
#[derive(Deserialize)]
struct Package {
    name: String,
    state: Status,
}
pub fn snapshot(d: &Scan, time: u128) -> Value {
    json!({"schema":1,"device_id":d.serial,"utc_ms":time,"props":d.props,"sdk":d.sdk,"type":"system","users":d.users.iter().filter(|u|u.id.is_some()).map(|u|json!({"id":u.id,"issues":u.issues,"packages":u.rows.iter().map(|(name,state)|json!({"name":name,"state":state})).collect::<Vec<_>>()})).collect::<Vec<_>>()})
}
pub fn validate(v: &Value) -> R<()> {
    let snap: Snapshot = serde_json::from_value(v.clone()).map_err(|e| e.to_string())?;
    if snap.schema.is_some_and(|x| x != 1) || snap.device_id.is_empty() || snap.users.is_empty() {
        return Err("schema".into());
    }
    let mut users = BTreeSet::new();
    for u in snap.users {
        let mut seen = BTreeSet::new();
        if !users.insert(u.id)
            || u.packages
                .iter()
                .any(|p| !valid(&p.name) || !seen.insert(&p.name))
        {
            return Err("duplicate / invalid".into());
        }
        for p in u.packages {
            if snap.schema.is_none() && p.state == Status::Unknown {
                return Err("state".into());
            }
        }
    }
    Ok(())
}
pub fn catalog(raw: &[u8]) -> R<Value> {
    let mut data = BTreeMap::new();
    let mut rejected = vec![];
    let mut conflicts = BTreeSet::new();
    let mut merged = 0;
    let mut insert = |id: String, v: Value| -> R<()> {
        if !valid(&id)
            || !v.is_object()
            || ![
                "list",
                "description",
                "removal",
                "neededBy",
                "dependencies",
                "labels",
            ]
            .iter()
            .any(|k| v.get(k).is_some())
            || ["labels", "neededBy", "dependencies"]
                .iter()
                .any(|k| v.get(k).is_some_and(|x| !x.is_array() && !x.is_null()))
            || ["list", "removal"]
                .iter()
                .any(|k| v.get(k).is_some_and(|x| !x.is_string() && !x.is_null()))
        {
            rejected.push(id)
        } else if !conflicts.contains(&id) {
            if let Some(previous) = data.get(&id) {
                if previous == &v {
                    merged += 1
                } else {
                    data.remove(&id);
                    conflicts.insert(id.clone());
                    rejected.push(id)
                }
            } else {
                data.insert(id, v);
            }
        }
        Ok(())
    };
    let raw = raw.strip_prefix(&[239, 187, 191]).unwrap_or(raw);
    let format = if raw.iter().find(|x| !x.is_ascii_whitespace()) == Some(&b'[') {
        for v in serde_json::from_slice::<Vec<Value>>(raw).map_err(|e| e.to_string())? {
            insert(v["id"].as_str().unwrap_or_default().into(), v)?
        }
        "UAD"
    } else {
        use serde::de::{Deserializer, MapAccess, Visitor};
        struct Pairs;
        impl<'de> Visitor<'de> for Pairs {
            type Value = Vec<(String, Value)>;
            fn expecting(&self, f: &mut std::fmt::Formatter) -> std::fmt::Result {
                write!(f, "catalog")
            }
            fn visit_map<M: MapAccess<'de>>(self, mut map: M) -> Result<Self::Value, M::Error> {
                let mut a = vec![];
                while let Some(entry) = map.next_entry()? {
                    a.push(entry)
                }
                Ok(a)
            }
        }
        let mut de = serde_json::Deserializer::from_slice(raw);
        for (k, v) in de.deserialize_map(Pairs).map_err(|e| e.to_string())? {
            insert(k, v)?
        }
        de.end().map_err(|e| e.to_string())?;
        "NG"
    };
    if data.is_empty() {
        return Err("empty catalog".into());
    }
    Ok(
        json!({"data":data,"rejected":rejected,"format":format,"conflicts":conflicts,"merged":merged}),
    )
}
#[test]
fn formats() {
    assert!(catalog(br#"[{"id":"a","list":"Pending"}]"#).is_ok());
    assert!(catalog(br#"{"a":{"removal":"Expert"}}"#).is_ok());
    assert!(catalog(br#"{"a":{"list":"X"},"a":{"list":"Y"}}"#).is_err());
    let mixed=catalog(br#"{"a":{"list":"X"},"a":{"list":"Y"},"a":{"list":"X"},"b":{"list":"X"},"b":{"list":"X"}}"#).unwrap();
    assert_eq!(mixed["conflicts"], json!(["a"]));
    assert_eq!(mixed["merged"], 1);
    assert!(mixed["data"].get("a").is_none());
    let v = json!({"device_id":"TEST-A","users":[{"id":10,"packages":[{"name":"org.example.demo","state":"Disabled"}]}]});
    assert!(validate(&v).is_ok());
    assert!(catalog(v.to_string().as_bytes()).is_err())
}
