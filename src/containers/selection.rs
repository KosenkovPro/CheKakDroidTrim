//! Conservative preview of initial install delivery. Never pass these files to adb.
use super::*;
use std::collections::BTreeMap;

struct Device {
    sdk: u64,
    languages: BTreeSet<String>,
    features: BTreeMap<String, u64>,
    abis: BTreeSet<String>,
}

pub fn preview(t: &mut impl Transport, serial: &str, report: &Value) -> R<Value> {
    if report["variants"].is_null() {
        return Ok(json!({"status":"unknown","reason":"indexed-apks-required"}));
    }
    if !devices(t)?.contains(&(serial.to_string(), "device".into())) {
        return Err("Device unavailable".into());
    }
    let sdk = shell(t, serial, "getprop ro.build.version.sdk")?
        .parse()
        .map_err(err)?;
    let mut locales = String::new();
    for cmd in [
        "settings get system system_locales",
        "getprop persist.sys.locale",
        "getprop ro.product.locale",
    ] {
        locales = shell(t, serial, cmd)?;
        if !locales.is_empty() && locales != "null" {
            break;
        }
    }
    let languages = locales
        .split(',')
        .filter_map(|s| s.trim().split(['-', '_']).next())
        .filter(|s| matches!(s.len(), 2 | 3))
        .map(str::to_ascii_lowercase)
        .collect();
    let mut features = BTreeMap::new();
    for line in shell(t, serial, "pm list features")?.lines() {
        if let Some(f) = line.strip_prefix("feature:") {
            let (name, version) = f.split_once('=').unwrap_or((f, "0"));
            if let Ok(n) = version.parse() {
                features.insert(name.to_owned(), n);
            }
        }
    }
    let abis = shell(t, serial, "getprop ro.product.cpu.abilist")?
        .split(',')
        .map(String::from)
        .collect();
    let d = Device {
        sdk,
        languages,
        features,
        abis,
    };
    let mut result =
        select(&d, report).unwrap_or_else(|reason| json!({"status":"unknown","reason":reason}));
    result["serial"] = json!(serial);
    result["sdk"] = json!(sdk);
    result["languages"] = json!(d.languages);
    Ok(result)
}

fn sdk_matches(target: &Value, sdk: u64) -> R<bool> {
    let bounds = |key: &str| -> R<Vec<u64>> {
        target[key]
            .as_array()
            .ok_or("unsupported-targeting")?
            .iter()
            .map(|x| x.as_u64().ok_or_else(|| "unknown-sdk".into()))
            .collect()
    };
    let values = bounds("minimum")?;
    let alternatives = bounds("alternatives")?;
    match values.as_slice() {
        [] if alternatives.is_empty() => Ok(true),
        [min] => Ok(*min <= sdk && !alternatives.iter().any(|a| a > min && *a <= sdk)),
        _ => Err("ambiguous-sdk".into()),
    }
}

fn eligible(d: &Device, m: &Value) -> R<bool> {
    if m["instant"] == true || m["delivery"] == "on-demand" || m["delivery"] == "fast-follow" {
        return Ok(false);
    }
    if m["delivery"] != "install-time" || m["typeId"] != 1 || m["knownConditions"] != true {
        return Err("unknown-delivery".into());
    }
    let c = &m["conditions"];
    if !c["sdk"].is_null() && !sdk_matches(&c["sdk"], d.sdk)? {
        return Ok(false);
    }
    for f in c["features"].as_array().ok_or("missing-features")? {
        if d.features.is_empty() {
            return Err("missing-features".into());
        }
        if !d
            .features
            .get(f["name"].as_str().unwrap())
            .is_some_and(|v| *v >= f["version"].as_u64().unwrap())
        {
            return Ok(false);
        }
    }
    if !c["countries"].is_null() || !c["deviceGroups"].is_null() {
        return Err("country-or-device-group".into());
    }
    Ok(true)
}

