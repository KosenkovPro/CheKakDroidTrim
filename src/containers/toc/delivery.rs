//! ModuleMetadata and ModuleTargeting in bundletool 1.18.3.
//! These are claims by the unsigned index, never an install authorization.
use super::*;

#[derive(Clone, Message)]
pub(super) struct Metadata {
    #[prost(string, tag = "1")]
    pub name: String,
    #[prost(bool, tag = "2")]
    legacy_demand: bool,
    #[prost(bool, tag = "3")]
    instant: bool,
    #[prost(string, repeated, tag = "4")]
    dependencies: Vec<String>,
    // Retain nonempty targeting even when all fields are from a newer schema.
    #[prost(bytes, tag = "5")]
    targeting: Vec<u8>,
    #[prost(int32, tag = "6")]
    delivery: i32,
    #[prost(int32, tag = "7")]
    kind: i32,
}

#[derive(Clone, Message)]
struct Conditions {
    #[prost(message, optional, tag = "1")]
    sdk: Option<SdkRange>,
    #[prost(message, repeated, tag = "2")]
    features: Vec<Requirement>,
    #[prost(message, optional, tag = "3")]
    countries: Option<Countries>,
    #[prost(message, optional, tag = "5")]
    groups: Option<Groups>,
}
#[derive(Clone, Message)]
struct SdkRange {
    #[prost(message, repeated, tag = "1")]
    values: Vec<Sdk>,
    #[prost(message, repeated, tag = "2")]
    alternatives: Vec<Sdk>,
}
#[derive(Clone, Message)]
struct Sdk {
    #[prost(message, optional, tag = "1")]
    min: Option<i32>,
}
#[derive(Clone, Message)]
struct Requirement {
    #[prost(message, optional, tag = "1")]
    feature: Option<Feature>,
}
#[derive(Clone, Message)]
struct Feature {
    #[prost(string, tag = "1")]
    name: String,
    #[prost(int32, tag = "2")]
    version: i32,
}
#[derive(Clone, Message)]
struct Countries {
    #[prost(string, repeated, tag = "1")]
    codes: Vec<String>,
    #[prost(bool, tag = "2")]
    exclude: bool,
}
#[derive(Clone, Message)]
struct Groups {
    #[prost(string, repeated, tag = "1")]
    values: Vec<String>,
}

impl Metadata {
    #[cfg(test)]
    pub(super) fn base() -> Self {
        Self {
            name: "base".into(),
            delivery: 1,
            ..Default::default()
        }
    }

    fn report(&self) -> R<Value> {
        let delivery = match (self.delivery, self.legacy_demand) {
            (0, true) | (2, _) => "on-demand",
            (0, false) => "unknown",
            (1, false) => "install-time",
            (3, false) => "fast-follow",
            _ => return Err("Unsupported or contradictory APKS delivery".into()),
        };
        let c =
            Conditions::decode(self.targeting.as_slice()).map_err(|_| "Invalid APKS targeting")?;
        let known = c.encode_to_vec() == self.targeting;
        let mut features = Vec::new();
        for req in c.features {
            let f = req
                .feature
                .filter(|f| !f.name.is_empty() && f.version >= 0)
                .ok_or("Invalid APKS feature")?;
            features.push(json!({"name":f.name,"version":f.version}));
        }
        let minima = |items: Vec<Sdk>| items.into_iter().map(|s| s.min).collect::<Vec<_>>();
        let sdk = c
            .sdk
            .map(|s| json!({"minimum":minima(s.values),"alternatives":minima(s.alternatives)}));
        let countries = c
            .countries
            .map(|s| json!({"codes":s.codes,"exclude":s.exclude}));
        let groups = c.groups.map(|s| json!({"values":s.values}));
        Ok(
            json!({"name":self.name,"delivery":delivery,"instant":self.instant,
            "typeId":self.kind,"dependencies":self.dependencies,"conditional":!self.targeting.is_empty(),"knownConditions":known,
            "conditions":{"sdk":sdk,"features":features,"countries":countries,"deviceGroups":groups}}),
        )
    }
}

