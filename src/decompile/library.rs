use super::*;
use std::collections::BTreeMap;
use zip::{ZipWriter, write::SimpleFileOptions};

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Request {
    package: String,
    user: u32,
    run: String,
    action: String,
    query: Option<String>,
    offset: Option<usize>,
    variant: Option<String>,
    index: Option<usize>,
}

fn inside(root: &Path, path: &Path) -> R<PathBuf> {
    let resolved = path.canonicalize().map_err(err)?;
    if !resolved.starts_with(root) {
        return Err("Outside source cache".into());
    }
    Ok(resolved)
}

pub(super) fn folder(dir: &Path, s: &str, user: u32, package: &str, id: &str) -> R<PathBuf> {
    if id.len() != 64 || !id.bytes().all(|c| c.is_ascii_hexdigit()) || !valid(package) {
        return Err("Invalid run".into());
    }
    let base = scope(dir, s, user, package);
    let canonical = dir.canonicalize().map_err(err)?;
    let expected = canonical
        .join(base.strip_prefix(dir).map_err(err)?)
        .join(id);
    let actual = base.join(id).canonicalize().map_err(err)?;
    if actual != expected {
        return Err("Invalid cache location".into());
    }
    Ok(actual)
}

pub(super) fn load<T: serde::de::DeserializeOwned>(dir: &Path, name: &str) -> R<T> {
    let path = inside(dir, &dir.join(name))?;
    let f = fs::File::open(path).map_err(err)?;
    if f.metadata().map_err(err)?.len() > 128 << 20 {
        return Err("Source metadata limit".into());
    }
    serde_json::from_reader(std::io::BufReader::new(f)).map_err(err)
}

pub(super) fn source(
    dir: &Path,
    name: &str,
    requested: &str,
    issue: &Value,
) -> R<(String, PathBuf)> {
    let variant = match requested {
        "best" => match issue["best"].as_str() {
            Some(v @ ("structured" | "simple" | "inference"))
                if issue["alternatives"]
                    .as_array()
                    .is_some_and(|a| a.iter().any(|e| e["mode"] == v)) =>
            {
                v
            }
            _ => "original",
        },
        other => other,
    };
    let sub = match variant {
        "original" => "java",
        "structured" | "simple" | "inference" | "fallback"
            if issue["alternatives"]
                .as_array()
                .is_some_and(|a| a.iter().any(|e| e["mode"] == variant)) =>
        {
            variant
        }
        _ => return Err("Variant unavailable".into()),
    };
    let name = Path::new(name);
    if name
        .components()
        .any(|p| !matches!(p, std::path::Component::Normal(_)))
        || name.extension().is_none_or(|x| x != "java")
        || name.to_string_lossy().contains(':')
    {
        return Err("Invalid source path".into());
    }
    let root = dir.join(sub);
    if inside(dir, &root)? != root {
        return Err("Variant path".into());
    }
    let path = inside(&root, &root.join(name))?;
    if !path.is_file() || path.extension().is_none_or(|x| x != "java") {
        return Err("Invalid Java file".into());
    }
    Ok((variant.into(), path))
}

// A JADX alias or class name is not an authoritative DEX descriptor.
// Use bounded substring searches, never select an overload automatically.
fn stub_hints(text: &str) -> Vec<Value> {
    let mut hints = Vec::new();
    let mut rename = None;
    for (line_no, line) in text.lines().enumerate() {
        let line = line.trim();
        if let Some(info) = line.strip_prefix("/* JADX INFO: renamed from: ") {
            rename = info
                .split_once(", reason:")
                .map(|(name, _)| (line_no, name));
        }
        let Some(signature) = line
            .strip_prefix("throw new UnsupportedOperationException(\"Method not decompiled: ")
            .and_then(|v| v.strip_suffix("\");"))
        else {
            continue;
        };
        let original = rename.take().filter(|(at, _)| line_no - at <= 8);
        let Some((head, params)) = signature.split_once('(') else {
            continue;
        };
        let Some((owner, alias)) = head.rsplit_once('.') else {
            continue;
        };
        let class = owner.rsplit('.').next().unwrap_or_default();
        let method = original.map_or(alias, |(_, name)| name);
        let valid = |v: &str| {
            !v.is_empty()
                && v.len() <= 256
                && v.chars()
                    .all(|c| c.is_alphanumeric() || matches!(c, '_' | '$' | '-'))
        };
        if !valid(class)
            || !(valid(method) || matches!(method, "<init>" | "<clinit>"))
            || !params.contains("):")
        {
            continue;
        }
        let query = format!("{class};->{method}(");
        hints.push(json!({"query":query,"line":line_no+1,"renamed":original.is_some(),
            "signature":signature.chars().take(640).collect::<String>(),"signatureTruncated":signature.chars().nth(640).is_some()}));
        if hints.len() == 8 {
            break;
        }
    }
    hints
}

