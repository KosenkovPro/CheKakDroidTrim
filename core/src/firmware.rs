use crate::{Scan, Transport, shell};
#[cfg(test)]
use crate::R;
use serde_json::{Value, json};

const MARKERS: [(&str, &str); 4] = [
    ("LineageOS", "ro.lineage.version"),
    ("LineageOS", "ro.lineage.build.version"),
    ("crDroid", "ro.crdroid.version"),
    ("crDroid", "ro.crdroid.build.version"),
];

pub fn readable(raw: &str) -> Option<&str> {
    let v = raw.trim();
    (!["", "?", "unknown", "null"]
        .iter()
        .any(|s| v.eq_ignore_ascii_case(s)))
    .then_some(v)
}

pub fn read(t: &mut impl Transport, d: &Scan) -> Value {
    let mut properties = json!({});
    let mut unreadable = vec![];
    let mut systems = std::collections::BTreeSet::new();
    for key in [
        "ro.build.version.security_patch",
        "ro.vendor.build.fingerprint",
        "ro.product.device",
    ]
    .into_iter()
    .chain(MARKERS.map(|(_, key)| key))
    {
        match shell(t, &d.serial, &format!("getprop {key}")) {
            Ok(raw) => {
                let Some(v) = readable(&raw) else {
                    continue;
                };
                properties[key] = json!(v);
                if let Some((name, _)) = MARKERS.iter().find(|(_, k)| *k == key) {
                    systems.insert(*name);
                }
            }
            Err(_) => unreadable.push(key),
        }
    }
    let basis = match systems.len() {
        0 => "unknown",
        1 => "marker",
        _ => "multiple",
    };
    json!({"properties":properties,"candidates":systems,"basis":basis,"unreadable":unreadable})
}

#[cfg(test)]
mod tests {
    use super::*;
    struct Fake(Vec<(&'static str, &'static str)>);
    impl Transport for Fake {
        fn run(&mut self, a: &[&str]) -> R<String> {
            assert_eq!(a[3], "getprop");
            self.0
                .iter()
                .find(|(k, _)| *k == a[4])
                .map(|(_, v)| v.to_string())
                .ok_or_else(|| "denied".into())
        }
    }
    #[test]
    fn distribution_markers_are_independent_of_brand() {
        let mut d = Scan::default();
        d.props.insert("ro.product.brand".into(), "Samsung".into());
        let mut t = Fake(vec![
            ("ro.lineage.version", "?"),
            ("ro.crdroid.version", ""),
        ]);
        let v = read(&mut t, &d);
        assert_eq!(v["basis"], "unknown");
        assert_eq!(v["unreadable"].as_array().unwrap().len(), 5);
        t.0.push(("ro.lineage.build.version", "22.2"));
        let v = read(&mut t, &d);
        assert_eq!(v["basis"], "marker");
        assert_eq!(v["candidates"], json!(["LineageOS"]));
        t.0.push(("ro.crdroid.build.version", "11"));
        let v = read(&mut t, &d);
        assert_eq!(v["basis"], "multiple");
        assert_eq!(v["candidates"], json!(["LineageOS", "crDroid"]));
        assert_eq!(v["properties"]["ro.crdroid.build.version"], "11");
    }
}