pub(super) fn describe(modules: &[Module]) -> R<Vec<Value>> {
    if modules.len() > 1024 {
        return Err("Too many APKS modules".into());
    }
    let mut pending = BTreeMap::new();
    let mut reports = Vec::new();
    for module in modules {
        let m = module
            .metadata
            .as_ref()
            .ok_or("Missing APKS module metadata")?;
        if m.name.is_empty() || m.name.len() > 255 || pending.insert(m.name.as_str(), m).is_some() {
            return Err("Invalid or duplicate APKS module".into());
        }
        reports.push(m.report()?);
    }
    if !pending.contains_key("base") {
        return Err("Missing APKS base module".into());
    }
    // The base is an implicit prerequisite of every feature. Resolve iteratively
    // to avoid recursion on adversarial chains.
    let mut resolved = BTreeSet::new();
    while !pending.is_empty() {
        let before = pending.len();
        pending.retain(|name, m| {
            if (*name == "base" || resolved.contains("base"))
                && m.dependencies.iter().all(|d| resolved.contains(d.as_str()))
            {
                resolved.insert(*name);
                false
            } else {
                true
            }
        });
        if pending.len() == before {
            return Err("Missing or cyclic APKS module dependency".into());
        }
    }
    Ok(reports)
}

#[derive(Clone, Message)]
struct VariantTarget {
    #[prost(message, optional, tag = "1")]
    sdk: Option<SdkRange>,
    #[prost(message, optional, tag = "2")]
    abi: Option<Choices>,
    #[prost(message, optional, tag = "3")]
    density: Option<Choices>,
    #[prost(message, optional, tag = "4")]
    multi: Option<MultiTarget>,
    #[prost(message, optional, tag = "5")]
    texture: Option<Choices>,
}

#[derive(Clone, Message)]
struct ApkTarget {
    #[prost(message, optional, tag = "1")]
    abi: Option<Choices>,
    #[prost(message, optional, tag = "3")]
    languages: Option<Languages>,
    #[prost(message, optional, tag = "4")]
    density: Option<Choices>,
    #[prost(message, optional, tag = "5")]
    sdk: Option<SdkRange>,
    #[prost(message, optional, tag = "6")]
    texture: Option<Choices>,
    #[prost(message, optional, tag = "7")]
    multi: Option<MultiTarget>,
}

#[derive(Clone, Message)]
struct MultiTarget {
    #[prost(message, repeated, tag = "1")]
    values: Vec<Multi>,
    #[prost(message, repeated, tag = "2")]
    alternatives: Vec<Multi>,
}

#[derive(Clone, Message)]
struct Multi {
    #[prost(message, repeated, tag = "1")]
    abi: Vec<Choice>,
}

impl MultiTarget {
    fn describe(self) -> Value {
        let convert = |m: Multi| m.abi.into_iter().map(Choice::abi_name).collect::<Vec<_>>();
        json!({"values":self.values.into_iter().map(convert).collect::<Vec<_>>(),
            "alternatives":self.alternatives.into_iter().map(convert).collect::<Vec<_>>()})
    }
}

// AbiTargeting and ScreenDensityTargeting both encode values and alternatives.
// Only ScreenDensity permits an explicit DPI instead of an alias.
#[derive(Clone, Message)]
struct Choices {
    #[prost(message, repeated, tag = "1")]
    values: Vec<Choice>,
    #[prost(message, repeated, tag = "2")]
    alternatives: Vec<Choice>,
}

#[derive(Clone, Message)]
struct Choice {
    #[prost(int32, optional, tag = "1")]
    alias: Option<i32>,
    #[prost(int32, optional, tag = "2")]
    dpi: Option<i32>,
}

pub(in crate::containers) const ABIS: [&str; 8] = [
    "armeabi",
    "armeabi-v7a",
    "arm64-v8a",
    "x86",
    "x86_64",
    "mips",
    "mips64",
    "riscv64",
];

impl Choice {
    fn abi_name(self) -> Option<&'static str> {
        match (self.alias, self.dpi) {
            (Some(n @ 1..=8), None) => Some(ABIS[n as usize - 1]),
            _ => None,
        }
    }
}

impl Choices {
    fn textures(self) -> Value {
        let convert = |v: Choice| match (v.alias, v.dpi) {
            (Some(n @ 1..=10), None) => Some(
                [
                    "etc1", "paletted", "3dc", "atc", "latc", "dxt1", "s3tc", "pvrtc", "astc",
                    "etc2",
                ][n as usize - 1],
            ),
            _ => None,
        };
        json!({"values":self.values.into_iter().map(convert).collect::<Vec<_>>(),
            "alternatives":self.alternatives.into_iter().map(convert).collect::<Vec<_>>()})
    }
    fn describe(self, density: bool) -> Value {
        let convert = |item: Choice| match (density, item.alias, item.dpi) {
            (true, None, Some(n @ 1..=65534)) => json!(n),
            (true, Some(n @ 2..=8), None) => {
                json!([120, 160, 213, 240, 320, 480, 640][n as usize - 2])
            }
            (false, _, _) => json!(item.abi_name()),
            _ => Value::Null,
        };
        json!({"values":self.values.into_iter().map(convert).collect::<Vec<_>>(),
            "alternatives":self.alternatives.into_iter().map(convert).collect::<Vec<_>>()})
    }
}