struct Library {
    root: PathBuf,
    summary: Value,
    paths: Vec<String>,
    issues: BTreeMap<usize, Value>,
}
impl Library {
    fn open(dir: &Path, s: &str, q: &Request) -> R<Self> {
        let root = folder(dir, s, q.user, &q.package, &q.run)?;
        let summary: Value = load(&root, "summary.json")?;
        let paths: Vec<String> = load(&root, "index.json")?;
        if summary["package"] != q.package
            || summary["profile"] != q.user
            || summary["run"] != q.run
            || paths.is_empty()
            || paths.len() > 500000
            || summary["javaFiles"] != paths.len()
        {
            return Err("Source identity mismatch".into());
        }
        let mut issues = BTreeMap::new();
        for row in load::<Vec<Value>>(&root, "issues.json")? {
            let i = row["index"].as_u64().ok_or("Issue index")? as usize;
            if paths.get(i).is_none_or(|p| row["path"] != *p) || issues.insert(i, row).is_some() {
                return Err("Invalid issue mapping".into());
            }
        }
        if summary["issueFiles"] != issues.len() {
            return Err("Incomplete issue index".into());
        }
        Ok(Self {
            root,
            summary,
            paths,
            issues,
        })
    }
    fn issue(&self, i: usize) -> &Value {
        self.issues.get(&i).unwrap_or(&Value::Null)
    }

    fn quality(&self) -> Value {
        let mut chosen = BTreeMap::<String, usize>::new();
        let mut unresolved = Vec::new();
        let mut passes = BTreeMap::<String, [u64; 3]>::new();
        for (&i, row) in &self.issues {
            let mode = row["best"].as_str().unwrap_or("original");
            *chosen.entry(mode.into()).or_default() += 1;
            if row["bestMarkers"].as_u64().unwrap_or(1) > 0 {
                unresolved.push(json!({"index":i,"path":self.paths[i],"best":mode,"markers":row["bestMarkers"],"stubs":row["bestStubs"]}));
            }
            if let Some(alts) = row["alternatives"].as_array() {
                for a in alts {
                    let counts = passes
                        .entry(a["mode"].as_str().unwrap_or("unknown").into())
                        .or_default();
                    counts[0] += 1;
                    counts[1] += a["markers"].as_u64().unwrap_or(0);
                    counts[2] += a["stubs"].as_u64().unwrap_or(0);
                }
            }
        }
        unresolved.sort_by_key(|r| std::cmp::Reverse((r["stubs"].as_u64(), r["markers"].as_u64())));
        let passes=passes.into_iter().map(|(mode,[files,markers,stubs])|json!({"variant":mode,"files":files,"markers":markers,"stubs":stubs,"instructionsOnly":mode=="fallback"})).collect::<Vec<_>>();
        json!({"engine":self.summary["engine"],"primary":self.summary["mode"],"javaFiles":self.paths.len(),"initialIssues":self.issues.len(),"quality":self.summary["quality"],"selectedForIssues":chosen,"alternatives":passes,"unresolved":unresolved,"partial":self.summary["partial"]})
    }

    fn search(&self, q: &Request) -> R<Value> {
        let needle = q.query.as_deref().ok_or("Missing query")?;
        let variant = q.variant.as_deref().unwrap_or("best");
        let start = q.offset.unwrap_or_default();
        if needle.trim().is_empty()
            || needle.len() > 4096
            || needle.contains(['\n', '\r'])
            || !matches!(variant, "original" | "best")
            || start > self.paths.len()
        {
            return Err("Invalid source search".into());
        }
        let mut hits = vec![];
        let mut next = None;
        for (i, name) in self.paths.iter().enumerate().skip(start) {
            if stopped() {
                return Err("cancelled".into());
            }
            let (actual, path) = source(&self.root, name, variant, self.issue(i))?;
            let mut text = String::new();
            fs::File::open(path)
                .map_err(err)?
                .take((64 << 20) + 1)
                .read_to_string(&mut text)
                .map_err(err)?;
            if text.len() > 64 << 20 {
                return Err("Java search limit 64 MiB per file".into());
            }
            if let Some(offset) = text.find(needle) {
                let before = &text[..offset];
                let line = before.bytes().filter(|b| *b == b'\n').count() + 1;
                let snippet = text[offset..]
                    .lines()
                    .next()
                    .unwrap_or_default()
                    .chars()
                    .take(200)
                    .collect::<String>();
                hits.push(json!({"index":i,"path":name,"variant":actual,"line":line,"offset":offset,"snippet":snippet}));
                if hits.len() == 50 {
                    next = (i + 1 < self.paths.len()).then_some(i + 1);
                    break;
                }
            }
        }
        Ok(json!({"query":needle,"variant":variant,"hits":hits,"next":next,"offset":start}))
    }

