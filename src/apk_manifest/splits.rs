//! Validate the graph of signed APK manifests, independently of container indexes.
use super::*;
use std::collections::BTreeMap;

#[derive(Default, Debug, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Rule {
    pub split: String,
    dependencies: BTreeSet<String>,
    is_split_required: bool,
    required_types: BTreeSet<String>,
    provided_types: BTreeSet<String>,
}

impl Rule {
    pub(super) fn read(root: &Node) -> R<Self> {
        let mut dependencies = BTreeSet::new();
        for node in root.children.iter().filter(|n| n.tag == "uses-split") {
            dependencies.insert(
                node.attrs
                    .get("android:name")
                    .filter(|s| !s.is_empty())
                    .ok_or("Unnamed uses-split")?
                    .clone(),
            );
        }
        if let Some(target) = root.attrs.get("configForSplit").filter(|s| !s.is_empty()) {
            dependencies.insert(target.clone());
        }
        let types = |key: &str| -> R<BTreeSet<String>> {
            let mut types = BTreeSet::new();
            if let Some(value) = root.attrs.get(key).filter(|s| !s.is_empty()) {
                for item in value.split(',').map(str::trim) {
                    if item.is_empty()
                        || item.len() > 255
                        || item.starts_with(['@', '?'])
                        || item.contains(['/', '\\'])
                        || item.chars().any(char::is_control)
                    {
                        return Err("Invalid manifest split type".into());
                    }
                    types.insert(item.to_owned());
                    if types.len() > 1024 {
                        return Err("Too many split types".into());
                    }
                }
            }
            Ok(types)
        };
        Ok(Self {
            split: root.attrs.get("split").cloned().unwrap_or_default(),
            dependencies,
            is_split_required: match root
                .attrs
                .get("android:isSplitRequired")
                .map(String::as_str)
            {
                None | Some("false" | "0") => false,
                Some("true" | "1") => true,
                _ => return Err("Unknown isSplitRequired value".into()),
            },
            required_types: types("android:requiredSplitTypes")?,
            provided_types: types("android:splitTypes")?,
        })
    }
}

pub(crate) fn validate(rules: &[Rule]) -> R<()> {
    let base = rules
        .iter()
        .find(|r| r.split.is_empty())
        .ok_or("Missing base APK")?;
    if rules.len() == 1 && (base.is_split_required || !base.required_types.is_empty()) {
        return Err("Missing required split: base APK cannot stand alone".into());
    }
    let available: BTreeSet<_> = rules.iter().flat_map(|r| &r.provided_types).collect();
    let mut pending = BTreeMap::new();
    let mut dependents: BTreeMap<&str, Vec<&str>> = BTreeMap::new();
    for r in rules {
        if let Some(t) = r.required_types.iter().find(|t| !available.contains(t)) {
            return Err(format!("Missing required split type: {t}"));
        }
        if pending
            .insert(r.split.as_str(), r.dependencies.len())
            .is_some()
        {
            return Err("Duplicate split".into());
        }
        for target in &r.dependencies {
            dependents.entry(target).or_default().push(&r.split);
        }
    }
    if let Some(name) = dependents.keys().find(|name| !pending.contains_key(*name)) {
        return Err(format!("Missing required split: {name}"));
    }
    // Iterative topological traversal also rejects self-dependencies.
    let mut ready: Vec<_> = pending
        .iter()
        .filter_map(|(&k, &n)| (n == 0).then_some(k))
        .collect();
    while let Some(name) = ready.pop() {
        for child in dependents.remove(name).unwrap_or_default() {
            let count = pending.get_mut(child).unwrap();
            *count -= 1;
            if *count == 0 {
                ready.push(child);
            }
        }
    }
    if pending.values().any(|&n| n != 0) {
        return Err("Cyclic split dependency".into());
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    fn read(attrs: &[(&str, &str)]) -> R<Rule> {
        Rule::read(&Node {
            tag: "manifest".into(),
            attrs: attrs
                .iter()
                .map(|(k, v)| (k.to_string(), v.to_string()))
                .collect(),
            children: vec![],
        })
    }

    #[test]
    fn type_lists_are_exact_bounded_and_case_sensitive() {
        let base = || {
            read(&[(
                "android:requiredSplitTypes",
                " base__abi , base__density,base__abi",
            )])
            .unwrap()
        };
        let config = |s| read(&[("split", "device"), ("android:splitTypes", s)]).unwrap();
        assert!(validate(&[base(), config("base__abi,base__density")]).is_ok());
        assert!(validate(&[base(), config("base__ABI,base__density")]).is_err());
        assert!(validate(&[base()]).is_err());
        for invalid in ["x,,y", "../x", "@0x7f00001", " ", &"x".repeat(256)] {
            assert!(read(&[("android:splitTypes", invalid)]).is_err());
        }
        assert!(read(&[("android:isSplitRequired", "unknown")]).is_err());
        let required = || read(&[("android:isSplitRequired", "true")]).unwrap();
        assert!(validate(&[required()]).is_err());
        assert!(validate(&[required(), config("extra")]).is_ok());
    }

    #[test]
    fn detects_missing_and_cyclic_configuration_targets_without_recursion() {
        let part = |name, target| read(&[("split", name), ("configForSplit", target)]).unwrap();
        let base = || read(&[]).unwrap();
        assert!(validate(&[base(), part("cfg", "feature"), part("feature", "")]).is_ok());
        assert!(validate(&[base(), part("cfg", "feature")]).is_err());
        assert!(validate(&[base(), part("cfg", "cfg")]).is_err());
        assert!(validate(&[base(), part("cfg", "child"), part("child", "cfg")]).is_err());
        let mut chain = vec![base()];
        for n in 1..1024 {
            let mut r = Rule {
                split: n.to_string(),
                ..Default::default()
            };
            if n > 1 {
                r.dependencies.insert((n - 1).to_string());
            }
            chain.push(r);
        }
        assert!(validate(&chain).is_ok());
    }
}
