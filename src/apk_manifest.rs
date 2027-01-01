use super::*;
use std::collections::BTreeSet;
use std::io::Read;
use trim_core::manifest::{Node, parse};
pub(crate) mod splits;

pub(super) fn read(path: &Path) -> R<Node> {
    let mut zip = zip::ZipArchive::new(fs::File::open(path).map_err(err)?).map_err(err)?;
    let mut buf = vec![];
    zip.by_name("AndroidManifest.xml")
        .map_err(err)?
        .take(8 * 1024 * 1024 + 1)
        .read_to_end(&mut buf)
        .map_err(err)?;
    parse(&buf)
}

fn class_name(package: &str, name: &str) -> String {
    if name.starts_with('.') {
        format!("{package}{name}")
    } else if !name.contains('.') {
        format!("{package}.{name}")
    } else {
        name.into()
    }
}

fn summarize(p: &str, root: &Node) -> Value {
    let mut components = vec![];
    let mut declarations = vec![];
    for child in &root.children {
        if child.tag != "application" {
            declarations.push(child);
            continue;
        }
        for item in &child.children {
            if !matches!(
                item.tag.as_str(),
                "activity" | "activity-alias" | "receiver" | "service" | "provider"
            ) {
                if matches!(
                    item.tag.as_str(),
                    "library"
                        | "uses-library"
                        | "uses-native-library"
                        | "uses-static-library"
                        | "uses-sdk-library"
                        | "static-library"
                ) {
                    declarations.push(item)
                }
                continue;
            }
            let name = item.attrs.get("android:name").map(|n| class_name(p, n));
            let filters: Vec<_> = item
                .children
                .iter()
                .filter(|e| e.tag == "intent-filter")
                .collect();
            let authorities: Vec<_> = item
                .attrs
                .get("android:authorities")
                .into_iter()
                .flat_map(|x| x.split(';'))
                .filter(|x| !x.is_empty())
                .collect();
            components.push(json!({"kind":item.tag,"name":name,"attrs":item.attrs,"authorities":authorities,"filters":filters}));
        }
    }
    json!({"components":components,"declarations":declarations,"attrs":root.attrs})
}

pub fn inspect(dir: &Path, files: Vec<Value>, p: &str, user: u32, op: &str) -> R<Value> {
    let mut splits = BTreeSet::new();
    let mut version = None;
    let mut parts = vec![];
    let mut rules = Vec::new();
    let mut total = 0;
    for (i, file) in files.into_iter().enumerate() {
        if stopped() {
            return Err("cancelled".into());
        }
        let root = read(&dir.join(format!("{i}.apk")))?;
        let split = root.attrs.get("split").cloned().unwrap_or_default();
        let v = (
            root.attrs.get("android:versionCodeMajor").cloned(),
            root.attrs.get("android:versionCode").cloned(),
        );
        if root.attrs.get("package").map(String::as_str) != Some(p)
            || (i == 0) != split.is_empty()
            || !splits.insert(split.clone())
            || version.as_ref().is_some_and(|prev| prev != &v)
        {
            return Err(format!(
                "Manifest package, version or split mismatch in part {i}"
            ));
        }
        version = Some(v);
        let mut part = if matches!(op, "apk_identity" | "archive_identity") {
            json!({"version":version})
        } else if op == "apk_manifest" {
            json!({"manifest":root})
        } else {
            summarize(p, &root)
        };
        if op == "archive_identity" {
            let rule = splits::Rule::read(&root)?;
            total += serde_json::to_vec(&rule).map_err(err)?.len();
            rules.push(rule);
        }
        part["split"] = json!(split);
        part["file"] = file;
        total += serde_json::to_vec(&part).map_err(err)?.len();
        if total > 16 * 1024 * 1024 {
            return Err("Manifest report exceeds 16 MiB".into());
        }
        parts.push(part);
    }
    if parts.is_empty() {
        return Err("Missing base APK".into());
    }
    let mut result = json!({"mode":op,"package":p,"profile":user});
    if op == "archive_identity" {
        splits::validate(&rules)?;
        result["splitRules"] = json!(rules);
    }
    result["parts"] = Value::Array(parts);
    Ok(result)
}