    fn export(&self, dir: &Path, q: &Request) -> R<Value> {
        let selection = q.variant.as_deref().unwrap_or("best");
        if !matches!(selection, "best" | "original" | "all") && q.index.is_none() {
            return Err("Select a single source for this variant".into());
        }
        let range = match q.index {
            Some(i) if i < self.paths.len() => i..i + 1,
            Some(_) => return Err("Invalid source index".into()),
            None => 0..self.paths.len(),
        };
        let output = dir.join("exports");
        fs::create_dir_all(&output).map_err(err)?;
        if output.canonicalize().map_err(err)? != dir.canonicalize().map_err(err)?.join("exports") {
            return Err("Invalid export location".into());
        }
        let mut tmp = tempfile::NamedTempFile::new_in(&output).map_err(err)?;
        let mut zip = ZipWriter::new(tmp.as_file_mut());
        let opts =
            SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated);
        let mut files = vec![];
        let mut bytes = 0u64;
        let mut buf = [0u8; 65536];
        for i in range {
            let issue = self.issue(i);
            let mut variants = vec![selection];
            if selection == "all" {
                variants = vec!["original"];
                if let Some(a) = issue["alternatives"].as_array() {
                    for alt in a {
                        variants.push(alt["mode"].as_str().ok_or("Invalid variant")?)
                    }
                }
            }
            for variant in variants {
                let name = &self.paths[i];
                let (actual, path) = source(&self.root, name, variant, issue)?;
                // ZIP names are generated, never supplied by an APK or MCP client.
                let entry = format!("sources/{actual}/{i:06}.java");
                zip.start_file(&entry, opts).map_err(err)?;
                let mut file = fs::File::open(path).map_err(err)?;
                let mut sha = Sha256::new();
                let mut size = 0u64;
                loop {
                    if stopped() {
                        return Err("cancelled".into());
                    }
                    let n = file.read(&mut buf).map_err(err)?;
                    if n == 0 {
                        break;
                    }
                    size += n as u64;
                    bytes += n as u64;
                    if bytes > 2u64 << 30 {
                        return Err("Export exceeds 2 GiB".into());
                    }
                    sha.update(&buf[..n]);
                    zip.write_all(&buf[..n]).map_err(err)?;
                }
                files.push(json!({"entry":entry,"index":i,"path":name,"variant":actual,"bytes":size,"sha256":format!("{:x}",sha.finalize())}));
            }
        }
        let manifest = json!({"format":1,"package":q.package,"run":q.run,"selection":selection,"index":q.index,"engine":self.summary["engine"],"mode":self.summary["mode"],"apkFiles":self.summary["files"],"dexInputs":self.summary["dexInputs"],"sources":files});
        zip.start_file("manifest.json", opts).map_err(err)?;
        serde_json::to_writer(&mut zip, &manifest).map_err(err)?;
        zip.start_file("quality.json", opts).map_err(err)?;
        serde_json::to_writer(&mut zip, &self.quality()).map_err(err)?;
        zip.finish().map_err(err)?;
        let f = tmp.as_file_mut();
        f.sync_all().map_err(err)?;
        f.rewind().map_err(err)?;
        let mut hash = Sha256::new();
        loop {
            if stopped() {
                return Err("cancelled".into());
            }
            let n = f.read(&mut buf).map_err(err)?;
            if n == 0 {
                break;
            }
            hash.update(&buf[..n]);
        }
        let size = f.metadata().map_err(err)?.len();
        let digest = format!("{:x}", hash.finalize());
        let path = output.join(format!("dex-{digest}.zip"));
        if let Err(e) = tmp.persist_noclobber(&path) {
            if e.error.kind() != std::io::ErrorKind::AlreadyExists {
                return Err(err(e));
            }
            let mut check = Sha256::new();
            if !path.symlink_metadata().map_err(err)?.is_file()
                || std::io::copy(&mut fs::File::open(&path).map_err(err)?, &mut check)
                    .map_err(err)?
                    != size
                || format!("{:x}", check.finalize()) != digest
            {
                return Err("Export conflict".into());
            }
        }
        Ok(
            json!({"path":path,"sha256":digest,"bytes":size,"sourceBytes":bytes,"entries":files.len(),"selection":selection,"index":q.index}),
        )
    }
}

