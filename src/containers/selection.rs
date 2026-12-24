//! Conservative preview of initial install delivery. Never pass these files to adb.
use super::*;
use std::collections::BTreeMap;

#[derive(Default, Debug)]
pub struct Scenario {
    country: Option<String>,
    groups: Option<BTreeSet<String>>,
}

fn valid_country(code: &str) -> bool {
    code.len() == 2 && code.bytes().all(|c| c.is_ascii_alphabetic())
}

fn valid_group(group: &str) -> bool {
    !group.is_empty()
        && group.len() <= 128
        && group
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || b"._-".contains(&c))
}

impl Scenario {
    pub fn new(serial: &str, country: Option<String>, groups: Option<Vec<String>>) -> R<Self> {
        if serial.is_empty() && (country.is_some() || groups.is_some()) {
            return Err("APKS scenario requires serial".into());
        }
        if country.as_deref().is_some_and(|s| !valid_country(s)) {
            return Err("Expected two-letter APKS country code".into());
        }
        let groups = groups
            .map(|items| {
                let count = items.len();
                let set: BTreeSet<_> = items.into_iter().collect();
                if count > 64 || count != set.len() || set.iter().any(|g| !valid_group(g)) {
                    return Err("Invalid APKS device groups".to_string());
                }
                Ok(set)
            })
            .transpose()?;
        Ok(Self {
            country: country.map(|s| s.to_ascii_uppercase()),
            groups,
        })
    }

    fn matches(&self, c: &Value) -> R<bool> {
        let missing = "country-or-device-group";
        let mut unknown = false;
        if !c["countries"].is_null() {
            let codes = c["countries"]["codes"].as_array().ok_or(missing)?;
            let exclude = c["countries"]["exclude"].as_bool().ok_or(missing)?;
            if codes.is_empty() || codes.iter().any(|v| !v.as_str().is_some_and(valid_country)) {
                return Err(missing.into());
            }
            if let Some(country) = &self.country {
                if codes
                    .iter()
                    .any(|v| v.as_str().unwrap().eq_ignore_ascii_case(country))
                    == exclude
                {
                    return Ok(false);
                }
            } else {
                unknown = true;
            }
        }
        if !c["deviceGroups"].is_null() {
            let values = c["deviceGroups"]["values"].as_array().ok_or(missing)?;
            if values.is_empty() || values.iter().any(|v| !v.as_str().is_some_and(valid_group)) {
                return Err(missing.into());
            }
            if let Some(groups) = &self.groups {
                if !values.iter().any(|v| groups.contains(v.as_str().unwrap())) {
                    return Ok(false);
                }
            } else {
                unknown = true;
            }
        }
        if unknown {
            Err(missing.into())
        } else {
            Ok(true)
        }
    }
}

struct Device {
    scenario: Scenario,
    sdk: u64,
    languages: BTreeSet<String>,
    features: BTreeMap<String, u64>,
    abis: Vec<String>,
    density: Option<i64>,
    textures: Option<Vec<&'static str>>,
}

// Never treat a bad line as evidence that an install-time feature is absent.
fn device_features(output: &str) -> Option<BTreeMap<String, u64>> {
    let mut features = BTreeMap::new();
    for line in output.lines().map(str::trim).filter(|s| !s.is_empty()) {
        let entry = line.strip_prefix("feature:")?;
        let (name, value) = entry.split_once('=').unwrap_or((entry, "0"));
        if name.is_empty() || name.contains(char::is_whitespace) {
            return None;
        }
        let version = match value.strip_prefix("0x") {
            Some(hex) if name == "reqGlEsVersion" => u32::from_str_radix(hex, 16).ok()?,
            _ => value.parse::<u32>().ok()?,
        };
        if features
            .insert(name.to_owned(), u64::from(version))
            .is_some()
        {
            return None;
        }
    }
    Some(features)
}

