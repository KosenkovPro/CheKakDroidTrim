use super::*;
use std::collections::BTreeSet;
use std::io::Read;
use trim_core::manifest::{Node, parse};

fn read(path: &Path) -> R<Node> {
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
        let mut part = if op == "apk_manifest" {
            json!({"manifest":root})
        } else {
            summarize(p, &root)
        };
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
    Ok(json!({"mode":op,"package":p,"profile":user,"parts":parts}))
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