pub fn run(dir: &Path, s: &str, q: Request) -> R<Value> {
    let library = Library::open(dir, s, &q)?;
    let mut result = match q.action.as_str() {
        "dex_search" => library.search(&q)?,
        "dex_quality_report" => {
            let mut report = library.quality();
            let offset = q.offset.unwrap_or_default();
            let rows = report["unresolved"]
                .as_array_mut()
                .ok_or("Quality report")?;
            if offset > rows.len() {
                return Err("Invalid report offset".into());
            }
            let total = rows.len();
            *rows = rows.drain(offset..).take(50).collect();
            let mut budget = 32 << 20;
            let files = &library.summary["files"];
            if files.as_array().is_some_and(|items| !items.is_empty()) {
                for row in rows
                    .iter_mut()
                    .filter(|row| row["stubs"].as_u64().unwrap_or(0) > 0)
                {
                    if stopped() {
                        return Err("cancelled".into());
                    }
                    let index = row["index"].as_u64().ok_or("Missing source index")? as usize;
                    let (_, path) = source(
                        &library.root,
                        &library.paths[index],
                        "best",
                        library.issue(index),
                    )?;
                    let file = fs::File::open(path).map_err(err)?;
                    let size = file.metadata().map_err(err)?.len();
                    if size > budget || size > 8 << 20 {
                        row["hintScanLimited"] = json!(true);
                        continue;
                    }
                    budget -= size;
                    let mut text = String::new();
                    file.take(size).read_to_string(&mut text).map_err(err)?;
                    let hints = stub_hints(&text);
                    row["hintScanLimited"] =
                        json!(hints.len() < row["stubs"].as_u64().unwrap_or(0) as usize);
                    row["methodHints"] = json!(hints);
                }
                report["methodRun"] = json!(method_pin(s, q.user, &q.package, files));
            }
            report["next"] = json!((offset + 50 < total).then_some(offset + 50));
            report["total"] = json!(total);
            report
        }
        "dex_export" => library.export(dir, &q)?,
        _ => return Err("Invalid library action".into()),
    };
    result["mode"] = json!(q.action);
    result["run"] = json!(q.run);
    result["package"] = json!(q.package);
    result["profile"] = json!(q.user);
    Ok(result)
}