fn device_languages(locales: &str) -> Option<BTreeSet<String>> {
    locales
        .split(',')
        .map(|tag| {
            let lang = tag.trim().split(['-', '_']).next()?;
            (matches!(lang.len(), 2 | 3)
                && lang.bytes().all(|b| b.is_ascii_alphabetic())
                && !lang.eq_ignore_ascii_case("und"))
            .then(|| lang.to_ascii_lowercase())
        })
        .collect()
}

#[cfg(test)]
fn preview(t: &mut impl Transport, serial: &str, report: &Value) -> R<Value> {
    simulate(t, serial, report, Scenario::default())
}

pub fn simulate(
    t: &mut impl Transport,
    serial: &str,
    report: &Value,
    scenario: Scenario,
) -> R<Value> {
    if report["variants"].is_null() {
        return Ok(json!({"status":"unknown","reason":"indexed-apks-required"}));
    }
    if !devices(t)?.contains(&(serial.to_string(), "device".into())) {
        return Err("Device unavailable".into());
    }
    let sdk = shell(t, serial, "getprop ro.build.version.sdk")?
        .parse()
        .map_err(err)?;
    let mut languages = BTreeSet::new();
    for cmd in [
        "settings get system system_locales",
        "getprop persist.sys.locale",
        "getprop ro.product.locale",
    ] {
        let locales = shell(t, serial, cmd)?;
        if let Some(value) = firmware::readable(&locales) {
            languages = device_languages(value).unwrap_or_default();
            break;
        }
    }
    let features = device_features(&shell(t, serial, "pm list features")?).unwrap_or_default();
    let abis = shell(t, serial, "getprop ro.product.cpu.abilist")?
        .split(',')
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(String::from)
        .collect();
    let display = shell(t, serial, "wm density").unwrap_or_default();
    let density = screen_density(&display);
    let needs_textures = ["variants", "files"].iter().any(|key| {
        report[*key]
            .as_array()
            .is_some_and(|rows| rows.iter().any(|v| !v["targeting"]["texture"].is_null()))
    });
    let textures = if needs_textures {
        shell(t, serial, "am get-config --device")
            .ok()
            .and_then(|s| texture_formats(&s))
    } else {
        None
    };
    let physical = display
        .lines()
        .find(|line| line.trim().starts_with("Physical density:"))
        .and_then(screen_density);
    if stopped() {
        return Err("cancelled".into());
    }
    let mut d = Device {
        scenario,
        sdk,
        languages,
        features,
        abis,
        density,
        textures,
    };
    let evaluate = |d: &Device| {
        let mut v =
            select(d, report).unwrap_or_else(|reason| json!({"status":"unknown","reason":reason}));
        v["densityDpi"] = json!(d.density);
        v
    };
    let mut result = evaluate(&d);
    if d.scenario.country.is_some() || d.scenario.groups.is_some() {
        result["scenario"] = json!({"country":d.scenario.country,"deviceGroups":d.scenario.groups});
    }
    result["serial"] = json!(serial);
    result["sdk"] = json!(sdk);
    result["languages"] = json!(d.languages);
    result["deviceAbis"] = json!(d.abis);
    if needs_textures {
        result["textureFormats"] = json!(d.textures);
    }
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

fn texture_formats(output: &str) -> Option<Vec<&'static str>> {
    let version = output
        .lines()
        .find_map(|s| s.trim().strip_prefix("opengl-version: 0x"))?;
    let gles = u32::from_str_radix(version.trim(), 16).ok()?;
    let extensions = output
        .lines()
        .filter_map(|s| s.trim().strip_prefix("opengl-extensions: "))
        .flat_map(str::split_whitespace)
        .collect::<BTreeSet<_>>();
    if extensions.is_empty() || gles == 0 {
        return None;
    }
    // Descending bundletool format preference. ETC2 is core in GLES 3.0.
    Some(
        [
            ("astc", "GL_KHR_texture_compression_astc_ldr"),
            ("pvrtc", "GL_IMG_texture_compression_pvrtc"),
            ("s3tc", "GL_EXT_texture_compression_s3tc"),
            ("dxt1", "GL_EXT_texture_compression_dxt1"),
            ("latc", "GL_EXT_texture_compression_latc"),
            ("atc", "GL_AMD_compressed_ATC_texture"),
            ("3dc", "GL_AMD_compressed_3DC_texture"),
            ("etc2", ""),
            ("etc1", "GL_OES_compressed_ETC1_RGB8_texture"),
            ("paletted", "GL_OES_compressed_paletted_texture"),
        ]
        .into_iter()
        .filter_map(|(name, ext)| {
            (extensions.contains(ext) || (name == "etc2" && gles >= 0x30000)).then_some(name)
        })
        .collect(),
    )
}

