//! Verify a locally selected APK set without enrolling it as a device backup.
mod apkm;
pub mod selection;
mod toc;
mod xapk;
use super::*;
use std::collections::BTreeSet;
use std::io::Read;

const MAX_BYTES: u64 = 16 * 1024 * 1024 * 1024;
const MAX_PARTS: usize = 1024;

fn decimal(value: &Value) -> Option<u32> {
    match value {
        Value::Number(n) => n.as_u64().and_then(|v| u32::try_from(v).ok()),
        Value::String(s) if s.bytes().all(|b| b.is_ascii_digit()) => s.parse().ok(),
        _ => None,
    }
}

fn check_sdk(claim: Option<&Value>, report: &Value, key: &str) -> R<Option<u32>> {
    let Some(value) = claim else { return Ok(None) };
    let api = decimal(value)
        .filter(|n| *n > 0)
        .ok_or("Invalid archive SDK field")?;
    if Some(api) != decimal(&report["files"][0][key]) {
        return Err(format!(
            "Archive {key} differs from base APK or is unverifiable"
        ));
    }
    Ok(Some(api))
}

pub fn choose(dir: &Path) -> R<Value> {
    #[cfg(windows)]
    let paths = picker::apks(MAX_PARTS)?;
    #[cfg(not(windows))]
    let paths = rfd::FileDialog::new()
        .add_filter(
            "APK / split / APKS / APKM / XAPK",
            &["apk", "apks", "apkm", "xapk"],
        )
        .pick_files()
        .ok_or("cancelled")?;
    if stopped() {
        return Err("cancelled".into());
    }
    inspect(dir, &paths)
}

fn regular(path: &Path) -> R<fs::File> {
    let info = fs::symlink_metadata(path).map_err(err)?;
    if !info.is_file() || info.len() > MAX_BYTES {
        return Err("Expected a regular file up to 16 GiB".into());
    }
    fs::File::open(path).map_err(err)
}

struct Set<'a> {
    dir: &'a Path,
    files: Vec<Value>,
    bytes: u64,
    skipped: usize,
}