#[derive(Clone, Message)]
struct Languages {
    #[prost(string, repeated, tag = "1")]
    values: Vec<String>,
}

pub(in crate::containers) fn target(raw: &[u8], variant: bool) -> Value {
    // Unknown dimensions must not silently turn into unconditional matches.
    let (sdk, languages, abi, density, multi, texture) = if variant {
        let Some(t) = VariantTarget::decode(raw)
            .ok()
            .filter(|v| v.encode_to_vec() == raw)
        else {
            return Value::Null;
        };
        (t.sdk, None, t.abi, t.density, t.multi, t.texture)
    } else {
        let Some(t) = ApkTarget::decode(raw)
            .ok()
            .filter(|v| v.encode_to_vec() == raw)
        else {
            return Value::Null;
        };
        (t.sdk, t.languages, t.abi, t.density, t.multi, t.texture)
    };
    let sdk = sdk.unwrap_or_default();
    let vals = |v: Vec<Sdk>| v.into_iter().map(|s| s.min).collect::<Vec<_>>();
    json!({"minimum":vals(sdk.values),"alternatives":vals(sdk.alternatives),"languages":languages.unwrap_or_default().values,
        "abi":abi.map(|v|v.describe(false)), "density":density.map(|v|v.describe(true)),
        "multiAbi":multi.map(MultiTarget::describe),"texture":texture.map(Choices::textures)})
}

#[cfg(test)]
mod tests {
    use super::*;

    fn module(name: &str, deps: &[&str]) -> Module {
        Module {
            metadata: Some(Metadata {
                name: name.into(),
                dependencies: deps.iter().map(|d| d.to_string()).collect(),
                ..Metadata::base()
            }),
            files: vec![],
        }
    }

    #[test]
    fn conditional_feature_from_bundletool() {
        // Serialized by bundletool 1.18.3 Commands.ModuleMetadata.Builder, independent of prost.
        let bytes: &[u8] = &[
            10, 5, 112, 104, 111, 116, 111, 34, 4, 98, 97, 115, 101, 42, 40, 10, 6, 10, 4, 10, 2,
            8, 28, 18, 12, 10, 10, 10, 6, 99, 97, 109, 101, 114, 97, 16, 2, 26, 6, 10, 2, 68, 69,
            16, 1, 42, 8, 10, 6, 116, 97, 98, 108, 101, 116, 48, 2,
        ];
        let photo = Module {
            metadata: Some(Metadata::decode(bytes).unwrap()),
            files: vec![],
        };
        let reports = describe(&[photo, module("base", &[])]).unwrap();
        let v = &reports[0];
        assert_eq!(v["name"], "photo");
        assert_eq!(v["delivery"], "on-demand");
        assert_eq!(v["conditional"], true);
        assert_eq!(v["dependencies"], json!(["base"]));
        assert_eq!(
            v["conditions"],
            json!({
                "sdk":{"minimum":[28],"alternatives":[]},
                "features":[{"name":"camera","version":2}],
                "countries":{"codes":["DE"],"exclude":true},
                "deviceGroups":{"values":["tablet"]}
            })
        );
    }

    #[test]
    fn reject_invalid_module_graphs_and_metadata() {
        let base = module("base", &[]);
        for modules in [
            vec![Module::default()],
            vec![module("feature", &[])],
            vec![base.clone(), base.clone()],
            vec![base.clone(), module("a", &["missing"])],
            vec![base.clone(), module("a", &["b"]), module("b", &["a"])],
            vec![module("base", &["feature"]), module("feature", &[])],
        ] {
            assert!(describe(&modules).is_err());
        }
        assert!(describe(&[module("a", &["b"]), base, module("b", &[])]).is_ok());
        for bad in [
            Metadata {
                legacy_demand: true,
                ..Metadata::base()
            },
            Metadata {
                targeting: vec![255],
                ..Metadata::base()
            },
            Metadata {
                targeting: vec![18, 0],
                ..Metadata::base()
            },
            Metadata {
                delivery: 99,
                ..Metadata::base()
            },
        ] {
            assert!(bad.report().is_err());
        }
    }
}