fn choices<'a>(target: &'a Value, dimension: &str) -> R<(&'a [Value], &'a [Value])> {
    let v = &target[dimension];
    let values = v["values"].as_array().ok_or("unsupported-targeting")?;
    let others = v["alternatives"]
        .as_array()
        .ok_or("unsupported-targeting")?;
    if (values.is_empty() && (dimension != "texture" || others.is_empty()))
        || values.len() + others.len() > 1024
        || values.iter().chain(others).any(Value::is_null)
        || others.iter().any(|a| values.contains(a))
    {
        return Err("unsupported-targeting".into());
    }
    Ok((values, others))
}

fn multi_matches(target: &Value, abis: &[String]) -> R<bool> {
    use super::toc::delivery::ABIS;
    if abis.is_empty() {
        return Err("unknown-abis".into());
    }
    let (values, others) = choices(target, "multiAbi")?;
    // A bit per architecture in bundletool order compares exactly like
    // lexicographic comparison of descending distinct ABI lists.
    let supported = ABIS.iter().enumerate().fold(0u16, |mask, (i, a)| {
        if abis.iter().any(|s| s == a) {
            mask | (1 << i)
        } else {
            mask
        }
    });
    let mut matched = 0;
    let mut alternative = 0;
    let mut seen = BTreeSet::new();
    for (items, best) in [(values, &mut matched), (others, &mut alternative)] {
        for item in items {
            let group = item.as_array().ok_or("invalid-multi-abi")?;
            let mut mask = 0u16;
            for name in group {
                let i = ABIS
                    .iter()
                    .position(|abi| name == *abi)
                    .ok_or("unknown-abi")?;
                mask |= 1 << i;
            }
            if mask == 0 || mask.count_ones() as usize != group.len() || !seen.insert(mask) {
                return Err("invalid-multi-abi".into());
            }
            if supported & mask == mask {
                *best = (*best).max(mask)
            }
        }
    }
    Ok(matched > alternative)
}

fn matches_device(target: &Value, d: &Device) -> R<bool> {
    if !sdk_matches(target, d.sdk)? {
        return Ok(false);
    }
    if !target["multiAbi"].is_null() && !multi_matches(target, &d.abis)? {
        return Ok(false);
    }
    if !target["texture"].is_null() {
        let (values, others) = choices(target, "texture")?;
        let formats = d.textures.as_ref().ok_or("unknown-texture-support")?;
        let best = formats
            .iter()
            .find(|f| values.iter().chain(others).any(|x| x == **f));
        // bundletool checks compatibility of each explicit target even when
        // another APK has a fallback-only target.
        if best.is_none() && !values.is_empty() {
            return Err("texture-mismatch".into());
        }
        if !best.map_or_else(|| values.is_empty(), |f| values.iter().any(|x| x == *f)) {
            return Ok(false);
        }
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
    d.scenario.matches(c)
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
    let mut targeted = BTreeSet::new();
    let mut delivered = BTreeSet::new();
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
        for key in ["texture", "multiAbi"] {
            if !target[key].is_null() {
                targeted.insert((name, key));
            }
        }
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
        for key in ["texture", "multiAbi"] {
            if !target[key].is_null() {
                delivered.insert((name, key));
            }
        }
    }
    if targeted != delivered {
        return Err("missing-compatible-split".into());
    }
    if masters != included {
        return Err("missing-module-master".into());
    }
    if !required.is_subset(&splits) {
        return Err("missing-required-split".into());
    }
    let mut rules: Vec<apk_manifest::splits::Rule> =
        serde_json::from_value(v["verification"]["splitRules"].clone())
            .map_err(|_| "invalid-split-rules")?;
    rules.retain(|rule| splits.contains(rule.split.as_str()));
    if rules.len() != splits.len() || rules.len() != paths.len() {
        return Err("invalid-split-rules".into());
    }
    apk_manifest::splits::validate(&rules).map_err(|_| "incomplete-split-set")?;
    Ok(json!({"status":"preview","variant":v["number"],"modules":included,"paths":paths}))
}