impl Set<'_> {
    fn add(&mut self, name: &str, len: u64, mut input: impl Read) -> R<()> {
        if len == 0
            || len > MAX_BYTES - self.bytes
            || self.files.len() >= MAX_PARTS
            || name.len() > 1024
        {
            return Err("APK set exceeds limits or contains an empty APK".into());
        }
        let mut out = fs::File::create_new(self.dir.join(format!("part-{}", self.files.len())))
            .map_err(err)?;
        let mut hash = Sha256::new();
        let mut buf = vec![0; 128 * 1024];
        let mut size = 0;
        loop {
            if stopped() {
                return Err("cancelled".into());
            }
            let n = input.read(&mut buf).map_err(err)?;
            if n == 0 {
                break;
            }
            size += n as u64;
            if size > len {
                return Err("APK exceeds declared size".into());
            }
            out.write_all(&buf[..n]).map_err(err)?;
            hash.update(&buf[..n]);
        }
        if size != len {
            return Err("Incomplete APK".into());
        }
        self.bytes += size;
        self.files
            .push(json!({"name":name,"bytes":size,"sha256":format!("{:x}",hash.finalize())}));
        Ok(())
    }
    fn container(mut self, path: &Path, format: &str) -> R<Value> {
        let mut index = None;
        let metadata = match format {
            "APKS" => "toc.pb",
            "APKM" => "info.json",
            "XAPK" => "manifest.json",
            _ => "",
        };
        let mut zip = zip::ZipArchive::new(regular(path)?).map_err(err)?;
        if zip.len() > 8192 || zip.has_overlapping_files().map_err(err)? {
            return Err("Oversized or overlapping ZIP index".into());
        }
        for i in 0..zip.len() {
            if stopped() {
                return Err("cancelled".into());
            }
            let entry = zip.by_index(i).map_err(err)?;
            let name = entry.name().to_owned();
            if name.len() > 1024
                || entry.is_symlink()
                || entry.enclosed_name().is_none()
                || name.contains(['\\', ':'])
                || name.split('/').any(|s| s == "..")
                || name.chars().any(char::is_control)
            {
                return Err("Unsafe ZIP entry".into());
            }
            if entry.is_dir() {
                continue;
            }
            if name.to_ascii_lowercase().ends_with(".apk") {
                self.add(&name, entry.size(), entry)?;
            } else if name == metadata && !metadata.is_empty() {
                if index.is_some() || entry.size() > 512 * 1024 {
                    return Err("Repeated or oversized archive index".into());
                }
                let mut buf = Vec::new();
                entry
                    .take(512 * 1024 + 1)
                    .read_to_end(&mut buf)
                    .map_err(err)?;
                if buf.len() > 512 * 1024 {
                    return Err("Oversized archive index".into());
                }
                index = Some(buf);
            } else {
                self.skipped += 1;
            }
        }
        match (format, index) {
            ("APKS", Some(bytes)) => toc::verify(self, &bytes),
            ("APKM", Some(bytes)) => apkm::verify(&bytes, self.verify(format)?),
            ("XAPK", Some(bytes)) => xapk::verify(&mut zip, &bytes, self.verify(format)?),
            _ => self.verify(format),
        }
    }
    fn verify(mut self, format: &str) -> R<Value> {
        let mut base = None;
        let mut package = String::new();
        let mut splits = BTreeSet::new();
        for (i, file) in self.files.iter_mut().enumerate() {
            if stopped() {
                return Err("cancelled".into());
            }
            let root = apk_manifest::read(&self.dir.join(format!("part-{i}")))?;
            let split = root.attrs.get("split").cloned().unwrap_or_default();
            if split.is_empty() {
                if base.replace(i).is_some() {
                    return Err("Multiple base APKs or variants. Select one set".into());
                }
                package = root
                    .attrs
                    .get("package")
                    .filter(|p| valid(p))
                    .ok_or("Invalid APK package")?
                    .clone();
            } else if !splits.insert(split.clone()) {
                return Err("Duplicate split".into());
            }
            file["split"] = json!(split);
            if file.get("module").is_some()
                || (matches!(format, "APKM" | "XAPK") && split.is_empty())
            {
                let sdk = root.children.iter().find(|c| c.tag == "uses-sdk");
                file["minSdk"] = json!(sdk.and_then(|c| c.attrs.get("android:minSdkVersion")));
                if format == "XAPK" {
                    file["targetSdk"] =
                        json!(sdk.and_then(|c| c.attrs.get("android:targetSdkVersion")));
                }
            }
            if file.get("module").is_some() {
                file["requiresSplits"] = json!(
                    root.children
                        .iter()
                        .filter(|c| c.tag == "uses-split")
                        .filter_map(|c| c.attrs.get("android:name"))
                        .chain(root.attrs.get("configForSplit"))
                        .filter(|id| !id.is_empty())
                        .collect::<BTreeSet<_>>()
                );
            }
        }
        let base = base.ok_or("Missing base APK")?;
        self.files.swap(0, base);
        for i in 0..self.files.len() {
            let src = if i == 0 {
                base
            } else if i == base {
                0
            } else {
                i
            };
            fs::rename(
                self.dir.join(format!("part-{src}")),
                self.dir.join(format!("{i}.apk")),
            )
            .map_err(err)?;
        }
        let checked = archive::check_parts(self.dir, &package, self.files.len())?;
        Ok(
            json!({"mode":"inspect_archive","format":format,"package":package,"files":self.files,"bytes":self.bytes,"skipped":self.skipped,"verification":checked}),
        )
    }
}
fn inspect(dir: &Path, paths: &[PathBuf]) -> R<Value> {
    if paths.is_empty() || paths.len() > MAX_PARTS {
        return Err("Select 1–1024 files".into());
    }
    let tmp = tempfile::tempdir_in(dir).map_err(err)?;
    let mut set = Set {
        dir: tmp.path(),
        files: vec![],
        bytes: 0,
        skipped: 0,
    };
    let ext = |path: &Path| {
        path.extension()
            .and_then(|e| e.to_str())
            .unwrap_or_default()
            .to_ascii_uppercase()
    };
    let format = ext(&paths[0]);
    match format.as_str() {
        "APK" => {
            for path in paths {
                if ext(path) != "APK" {
                    return Err("Select only APKs or one container".into());
                }
                let file = regular(path)?;
                set.add(
                    path.file_name()
                        .and_then(|s| s.to_str())
                        .ok_or("APK filename")?,
                    file.metadata().map_err(err)?.len(),
                    file,
                )?;
            }
            set.verify(if paths.len() > 1 { "split" } else { "APK" })
        }
        "APKS" | "APKM" | "XAPK" if paths.len() == 1 => set.container(&paths[0], &format),
        _ => Err("Select APK files or one APKS, APKM or XAPK".into()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use zip::{ZipWriter, write::SimpleFileOptions};
    // The process-wide stop flag belongs to a single desktop process.
    // Run this test in an isolated test executable, never alongside other cases.
    #[test]
    #[ignore = "Run by exact name in a separate process"]
    fn cancel_all_formats() {
        let root = tempfile::tempdir().unwrap();
        let stage = tempfile::tempdir_in(root.path()).unwrap();
        let base = root.path().join("base.apk");
        let split = root.path().join("config.apk");
        fs::write(&base, b"example").unwrap();
        fs::write(&split, b"second").unwrap();
        let mut cases = vec![vec![base.clone()], vec![base, split]];
        for ext in ["apks", "apkm", "xapk"] {
            let path = root.path().join(format!("bundle.{ext}"));
            write_zip(&path, &[("base.apk", b"example")]);
            cases.push(vec![path]);
        }
        crate::cancel();
        for paths in cases {
            assert_eq!(inspect(stage.path(), &paths).unwrap_err(), "cancelled");
            assert_eq!(fs::read_dir(stage.path()).unwrap().count(), 0);
        }
    }

    pub(super) fn write_zip(path: &Path, entries: &[(&str, &[u8])]) {
        let mut zip = ZipWriter::new(fs::File::create(path).unwrap());
        for (name, data) in entries {
            zip.start_file(*name, SimpleFileOptions::default()).unwrap();
            zip.write_all(data).unwrap();
        }
        zip.finish().unwrap();
    }
    #[test]
    #[ignore = "Run python docs/build-apk-corpus.py first"]
    fn signed_corpus_formats() {
        let tmp = tempfile::tempdir().unwrap();
        let dir = tmp.path();
        let apk = |name: &str| {
            Path::new(env!("CARGO_MANIFEST_DIR"))
                .join("target/apk-corpus")
                .join(format!("{name}.apk"))
        };
        let base = apk("sample0");
        let files = [apk("split2"), apk("split1"), base.clone()];
        let single = inspect(dir, &[base]).unwrap();
        assert_eq!(single["format"], "APK");
        let reference = inspect(dir, &files).unwrap();
        assert_eq!(reference["format"], "split");
        assert_eq!(
            reference["verification"]["splitNames"],
            json!(["config.en", "config.fr"])
        );
        let parts = files.map(|p| fs::read(p).unwrap());
        for (format, meta) in [
            ("APKS", "note.txt"),
            ("APKM", "note.txt"),
            ("XAPK", "note.txt"),
        ] {
            let input = dir.join(format!("fixture.{format}"));
            write_zip(
                &input,
                &[
                    (meta, b"{}"),
                    ("fr.apk", &parts[0]),
                    ("en.apk", &parts[1]),
                    ("base.apk", &parts[2]),
                ],
            );
            let result = inspect(dir, &[input]).unwrap();
            assert_eq!(result["format"], format);
            assert_eq!(result["skipped"], 1);
            assert_eq!(result["verification"], reference["verification"]);
            for i in 0..3 {
                assert_eq!(
                    result["files"][i]["sha256"],
                    reference["files"][i]["sha256"]
                );
            }
        }
        let bundle = dir.join("indexed.apkm");
        let index =
            br#"{"apkm_version":5,"pname":"org.trim.lab0","versioncode":"100","min_api":"26"}"#;
        write_zip(
            &bundle,
            &[
                ("info.json", index),
                ("split_config.fr.apk", &parts[0]),
                ("icon.png", b"data"),
                ("split_config.en.apk", &parts[1]),
                ("base.apk", &parts[2]),
            ],
        );
        let checked = inspect(dir, &[bundle]).unwrap();
        assert_eq!(checked["apkm"]["minSdk"], 26);
        assert_eq!(checked["skipped"], 1);
        assert_eq!(checked["verification"], reference["verification"]);
        let incomplete = inspect(dir, &[apk("sample0"), apk("missing-feature")]).unwrap_err();
        assert!(incomplete.contains("Missing required split"));
    }
    #[test]
    fn rejects_broken_inputs() {
        let root = tempfile::tempdir().unwrap();
        let dir = root.path();
        let path = dir.join("input.apks");
        let check = || inspect(dir, std::slice::from_ref(&path)).unwrap_err();
        fs::write(&path, b"broken").unwrap();
        assert!(!check().is_empty());
        write_zip(&path, &[("../outside.apk", b"unsafe")]);
        assert_eq!(check(), "Unsafe ZIP entry");
        write_zip(&path, &[("manifest.json", b"{}")]);
        assert_eq!(check(), "Missing base APK");
        write_zip(&path, &[("base.apk", b"")]);
        assert!(check().contains("empty"));
        write_zip(&path, &[("base.apk", b"not an APK")]);
        assert!(!check().is_empty());
        assert!(inspect(dir, &[path.clone(), path]).is_err());
        assert_eq!(fs::read_dir(dir).unwrap().count(), 1);
    }
    #[test]
    fn checks_stream_limits() {
        for (bytes, len, reason) in [
            (0, 2, "exceeds"),
            (0, 4, "Incomplete"),
            (MAX_BYTES, 3, "limits"),
        ] {
            let root = tempfile::tempdir().unwrap();
            let mut set = Set {
                dir: root.path(),
                files: vec![],
                bytes,
                skipped: 0,
            };
            assert!(
                set.add("a.apk", len, &b"abc"[..])
                    .unwrap_err()
                    .contains(reason)
            );
            assert!(set.files.is_empty());
        }
    }

    #[test]
    #[ignore = "Requires two offline API 36 lab generations and Android SDK build tools"]
    fn lab_formats() {
        let dir = PathBuf::from(std::env::var_os("TRIM_LAB_ROOT").unwrap());
        let tmp = tempfile::tempdir().unwrap();
        let work = tmp.path();
        let stage = |id: &str, serial: &str, p: &str| {
            let path = work.join(id);
            fs::create_dir(&path).unwrap();
            let m = vault::portable_stage(&dir, serial, 0, p, id, &path).unwrap();
            (path, m)
        };
        let (egg, _) = stage("1797818272843", "emulator-5584", "com.android.egg");
        let single = inspect(work, &[egg.join("0.apk")]).unwrap();
        assert_eq!(single["package"], "com.android.egg");
        assert_eq!(single["format"], "APK");
        let (split, m) = stage("1797801667672", "emulator-5588", "com.android.vending");
        let files: Vec<_> = (0..7)
            .rev()
            .map(|i| split.join(format!("{i}.apk")))
            .collect();
        assert!(
            inspect(work, &files[..6])
                .unwrap_err()
                .contains("Missing base")
        );
        assert!(
            inspect(work, &[files[0].clone(), files[0].clone()])
                .unwrap_err()
                .contains("Duplicate split")
        );
        assert!(
            inspect(work, &[files[6].clone(), egg.join("0.apk")])
                .unwrap_err()
                .contains("Multiple base")
        );
        let checked = inspect(work, &files).unwrap();
        assert_eq!(checked["format"], "split");
        assert_eq!(checked["package"], "com.android.vending");
        assert_eq!(checked["files"][0]["sha256"], m["files"][0]["sha256"]);
        assert_eq!(
            checked["verification"]["splitNames"]
                .as_array()
                .unwrap()
                .len(),
            6
        );
        for (format, extra) in [
            ("APKS", "note.txt"),
            ("APKM", "note.txt"),
            ("XAPK", "note.txt"),
        ] {
            let path = work.join(format!("input.{format}"));
            let mut zip = ZipWriter::new(fs::File::create(&path).unwrap());
            let options =
                SimpleFileOptions::default().compression_method(zip::CompressionMethod::Stored);
            zip.start_file(extra, options).unwrap();
            zip.write_all(b"{}").unwrap();
            for (i, file) in files.iter().enumerate() {
                zip.start_file(format!("parts/{i}.apk"), options).unwrap();
                std::io::copy(&mut fs::File::open(file).unwrap(), &mut zip).unwrap();
            }
            drop(zip.finish().unwrap());
            let v = inspect(work, &[path]).unwrap();
            assert_eq!(v["format"], format);
            assert_eq!(v["skipped"], 1);
            assert_eq!(v["verification"], checked["verification"]);
            assert_eq!(v["bytes"], 72498058);
            for i in 0..7 {
                assert_eq!(v["files"][i]["sha256"], checked["files"][i]["sha256"])
            }
            eprintln!("{format} signatures and 7 SHA-256 digests match");
        }
    }
}