fn select(d: &Device, r: &Value) -> R<Value> {
    let mut matched = Vec::new();
    for v in r["variants"].as_array().ok_or("missing-variants")? {
        if sdk_matches(&v["targeting"], d.sdk)? {
            matched.push(v)
        }
    }
    let [v] = matched.as_slice() else {
        return Err("no-unique-variant".into());
    };
    let abis = v["verification"]["abis"].as_array().ok_or("missing-abis")?;
    if !abis.is_empty() && !abis.iter().any(|a| d.abis.contains(a.as_str().unwrap())) {
        return Err("abi-mismatch".into());
    }
    let mut included = BTreeSet::new();
    let modules = v["modules"].as_array().unwrap();
    for m in modules {
        if eligible(d, m)? {
            included.insert(m["name"].as_str().unwrap());
        }
    }
    if !included.contains("base") {
        return Err("missing-base".into());
    }
    for m in modules {
        if included.contains(m["name"].as_str().unwrap())
            && m["dependencies"]
                .as_array()
                .unwrap()
                .iter()
                .any(|x| !included.contains(x.as_str().unwrap()))
        {
            return Err("unavailable-dependency".into());
        }
    }
    let mut masters = BTreeSet::new();
    let mut splits = BTreeSet::new();
    let mut required = BTreeSet::new();
    let mut paths = Vec::new();
    for f in r["files"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|f| f["variant"] == v["number"])
    {
        let name = f["module"].as_str().unwrap();
        if !included.contains(name) {
            continue;
        }
        let target = &f["targeting"];
        if !sdk_matches(target, d.sdk)? {
            continue;
        }
        let langs = target["languages"]
            .as_array()
            .ok_or("unsupported-targeting")?;
        if !langs.is_empty() {
            if d.languages.is_empty() {
                return Err("unknown-locale".into());
            }
            if !langs
                .iter()
                .any(|l| d.languages.contains(l.as_str().unwrap()))
            {
                continue;
            }
        } else if (name == "base" && f["split"] == "") || (name != "base" && f["split"] == name) {
            masters.insert(name);
        }
        if let Some(min) = f["minSdk"].as_str()
            && !min.parse::<u64>().is_ok_and(|n| n <= d.sdk)
        {
            return Err("manifest-sdk".into());
        }
        splits.insert(f["split"].as_str().unwrap());
        if let Some(deps) = f["requiresSplits"].as_array() {
            required.extend(deps.iter().filter_map(Value::as_str));
        }
        paths.push(&f["name"]);
    }
    if masters != included {
        return Err("missing-module-master".into());
    }
    if !required.is_subset(&splits) {
        return Err("missing-required-split".into());
    }
    Ok(json!({"status":"preview","variant":v["number"],"modules":included,"paths":paths}))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn feature_versions_and_unresolved_conditions() {
        let d = Device {
            sdk: 36,
            languages: BTreeSet::new(),
            features: [("camera".into(), 2)].into(),
            abis: BTreeSet::new(),
        };
        let mut m = json!({"delivery":"install-time","typeId":1,"knownConditions":true,
            "conditions":{"features":[{"name":"camera","version":2}]}});
        assert!(eligible(&d, &m).unwrap());
        m["conditions"]["features"][0]["version"] = json!(3);
        assert!(!eligible(&d, &m).unwrap());
        m["conditions"]["features"] = json!([]);
        m["conditions"]["deviceGroups"] = json!({"values":["tablet"]});
        assert_eq!(eligible(&d, &m).unwrap_err(), "country-or-device-group");
        m["delivery"] = json!("on-demand");
        assert!(!eligible(&d, &m).unwrap());
        assert!(sdk_matches(&Value::Null, 36).is_err());
        assert!(!sdk_matches(&json!({"minimum":[26],"alternatives":[29,32]}), 29).unwrap());
    }

    #[test]
    #[ignore = "Run docs/build-apk-corpus.py and docs/build-bundle-corpus.py"]
    fn signed_feature_delivery() {
        let tmp = tempfile::tempdir().unwrap();
        let mut r = inspect(
            tmp.path(),
            &[Path::new(env!("CARGO_MANIFEST_DIR")).join("target/apk-corpus/features.apks")],
        )
        .unwrap();
        let mut d = Device {
            sdk: 25,
            languages: ["ru".into(), "fr".into()].into(),
            features: BTreeMap::new(),
            abis: BTreeSet::new(),
        };
        assert!(select(&d, &r).is_err());
        for (sdk, variant, count) in [
            (26, 0, 3),
            (28, 0, 3),
            (29, 1, 3),
            (30, 1, 4),
            (31, 1, 4),
            (32, 2, 4),
            (37, 2, 4),
        ] {
            d.sdk = sdk;
            let result = select(&d, &r).unwrap();
            assert_eq!(result["variant"], variant);
            assert_eq!(result["paths"].as_array().unwrap().len(), count);
            assert_eq!(
                result["modules"],
                if sdk < 30 {
                    json!(["base"])
                } else {
                    json!(["base", "photos"])
                }
            );
        }
        d.languages.clear();
        assert_eq!(select(&d, &r).unwrap_err(), "unknown-locale");
        d.languages.insert("en".into());
        assert_eq!(
            select(&d, &r).unwrap()["paths"].as_array().unwrap().len(),
            2
        );
        r["variants"][2]["modules"][0]["conditions"]["countries"] = json!({"codes":["DE"]});
        assert_eq!(select(&d, &r).unwrap_err(), "country-or-device-group");
        r["variants"][2]["targeting"] = Value::Null;
        assert_eq!(select(&d, &r).unwrap_err(), "unsupported-targeting");
    }
}