#[cfg(test)]
mod tests {
    use super::*;

    struct Probe<'a> {
        features: &'a str,
        locale: &'a str,
        online: bool,
    }

    impl Transport for Probe<'_> {
        fn run(&mut self, args: &[&str]) -> R<String> {
            if args == ["devices", "-l"] {
                return Ok(if self.online {
                    "sim device"
                } else {
                    "sim offline"
                }
                .into());
            }
            assert!(args.starts_with(&["-s", "sim", "shell"]));
            Ok(match args[3..].join(" ").as_str() {
                "getprop ro.build.version.sdk" => "36",
                "settings get system system_locales" => self.locale,
                "getprop persist.sys.locale" => " ? ",
                "getprop ro.product.locale" => "EN_us,ru-RU",
                "getprop ro.product.cpu.abilist" => "x86_64,arm64-v8a",
                "pm list features" => self.features,
                "wm density" => "Physical density: 420\nOverride density: 320",
                "am get-config --device" => "opengl-version: 0x30000\nopengl-extensions: GL_OES_compressed_ETC1_RGB8_texture",
                cmd => panic!("Unexpected device command: {cmd}"),
            }.into())
        }
    }
    #[test]
    fn supplied_conditions_are_explicit_and_conjunctive() {
        let mut c = json!({"countries":{"codes":["DE","at"],"exclude":false},
            "deviceGroups":{"values":["phone","tablet"]}});
        let scenario = |country: Option<&str>, groups: Option<Vec<&str>>| {
            Scenario::new(
                "sim",
                country.map(String::from),
                groups.map(|v| v.into_iter().map(String::from).collect()),
            )
            .unwrap()
        };
        assert!(scenario(None, None).matches(&c).is_err());
        assert!(scenario(Some("de"), None).matches(&c).is_err());
        assert!(scenario(None, Some(vec!["phone"])).matches(&c).is_err());
        assert!(!scenario(None, Some(vec![])).matches(&c).unwrap());
        assert!(!scenario(Some("FR"), None).matches(&c).unwrap());
        assert!(
            scenario(Some("AT"), Some(vec!["phone", "other"]))
                .matches(&c)
                .unwrap()
        );
        assert!(
            !scenario(Some("AT"), Some(vec!["Phone"]))
                .matches(&c)
                .unwrap()
        );
        c["countries"]["exclude"] = json!(true);
        assert!(
            scenario(Some("FR"), Some(vec!["tablet"]))
                .matches(&c)
                .unwrap()
        );
        assert!(
            !scenario(Some("de"), Some(vec!["tablet"]))
                .matches(&c)
                .unwrap()
        );
        c["countries"]["codes"] = json!(["broken"]);
        assert!(
            scenario(Some("FR"), Some(vec!["tablet"]))
                .matches(&c)
                .is_err()
        );
        assert!(Scenario::new("", Some("DE".into()), None).is_err());
        assert!(Scenario::new("sim", Some("DEU".into()), None).is_err());
        for v in [
            vec![String::new()],
            vec!["A".into(), "A".into()],
            vec!["a,b".into()],
            vec!["a".repeat(129)],
        ] {
            assert!(Scenario::new("sim", None, Some(v)).is_err());
        }
    }

    #[test]
    fn preview_rejects_partial_feature_and_language_lists() {
        let mut t = Probe {
            features: "feature:reqGlEsVersion=0x30000\nfeature:camera=2",
            locale: " NULL ",
            online: false,
        };
        assert_eq!(
            preview(&mut t, "sim", &Value::Null).unwrap()["reason"],
            "indexed-apks-required"
        );
        let target = json!({"minimum":[],"alternatives":[],"languages":[]});
        let base = json!({"name":"base","delivery":"install-time","typeId":1,"knownConditions":true,
            "conditions":{"features":[]},"dependencies":[]});
        let mut camera = base.clone();
        camera["name"] = json!("camera");
        camera["conditions"]["features"] = json!([{"name":"camera","version":2}]);
        let mut report = json!({"variants":[{"targeting":target,"number":1,"verification":{"abis":[]},"modules":[base,camera]}],
            "files":[{"variant":1,"module":"base","split":"","name":"base.apk","targeting":target},
                     {"variant":1,"module":"camera","split":"camera","name":"camera.apk","targeting":target},
                     {"variant":1,"module":"base","split":"config.ru","name":"ru.apk","targeting":target}]});
        report["files"][2]["targeting"]["languages"] = json!(["ru"]);
        assert_eq!(
            preview(&mut t, "sim", &report).unwrap_err(),
            "Device unavailable"
        );
        t.online = true;
        assert_eq!(
            preview(&mut t, "sim", &report).unwrap()["reason"],
            "invalid-split-rules"
        );
        report["variants"][0]["verification"]["splitRules"] = json!(
            ["", "camera", "config.ru"].map(|split| json!({"split":split,"isSplitRequired":false,
                "dependencies":[],"requiredTypes":[],"providedTypes":[]}))
        );
        let result = preview(&mut t, "sim", &report).unwrap();
        assert_eq!(result["languages"], json!(["en", "ru"]));
        assert_eq!(result["paths"], json!(["base.apk", "camera.apk", "ru.apk"]));
        for invalid in [
            "feature:audio\nfeature:camera=bad",
            "feature:audio\npermission denied",
            "feature:camera=2\nfeature:camera=1",
            "feature:=5",
            "feature:bad name",
        ] {
            t.features = invalid;
            assert_eq!(
                preview(&mut t, "sim", &report).unwrap()["reason"],
                "missing-features"
            );
        }
        t.features = "feature:audio";
        let mut typed = report.clone();
        let rules = &mut typed["variants"][0]["verification"]["splitRules"];
        rules[0]["requiredTypes"] = json!(["base__abi"]);
        rules[1]["providedTypes"] = json!(["base__abi"]);
        assert_eq!(
            preview(&mut t, "sim", &typed).unwrap()["reason"],
            "incomplete-split-set"
        );
        typed["variants"][0]["verification"]["splitRules"][2]["providedTypes"] =
            json!(["base__abi"]);
        assert_eq!(preview(&mut t, "sim", &typed).unwrap()["status"], "preview");
        assert_eq!(
            preview(&mut t, "sim", &report).unwrap()["paths"],
            json!(["base.apk", "ru.apk"])
        );
        for invalid in ["en,42", "ru,und", "fr,", "error"] {
            t.locale = invalid;
            assert_eq!(
                preview(&mut t, "sim", &report).unwrap()["reason"],
                "unknown-locale"
            );
        }
    }

    #[test]
    #[ignore = "Read-only, disposable Api36 emulator-5584 and local signed APKS fixtures"]
    fn preview_on_api36() {
        let serial = "emulator-5584";
        assert_eq!(std::env::var("TRIM_SAFE_AVD").as_deref(), Ok(serial));
        let mut t = Adb {
            path: "adb".into(),
            cancelled: || false,
            report: |_: &str, _: u128, _: i32, _: usize, _: &str, _: &str| {},
        };
        assert_eq!(
            devices(&mut t).unwrap(),
            vec![(serial.into(), "device".into())]
        );
        for (key, expected) in [
            ("ro.kernel.qemu", "1"),
            ("ro.boot.qemu.avd_name", "Api36"),
            ("ro.build.version.sdk", "36"),
            ("sys.boot_completed", "1"),
        ] {
            assert_eq!(
                shell(&mut t, serial, &format!("getprop {key}")).unwrap(),
                expected
            );
        }
        for name in ["features", "hardware", "texture"] {
            let tmp = tempfile::tempdir().unwrap();
            let path = Path::new(env!("CARGO_MANIFEST_DIR"))
                .join(format!("target/apk-corpus/{name}.apks"));
            let report = inspect(tmp.path(), &[path]).unwrap();
            let result = preview(&mut t, serial, &report).unwrap();
            println!("{name}: {result}");
            assert_eq!(result["status"], "preview");
            assert_eq!(result["modules"], json!(["base", "photos"]));
            let paths = result["paths"].as_array().unwrap();
            assert!(paths.contains(&json!("splits/base-master_3.apk")));
            assert!(paths.contains(&json!("splits/photos-master_3.apk")));
            if name == "hardware" {
                assert_eq!(result["deviceAbis"][0], "x86_64");
                assert!(paths.contains(&json!("splits/base-x86_64_3.apk")));
            } else if name == "texture" {
                assert!(
                    ["astc", "etc2"]
                        .iter()
                        .any(|key| paths.contains(&json!(format!("splits/base-{key}_3.apk"))))
                );
            }
        }
    }

    #[test]
    #[ignore = "Run docs/build-bundle-corpus.py"]
    fn bundletool_multi_abi() {
        use base64::{Engine, engine::general_purpose::STANDARD};
        let rows = fs::read_to_string(
            Path::new(env!("CARGO_MANIFEST_DIR")).join("target/apk-corpus/multi-abi.txt"),
        )
        .unwrap();
        let mut matched = 0;
        assert_eq!(rows.lines().count(), 225);
        for line in rows.lines() {
            let fields: Vec<_> = line.split_whitespace().collect();
            let abis = fields[0].split(',').map(String::from).collect::<Vec<_>>();
            let expected = fields[1].parse::<bool>().unwrap();
            matched += usize::from(expected);
            for (variant, input) in [(true, fields[2]), (false, fields[3])] {
                let target = toc::delivery::target(&STANDARD.decode(input).unwrap(), variant);
                assert_eq!(
                    multi_matches(&target, &abis).unwrap(),
                    expected,
                    "{abis:?} {target}"
                );
            }
        }
        assert_eq!(matched, 15);
    }

    #[test]
    fn invalid_multi_abi_and_graphics() {
        for value in [json!([]), json!(["x86", "x86"]), json!([null])] {
            let t = json!({"multiAbi":{"values":[value],"alternatives":[]}});
            assert!(multi_matches(&t, &["x86".into()]).is_err());
        }
        assert!(texture_formats("opengl-version: 0x30000").is_none());
        assert!(
            texture_formats("opengl-extensions: GL_KHR_texture_compression_astc_ldr").is_none()
        );
    }

    #[test]
    #[ignore = "Run docs/build-apk-corpus.py and docs/build-bundle-corpus.py"]
    fn signed_texture_delivery() {
        let tmp = tempfile::tempdir().unwrap();
        let mut r = inspect(
            tmp.path(),
            &[Path::new(env!("CARGO_MANIFEST_DIR")).join("target/apk-corpus/texture.apks")],
        )
        .unwrap();
        let mut probe = Probe {
            features: "feature:camera",
            locale: "en",
            online: true,
        };
        let preview = preview(&mut probe, "sim", &r).unwrap();
        assert_eq!(preview["textureFormats"], json!(["etc2", "etc1"]));
        assert_eq!(preview["status"], "preview");
        assert!(
            preview["paths"]
                .as_array()
                .unwrap()
                .contains(&json!("splits/base-etc2_3.apk"))
        );
        let mut d = Device {
            scenario: Scenario::default(),
            sdk: 36,
            languages: ["en".into()].into(),
            features: BTreeMap::new(),
            abis: vec!["x86_64".into()],
            density: Some(420),
            textures: None,
        };
        assert_eq!(select(&d, &r).unwrap_err(), "unknown-texture-support");
        for (version, extension, expected) in [
            ("30000", "GL_KHR_texture_compression_astc_ldr", "astc"),
            ("30000", "GL_OES_compressed_ETC1_RGB8_texture", "etc2"),
        ] {
            d.textures = texture_formats(&format!(
                "opengl-version: 0x{version}\nopengl-extensions: {extension}"
            ));
            let result = select(&d, &r).unwrap();
            let paths = result["paths"].as_array().unwrap();
            assert_eq!(paths.len(), 3);
            assert!(paths.contains(&json!(format!("splits/base-{expected}_3.apk"))));
        }
        d.textures = texture_formats(
            "opengl-version: 0x20000\nopengl-extensions: GL_OES_compressed_ETC1_RGB8_texture",
        );
        assert_eq!(select(&d, &r).unwrap_err(), "texture-mismatch");
        d.textures = Some(vec!["etc2"]);
        r["files"]
            .as_array_mut()
            .unwrap()
            .retain(|f| !f["name"].as_str().unwrap().contains("base-etc2"));
        assert_eq!(select(&d, &r).unwrap_err(), "missing-compatible-split");
    }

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
        let mut probe = Probe {
            features: "feature:camera",
            locale: "en",
            online: true,
        };
        let result = preview(&mut probe, "sim", &r).unwrap();
        assert_eq!(result["densityDpi"], 320);
        assert_eq!(result["physicalDisplay"]["densityDpi"], 420);
        for (v, split) in [(&result, "xhdpi"), (&result["physicalDisplay"], "xxhdpi")] {
            assert!(
                v["paths"]
                    .as_array()
                    .unwrap()
                    .contains(&json!(format!("splits/base-{split}_3.apk"))),
                "{v}"
            );
        }
        let mut d = Device {
            scenario: Scenario::default(),
            sdk: 36,
            languages: ["en".into()].into(),
            features: BTreeMap::new(),
            abis: vec!["x86_64".into(), "arm64-v8a".into()],
            textures: None,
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
            scenario: Scenario::default(),
            sdk: 36,
            languages: BTreeSet::new(),
            features: [("camera".into(), 2)].into(),
            abis: vec![],
            textures: None,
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
            scenario: Scenario::default(),
            sdk: 25,
            languages: ["ru".into(), "fr".into()].into(),
            features: BTreeMap::new(),
            abis: vec![],
            textures: None,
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
        let cond = &mut r["variants"][2]["modules"][0]["conditions"];
        cond["countries"]["exclude"] = json!(false);
        cond["deviceGroups"] = json!({"values":["tablet","phone"]});
        d.scenario = Scenario::new("sim", Some("de".into()), Some(vec!["phone".into()])).unwrap();
        assert_eq!(
            select(&d, &r).unwrap()["paths"].as_array().unwrap().len(),
            2
        );
        r["variants"][2]["modules"][0]["conditions"]["countries"]["exclude"] = json!(true);
        assert!(select(&d, &r).is_err());
        r["variants"][2]["targeting"] = Value::Null;
        assert_eq!(select(&d, &r).unwrap_err(), "unsupported-targeting");
    }
}