#[cfg(test)]
mod tests {
    use super::*;
    fn node(tag: &str, attrs: &[(&str, &str)], children: Vec<Node>) -> Node {
        Node {
            tag: tag.into(),
            attrs: attrs
                .iter()
                .map(|(k, v)| (k.to_string(), v.to_string()))
                .collect(),
            children,
        }
    }
    #[test]
    fn distinguishes_queries_from_exported_components() {
        let provider = node(
            "provider",
            &[
                ("android:name", ".Data"),
                ("android:authorities", "one;two"),
            ],
            vec![],
        );
        let service = node(
            "service",
            &[("android:name", "Sync")],
            vec![node(
                "intent-filter",
                &[],
                vec![node("action", &[("android:name", "demo")], vec![])],
            )],
        );
        let root = node(
            "manifest",
            &[],
            vec![
                node("queries", &[], vec![node("provider", &[], vec![])]),
                node("application", &[], vec![provider, service]),
            ],
        );
        let v = summarize("com.test", &root);
        assert_eq!(v["components"].as_array().unwrap().len(), 2);
        assert_eq!(v["components"][0]["authorities"], json!(["one", "two"]));
        assert_eq!(v["components"][0]["name"], "com.test.Data");
        assert_eq!(v["components"][1]["name"], "com.test.Sync");
        assert_eq!(
            v["components"][1]["filters"][0]["children"][0]["attrs"]["android:name"],
            "demo"
        );
        assert_eq!(v["declarations"][0]["tag"], "queries");
    }
}

#[cfg(test)]
mod split_validation {
    use super::*;
    use std::io::Write;
    fn words(fields: &[u32]) -> Vec<u8> {
        fields.iter().flat_map(|x| x.to_le_bytes()).collect()
    }
    // Tiny, generated AXML with typed versionCode and literal package/split.
    fn apk(dir: &Path, i: usize, version: u32, split: &str) {
        let names = [
            "manifest",
            "package",
            "demo",
            "http://schemas.android.com/apk/res/android",
            "versionCode",
            "split",
            split,
        ];
        let mut strings = Vec::new();
        let mut offsets = vec![];
        for name in names {
            offsets.push(strings.len() as u32);
            strings.extend([name.len() as u8; 2]);
            strings.extend(name.as_bytes());
            strings.push(0);
        }
        while strings.len() % 4 != 0 {
            strings.push(0)
        }
        let pool = 56 + strings.len() as u32;
        let none = u32::MAX;
        let mut buf = words(&[
            0x80003,
            8 + pool + 96 + 24,
            0x1c0001,
            pool,
            7,
            0,
            256,
            56,
            0,
        ]);
        buf.extend(words(&offsets));
        buf.extend(strings);
        buf.extend(words(&[
            0x100102, 96, 1, none, none, 0, 0x140014, 3, 0, none, 1, 2, 0x03000008, 2, 3, 4, none,
            0x10000008, version, none, 5, 6, 0x03000008, 6, 0x100103, 24, 1, none, none, 0,
        ]));
        let mut writer =
            zip::ZipWriter::new(fs::File::create(dir.join(format!("{i}.apk"))).unwrap());
        writer
            .start_file(
                "AndroidManifest.xml",
                zip::write::SimpleFileOptions::default(),
            )
            .unwrap();
        writer.write_all(&buf).unwrap();
        writer.finish().unwrap();
    }
    #[test]
    fn rejects_different_versions_duplicate_splits_and_missing_parts() {
        let dir = tempfile::tempdir().unwrap();
        let run = |n| {
            inspect(
                dir.path(),
                vec![Value::Null; n],
                "demo",
                0,
                "apk_components",
            )
        };
        let scan = |ids: &[usize]| {
            let paths: Vec<_> = ids
                .iter()
                .map(|i| dir.path().join(format!("{i}.apk")))
                .collect();
            privacy_scan::files(&paths)
        };
        apk(dir.path(), 0, 1, "");
        assert!(run(2).is_err());
        apk(dir.path(), 1, 2, "en");
        assert!(scan(&[0, 1]).is_err());
        assert!(run(2).unwrap_err().contains("mismatch"));
        apk(dir.path(), 1, 1, "en");
        assert_eq!(run(2).unwrap()["parts"][1]["split"], "en");
        assert_eq!(scan(&[1, 0]).unwrap()["parts"][1]["split"], "en");
        assert!(scan(&[1]).is_err());
        apk(dir.path(), 2, 1, "en");
        assert!(scan(&[0, 1, 2]).is_err());
        assert!(run(3).unwrap_err().contains("mismatch"));
    }
}
