//! Read the supported subset of google/bundletool 1.18.3 src/main/proto/commands.proto.
//! The unsigned index groups files only. APK manifests and signers remain authoritative.
use super::*;
use prost::Message;
use std::collections::BTreeMap;
pub(super) mod delivery;

#[derive(Clone, Message)]
struct Index {
    #[prost(message, repeated, tag = "1")]
    variants: Vec<Variant>,
    #[prost(string, tag = "4")]
    package: String,
}
#[derive(Clone, Message)]
struct Variant {
    #[prost(bytes, tag = "1")]
    targeting: Vec<u8>,
    #[prost(message, repeated, tag = "2")]
    sets: Vec<Module>,
    #[prost(uint32, tag = "3")]
    number: u32,
}
#[derive(Clone, Message)]
struct Module {
    #[prost(message, optional, tag = "1")]
    metadata: Option<delivery::Metadata>,
    #[prost(message, repeated, tag = "2")]
    files: Vec<Part>,
}
#[derive(Clone, Message)]
struct Part {
    #[prost(bytes, tag = "1")]
    targeting: Vec<u8>,
    #[prost(string, tag = "2")]
    path: String,
    #[prost(message, optional, tag = "3")]
    split: Option<Split>,
    #[prost(bytes, optional, tag = "4")]
    standalone: Option<Vec<u8>>,
}
#[derive(Clone, Message)]
struct Split {
    #[prost(string, tag = "1")]
    id: String,
}

