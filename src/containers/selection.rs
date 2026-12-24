//! Conservative preview of initial install delivery. Never pass these files to adb.
use super::*;
use std::collections::BTreeMap;

struct Device {
    sdk: u64,
    languages: BTreeSet<String>,
    features: BTreeMap<String, u64>,
    abis: Vec<String>,
    density: Option<i64>,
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
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(String::from)
        .collect();
    let display = shell(t, serial, "wm density").unwrap_or_default();
    let density = screen_density(&display);
    let physical = display
        .lines()
        .find(|line| line.trim().starts_with("Physical density:"))
        .and_then(screen_density);
    if stopped() {
        return Err("cancelled".into());
    }
    let mut d = Device {
        sdk,
        languages,
        features,
        abis,
        density,
    };
    let evaluate = |d: &Device| {
        let mut v =
            select(d, report).unwrap_or_else(|reason| json!({"status":"unknown","reason":reason}));
        v["densityDpi"] = json!(d.density);
        v
    };
    let mut result = evaluate(&d);
    result["serial"] = json!(serial);
    result["sdk"] = json!(sdk);
    result["languages"] = json!(d.languages);
    result["deviceAbis"] = json!(d.abis);
    if physical.is_some() && physical != density {
        d.density = physical;
        result["physicalDisplay"] = evaluate(&d);
    }
    Ok(result)
}

fn screen_density(output: &str) -> Option<i64> {
    let find = |prefix: &str| output.lines().find_map(|s| s.trim().strip_prefix(prefix));
    find("Override density:")
        .or_else(|| find("Physical density:"))?
        .trim()
        .parse()
        .ok()
        .filter(|n| (1..=65533).contains(n))
}

// bundletool ScreenDensitySelector prefers downscaling at the crossover.
fn better_density(a: i64, b: i64, desired: i64) -> i64 {
    let (lo, hi) = (a.min(b), a.max(b));
    if hi == 65534 || desired >= hi {
        hi
    } else if desired <= lo || (2 * lo - desired) * hi > desired * desired {
        lo
    } else {
        hi
    }
}

fn choices<'a>(target: &'a Value, dimension: &str) -> R<(&'a [Value], &'a [Value])> {
    let v = &target[dimension];
    let values = v["values"].as_array().ok_or("unsupported-targeting")?;
    let others = v["alternatives"]
        .as_array()
        .ok_or("unsupported-targeting")?;
    if values.is_empty()
        || values.len() + others.len() > 1024
        || values.iter().chain(others).any(Value::is_null)
        || others.iter().any(|a| values.contains(a))
    {
        return Err("unsupported-targeting".into());
    }
    Ok((values, others))
}

fn matches_device(target: &Value, d: &Device) -> R<bool> {
    if !sdk_matches(target, d.sdk)? {
        return Ok(false);
    }
    if !target["abi"].is_null() {
        let (values, others) = choices(target, "abi")?;
        let best = d
            .abis
            .iter()
            .find(|abi| values.iter().chain(others).any(|x| x == abi.as_str()))
            .ok_or("abi-mismatch")?;
        if !values.iter().any(|a| a == best.as_str()) {
            return Ok(false);
        }
    }
    if !target["density"].is_null() {
        let (values, others) = choices(target, "density")?;
        let desired = d.density.ok_or("unknown-density")?;
        let best = values
            .iter()
            .chain(others)
            .filter_map(Value::as_i64)
            .reduce(|a, b| better_density(a, b, desired))
            .ok_or("unknown-density")?;
        if !values.iter().any(|x| x == best) {
            return Ok(false);
        }
    }
    Ok(true)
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
        if matches_device(&v["targeting"], d)? {
            matched.push(v)
        }
    }
    let [v] = matched.as_slice() else {
        return Err("no-unique-variant".into());
    };
    let abis = v["verification"]["abis"].as_array().ok_or("missing-abis")?;
    if !abis.is_empty()
        && !abis
            .iter()
            .any(|a| d.abis.iter().any(|abi| a == abi.as_str()))
    {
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
        if !matches_device(target, d)? {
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
    fn density_override_and_crossover() {
        assert_eq!(
            screen_density("Physical density: 420\nOverride density: 320"),
            Some(320)
        );
        assert_eq!(
            screen_density("Physical density: 420\nOverride density: invalid"),
            None
        );
        assert_eq!(screen_density("Physical density: 0"), None);
        for (request, want) in [
            (160, 320),
            (320, 320),
            (363, 320),
            (365, 480),
            (420, 480),
            (720, 480),
        ] {
            assert_eq!(better_density(320, 480, request), want);
            assert_eq!(better_density(480, 320, request), want);
        }
    }

    #[test]
    #[ignore = "Run docs/build-apk-corpus.py and docs/build-bundle-corpus.py"]
    fn signed_hardware_delivery() {
        let tmp = tempfile::tempdir().unwrap();
        let r = inspect(
            tmp.path(),
            &[Path::new(env!("CARGO_MANIFEST_DIR")).join("target/apk-corpus/hardware.apks")],
        )
        .unwrap();
        let mut d = Device {
            sdk: 36,
            languages: ["en".into()].into(),
            features: BTreeMap::new(),
            abis: vec!["x86_64".into(), "arm64-v8a".into()],
            density: None,
        };
        assert_eq!(select(&d, &r).unwrap_err(), "unknown-density");
        for (dpi, split) in [
            (120, "ldpi"),
            (160, "mdpi"),
            (213, "tvdpi"),
            (240, "hdpi"),
            (320, "xhdpi"),
            (420, "xxhdpi"),
            (640, "xxxhdpi"),
        ] {
            d.density = Some(dpi);
            for (abi, want) in [
                ("x86_64", "x86_64"),
                ("arm64-v8a", "arm64_v8a"),
                ("x86", "x86"),
            ] {
                d.abis = vec![
                    abi.into(),
                    if abi == "x86_64" {
                        "arm64-v8a"
                    } else {
                        "x86_64"
                    }
                    .into(),
                ];
                let result = select(&d, &r).unwrap();
                let paths = result["paths"].as_array().unwrap();
                assert_eq!(paths.len(), 4);
                for id in [
                    "base-master",
                    "photos-master",
                    &format!("base-{split}"),
                    &format!("base-{want}"),
                ] {
                    assert!(
                        paths.contains(&json!(format!("splits/{id}_3.apk"))),
                        "{paths:?}"
                    );
                }
            }
        }
        d.abis = vec!["riscv64".into()];
        assert_eq!(select(&d, &r).unwrap_err(), "abi-mismatch");
    }

    #[test]
    fn feature_versions_and_unresolved_conditions() {
        let d = Device {
            sdk: 36,
            languages: BTreeSet::new(),
            features: [("camera".into(), 2)].into(),
            abis: vec![],
            density: None,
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
            abis: vec![],
            density: None,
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