#[cfg(test)]
mod tests {
    use super::*;
    fn fixture() -> (tempfile::TempDir, Request, PathBuf) {
        let dir = tempfile::tempdir().unwrap();
        let id = hash(b"pinned");
        let root = scope(dir.path(), "emulator-test", 10, "demo").join(&id);
        for sub in ["java", "simple", "fallback"] {
            fs::create_dir_all(root.join(sub)).unwrap();
            fs::write(root.join(sub).join("A.java"), format!("Я\n型 {sub}")).unwrap();
        }
        fs::write(root.join("java/B.java"), "other").unwrap();
        fs::write(root.join("index.json"), r#"["A.java","B.java"]"#).unwrap();
        fs::write(root.join("summary.json"),json!({"package":"demo","profile":10,"run":id,"javaFiles":2,"issueFiles":1,"folder":"SECRET","fingerprint":"SECRET","diagnostics":"SECRET"}).to_string()).unwrap();
        fs::write(root.join("issues.json"),json!([{"index":0,"path":"A.java","best":"simple","bestMarkers":1,"bestStubs":1,"alternatives":[{"mode":"simple","markers":1,"stubs":1},{"mode":"fallback","markers":0,"stubs":0}]}]).to_string()).unwrap();
        let q = serde_json::from_value(
            json!({"action":"dex_export","package":"demo","user":10,"run":id}),
        )
        .unwrap();
        (dir, q, root)
    }
    #[test]
    fn stub_candidates_use_best_source_and_same_apk_pin() {
        let (dir, mut q, root) = fixture();
        q.action = "dex_quality_report".into();
        let files = json!([{"sha256":"abc","bytes":42,"name":"0.apk"}]);
        let mut summary: Value = load(&root.canonicalize().unwrap(), "summary.json").unwrap();
        summary["files"] = files.clone();
        fs::write(root.join("summary.json"), summary.to_string()).unwrap();
        let code = "/* JADX INFO: renamed from: f-1, reason: not valid java name */\nvoid renamed() {\n throw new UnsupportedOperationException(\"Method not decompiled: x.A.m1f1(int):void\");\n}";
        fs::write(root.join("simple/A.java"), code).unwrap();
        let report = run(dir.path(), "emulator-test", q).unwrap();
        let row = &report["unresolved"][0];
        assert_eq!(
            row["methodHints"],
            json!([{"query":"A;->f-1(","line":3,"renamed":true,
            "signature":"x.A.m1f1(int):void","signatureTruncated":false}])
        );
        assert_eq!(row["hintScanLimited"], false);
        assert_eq!(
            report["methodRun"],
            method_pin("emulator-test", 10, "demo", &files)
        );
        assert_ne!(
            report["methodRun"],
            method_pin("emulator-test", 0, "demo", &files)
        );
        assert_ne!(
            report["methodRun"],
            method_pin("emulator-test", 10, "demo", &json!([]))
        );
    }

    #[test]
    fn bounded_candidate_queries_are_only_hints() {
        let line = "throw new UnsupportedOperationException(\"Method not decompiled: p.Outer.Inner.<init>(int):void\");\n";
        let hints = stub_hints(&line.repeat(20));
        assert_eq!(hints.len(), 8);
        assert_eq!(hints[0]["query"], "Inner;-><init>(");
        assert_eq!(hints[7]["line"], 8);
        for bad in ["Bad;->other", "<tag>", "..", ""] {
            assert!(stub_hints(&line.replace("<init>", bad)).is_empty());
        }
        let long = stub_hints(&line.replace("int", &"a".repeat(900)));
        assert_eq!(long[0]["signatureTruncated"], true);
        assert_eq!(long[0]["signature"].as_str().unwrap().len(), 640);
        assert!(stub_hints(&format!("// {line}")).is_empty());
    }
    #[test]
    fn zip_maps_sources_and_omits_local_metadata() {
        let (dir, mut q, _) = fixture();
        let lib = Library::open(dir.path(), "emulator-test", &q).unwrap();
        let result = lib.export(dir.path(), &q).unwrap();
        let path = result["path"].as_str().unwrap();
        assert_eq!(hash(&fs::read(path).unwrap()), result["sha256"]);
        assert_eq!(lib.export(dir.path(), &q).unwrap(), result);
        let mut archive = zip::ZipArchive::new(fs::File::open(path).unwrap()).unwrap();
        assert_eq!(archive.len(), 4);
        let manifest: Value =
            serde_json::from_reader(archive.by_name("manifest.json").unwrap()).unwrap();
        assert!(!manifest.to_string().contains("SECRET"));
        assert_eq!(
            manifest["sources"][0]["entry"],
            "sources/simple/000000.java"
        );
        assert_eq!(
            manifest["sources"][0]["sha256"],
            hash("Я\n型 simple".as_bytes())
        );
        assert_eq!(manifest["sources"][1]["variant"], "original");
        let quality: Value =
            serde_json::from_reader(archive.by_name("quality.json").unwrap()).unwrap();
        assert_eq!(quality["unresolved"][0]["index"], 0);
        assert_eq!(quality["alternatives"][0]["instructionsOnly"], true);
        q.variant = Some("all".into());
        assert_eq!(lib.export(dir.path(), &q).unwrap()["entries"], 4);
        q.index = Some(0);
        assert_eq!(lib.export(dir.path(), &q).unwrap()["entries"], 3);
        q.variant = Some("fallback".into());
        assert_eq!(lib.export(dir.path(), &q).unwrap()["entries"], 1);
    }
    #[test]
    fn search_offsets_are_utf8_bytes_and_keep_the_variant() {
        let (dir, mut q, _) = fixture();
        let lib = Library::open(dir.path(), "emulator-test", &q).unwrap();
        q.query = Some("simple".into());
        let hit = &lib.search(&q).unwrap()["hits"][0];
        assert_eq!(hit["line"], 2);
        assert_eq!(hit["offset"], "Я\n型 ".len());
        assert_eq!(hit["variant"], "simple");
        q.variant = Some("original".into());
        assert_eq!(lib.search(&q).unwrap()["hits"], json!([]));
        q.query = Some(" ".into());
        assert!(lib.search(&q).is_err());
    }
    #[test]
    fn failed_exports_leave_no_archive() {
        let (dir, mut q, root) = fixture();
        assert!(Library::open(dir.path(), "emulator-other", &q).is_err());
        q.user = 0;
        assert!(Library::open(dir.path(), "emulator-test", &q).is_err());
        q.user = 10;
        fs::write(root.join("index.json"), r#"["A.java","../B.java"]"#).unwrap();
        fs::write(root.join("B.java"), "forbidden").unwrap();
        assert!(run(dir.path(), "emulator-test", q).is_err());
        assert_eq!(fs::read_dir(dir.path().join("exports")).unwrap().count(), 0);
    }
}