pub(super) fn verify(set: Set<'_>, bytes: &[u8]) -> R<Value> {
    let index = Index::decode(bytes).map_err(|_| "Invalid APKS toc.pb")?;
    if !valid(&index.package) || !(1..=128).contains(&index.variants.len()) {
        return Err("Invalid APKS package or variant count".into());
    }
    let mut available = BTreeMap::new();
    for (i, file) in set.files.into_iter().enumerate() {
        if available
            .insert(file["name"].as_str().unwrap().to_owned(), (i, file))
            .is_some()
        {
            return Err("Duplicate APKS path".into());
        }
    }
    let mut seen = BTreeSet::new();
    let mut variants = Vec::new();
    let mut all = Vec::new();
    let mut common = None;
    for variant in index.variants {
        let number = variant.number;
        if !seen.insert(number) || variant.sets.is_empty() {
            return Err("Invalid or duplicate APKS variant".into());
        }
        let folder = tempfile::tempdir_in(set.dir).map_err(err)?;
        let mut group = Set {
            dir: folder.path(),
            files: vec![],
            bytes: 0,
            skipped: 0,
        };
        let mut standalone = false;
        let modules = delivery::describe(&variant.sets)?;
        for module in variant.sets {
            let name = module.metadata.as_ref().unwrap().name.as_str();
            if module.files.is_empty() {
                return Err("Empty APKS module".into());
            }
            for part in module.files {
                let id = match (part.split, part.standalone) {
                    (Some(split), None) => split.id,
                    (None, Some(_)) => {
                        standalone = true;
                        String::new()
                    }
                    _ => return Err("Unsupported APKS metadata".into()),
                };
                let (i, mut file) = available
                    .remove(&part.path)
                    .ok_or("Missing or repeated APKS path")?;
                file["variant"] = json!(number);
                file["targeting"] = delivery::target(&part.targeting, false);
                file["module"] = json!(name);
                file["declaredSplit"] = json!(id);
                fs::rename(
                    set.dir.join(format!("part-{i}")),
                    group.dir.join(format!("part-{}", group.files.len())),
                )
                .map_err(err)?;
                group.bytes += file["bytes"].as_u64().unwrap();
                group.files.push(file);
            }
        }
        if standalone && group.files.len() != 1 {
            return Err("Ambiguous standalone APKS variant".into());
        }
        let result = group.verify("APKS")?;
        let files = result["files"].as_array().unwrap();
        if result["package"] != index.package
            || files.iter().any(|f| f["split"] != f["declaredSplit"])
        {
            return Err("APKS index and manifest disagree".into());
        }
        let checked = &result["verification"];
        let identity = json!({"versionCode":checked["versionCode"],"versionCodeMajor":checked["versionCodeMajor"],"signers":checked["signers"]});
        if common.get_or_insert(identity.clone()) != &identity {
            return Err("APKS variant version or signer mismatch".into());
        }
        all.extend_from_slice(files);
        variants.push(json!({"number":number,"standalone":standalone,"count":files.len(),"verification":checked,"modules":modules,"targeting":delivery::target(&variant.targeting,true)}));
    }
    if !available.is_empty() {
        return Err("Unlisted APKS files".into());
    }
    let verification = if variants.len() == 1 {
        variants[0]["verification"].clone()
    } else {
        common.unwrap()
    };
    Ok(
        json!({"mode":"inspect_archive","format":"APKS","package":index.package,"bytes":set.bytes,"files":all,"skipped":set.skipped,"variants":variants,"verification":verification}),
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn invalid_toc() {
        let folder = tempfile::tempdir().unwrap();
        let check = |bytes: &[u8]| {
            verify(
                Set {
                    dir: folder.path(),
                    files: vec![],
                    bytes: 0,
                    skipped: 0,
                },
                bytes,
            )
            .unwrap_err()
        };
        assert!(check(&[255]).contains("Invalid APKS"));
        let mut ix = Index {
            package: "org.trim.lab0".into(),
            variants: vec![Variant::default()],
        };
        assert!(check(&ix.encode_to_vec()).contains("variant"));
        ix.variants[0].sets.push(Module {
            metadata: Some(delivery::Metadata::base()),
            ..Default::default()
        });
        assert!(check(&ix.encode_to_vec()).contains("Empty"));
        ix.variants[0].sets[0].files.push(Part::default());
        assert!(check(&ix.encode_to_vec()).contains("Unsupported"));
        ix.variants[0].sets[0].files[0].standalone = Some(vec![]);
        assert!(check(&ix.encode_to_vec()).contains("Missing"));
    }

    #[test]
    #[ignore = "Run docs/build-apk-corpus.py and docs/build-bundle-corpus.py"]
    fn signed_bundletool() {
        let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("target/apk-corpus");
        let work = tempfile::tempdir().unwrap();
        let dir = work.path();
        let load = |name: &str| fs::read(root.join(format!("{name}.apk"))).unwrap();
        let sample = load("sample0");
        let multi = load("multi-base");
        let mut index = Index {
            package: "org.trim.lab0".into(),
            variants: ["first.apk", "second.apk"]
                .into_iter()
                .enumerate()
                .map(|(i, name)| Variant {
                    targeting: vec![],
                    number: i as u32,
                    sets: vec![Module {
                        metadata: Some(delivery::Metadata::base()),
                        files: vec![Part {
                            targeting: vec![],
                            path: name.into(),
                            standalone: Some(vec![]),
                            split: None,
                        }],
                    }],
                })
                .collect(),
        };
        let reject = |ix: &Index, other: &[u8], reason: &str| {
            let path = dir.join("negative.apks");
            super::super::tests::write_zip(
                &path,
                &[
                    ("toc.pb", &ix.encode_to_vec()),
                    ("first.apk", &sample),
                    ("second.apk", other),
                ],
            );
            let message = inspect(dir, &[path]).unwrap_err();
            assert!(message.contains(reason), "{message}");
        };
        reject(&index, &multi, "version or signer");
        reject(&index, &load("new-base"), "version or signer");
        index.variants[1].number = 0;
        reject(&index, &sample, "duplicate");
        index.variants.pop();
        reject(&index, &sample, "Unlisted");
        index.variants[0].sets[0].files[0] = Part {
            targeting: vec![],
            path: "first.apk".into(),
            split: Some(Split {
                id: "config.fr".into(),
            }),
            standalone: None,
        };
        reject(&index, &sample, "manifest disagree");
        for (name, n, count) in [
            ("lab19-default", 4, 10),
            ("lab26-default", 3, 9),
            ("lab19-universal", 1, 1),
        ] {
            let path = root.join(format!("{name}.apks"));
            let report = inspect(work.path(), &[path]).unwrap();
            assert_eq!(report["package"], "org.trim.lab0");
            assert_eq!(report["files"].as_array().unwrap().len(), count);
            assert_eq!(report["skipped"], 0);
            let variants = report["variants"].as_array().unwrap();
            assert_eq!(variants.len(), n);
            for v in variants {
                assert_eq!(v["modules"][0]["name"], "base");
                assert_eq!(v["modules"][0]["delivery"], "install-time");
                assert_eq!(v["modules"][0]["conditional"], false);
                let standalone = v["standalone"] == true;
                assert_eq!(standalone, name.starts_with("lab19") && v["number"] == 0);
                assert_eq!(v["count"], if standalone { 1 } else { 3 });
                if !standalone {
                    assert_eq!(
                        v["verification"]["splitNames"],
                        json!(["config.fr", "config.ru"])
                    );
                }
            }
        }
    }
}
