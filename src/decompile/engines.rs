//! Pinned optional method converters. Neither APK names nor directories enter the JVM class path.
use super::*;
const BUNDLE: &str = "https://github.com/pxb1988/dex2jar/releases/download/v2.4/dex-tools-v2.4.zip";
const ZIP_SHA: &str = "ee7c45eb3c1d2474a6145d8d447e651a736a22d9664b6d3d3be5a5a817dda23a";
const LIBS: &[(&str, &str)] = &[
    (
        "asm-9.5.jar",
        "b62e84b5980729751b0458c534cf1366f727542bb8d158621335682a460f0353",
    ),
    (
        "asm-analysis-9.5.jar",
        "39f1cf1791335701c3b02cae7b2bc21057ec9a55b2240789cb6d552b2b2c62fa",
    ),
    (
        "asm-commons-9.5.jar",
        "72eee9fbafb9de8d9463f20dd584a48ceeb7e5152ad4c987bfbe17dd4811c9ae",
    ),
    (
        "asm-tree-9.5.jar",
        "3c33a648191079aeaeaeb7c19a49b153952f9e40fe86fbac5205554ddd9acd94",
    ),
    (
        "asm-util-9.5.jar",
        "c467f1bb3c08888f47243e2d475209b34a772d627e44fca06752e18bb038bd74",
    ),
    (
        "dex-ir-v2.4.jar",
        "1e715a5bedd11cfaa53702976acf6bdb1f6b749fc03f998125cf5488964b1192",
    ),
    (
        "dex-reader-api-v2.4.jar",
        "16ffb4756fa363d9728f22a113a429933f8a9ba2ff345c14f7ff2eea444ee167",
    ),
    (
        "dex-reader-v2.4.jar",
        "8a02e63f394c4a60b8c7947fdc03cf91ca6e2843fb12475e5c87896bd3551481",
    ),
    (
        "dex-translator-v2.4.jar",
        "fb64bbf0eb9b37031ddeb78803d48f0826ce057cb251d28aa50e7b601a0f6f8c",
    ),
];
const ENGINES: &[(&str, &str, &str)] = &[
    (
        "cfr-0.152.jar",
        "f686e8f3ded377d7bc87d216a90e9e9512df4156e75b06c655a16648ae8765b2",
        "https://github.com/leibnitz27/cfr/releases/download/0.152/cfr-0.152.jar",
    ),
    (
        "vineflower-1.12.0.jar",
        "1dfcfe974395734fa467ce620661c7623d05ba83670de0529b1fbd63ff548b9d",
        "https://github.com/Vineflower/vineflower/releases/download/1.12.0/vineflower-1.12.0.jar",
    ),
];

fn checked_file(root: &Path, name: &str, sha: &str) -> R<PathBuf> {
    let path = root.join(name);
    let meta = path
        .symlink_metadata()
        .map_err(|_| "Run dex_engines_setup first")?;
    if !meta.is_file() || meta.len() > 5 << 20 || hash(&fs::read(&path).map_err(err)?) != sha {
        return Err(format!("Invalid engine file {name}"));
    }
    Ok(path)
}

fn classpath(root: &Path, jar: &Path) -> R<PathBuf> {
    let mut paths = Vec::new();
    for &(name, sha) in LIBS {
        paths.push(checked_file(root, name, sha)?);
    }
    for &(name, sha, _) in ENGINES {
        paths.push(checked_file(root, name, sha)?);
    }
    paths.push(jar.to_owned());
    Ok(std::env::join_paths(paths).map_err(err)?.into())
}

pub fn status(dir: &Path) -> Value {
    let root = dir.join("engines");
    let mut files = vec![json!({"name":JAR,"valid":checked(dir).is_ok()})];
    for &(name, sha) in LIBS {
        files.push(json!({"name":name,"valid":checked_file(&root,name,sha).is_ok()}));
    }
    for &(name, sha, _) in ENGINES {
        files.push(json!({"name":name,"valid":checked_file(&root,name,sha).is_ok()}));
    }
    json!({"mode":"dex_engines_status","files":files,"verified":files.iter().all(|f| f["valid"]==true)})
}

pub async fn setup(dir: &Path) -> R<Value> {
    super::setup(dir).await?;
    let root = dir.join("engines");
    fs::create_dir_all(&root).map_err(err)?;
    if LIBS
        .iter()
        .any(|(name, sha)| checked_file(&root, name, sha).is_err())
    {
        let archive = updates::get(BUNDLE, 22 << 20).await?;
        if hash(&archive) != ZIP_SHA {
            return Err("dex2jar ZIP checksum".into());
        }
        let mut zip = zip::ZipArchive::new(std::io::Cursor::new(archive)).map_err(err)?;
        for &(name, sha) in LIBS {
            let mut data = vec![];
            zip.by_name(&format!("dex-tools-v2.4/lib/{name}"))
                .map_err(err)?
                .take(5 << 20)
                .read_to_end(&mut data)
                .map_err(err)?;
            if hash(&data) != sha {
                return Err(format!("Library checksum {name}"));
            }
            save(&root.join(name), &data)?;
        }
    }
    for &(name, sha, url) in ENGINES {
        if checked_file(&root, name, sha).is_err() {
            let data = updates::get(url, 5 << 20).await?;
            if hash(&data) != sha {
                return Err(format!("Engine checksum {name}"));
            }
            save(&root.join(name), &data)?;
        }
    }
    classpath(&root, &checked(dir)?)?;
    Ok(
        json!({"installed":true,"converter":"dex2jar 2.4","engines":["CFR 0.152","Vineflower 1.12.0"],"bundleSha256":ZIP_SHA,"libraries":LIBS,"artifacts":ENGINES}),
    )
}

pub(super) fn compare(input: &Path, jar: &Path, q: &MethodRequest) -> R<Value> {
    let root = jar.parent().ok_or("Engine directory")?.join("engines");
    let cp = classpath(&root, jar)?;
    fs::write(
        input.join("EngineView.java"),
        include_str!("../EngineView.java"),
    )
    .map_err(err)?;
    let mut command = java_command(input, &cp);
    command.arg("EngineView.java");
    if !execute(command, &input.join("engines.log"))?.success() {
        return Err("External engine failed, JDK 17+ required".into());
    }
    let mut result: Value = serde_json::from_reader(
        fs::File::open(input.join("engines.json"))
            .map_err(err)?
            .take(4 << 20),
    )
    .map_err(err)?;
    if result["conversionFailure"].is_null() && result["descriptor"] != q.descriptor {
        return Err("Method descriptor mismatch".into());
    }
    result["converter"] = json!("dex2jar 2.4");
    result["scope"] = json!("isolatedMethod");
    result["versions"] = json!({"cfr":"0.152","vineflower":"1.12.0"});
    Ok(result)
}

#[cfg(test)]
mod tests {
    use super::*;
    fn check_origins(root: &Path, cp: &Path) {
        let inventory: Value =
            serde_json::from_str(include_str!("../../docs/DEX-DEPENDENCIES.json")).unwrap();
        let overlaps = inventory["baseClassOverlaps"].as_array().unwrap();
        assert_eq!(overlaps.len(), 37);
        let input = tempfile::tempdir_in(root).unwrap();
        let work = input.path();
        fs::write(
            work.join("EngineOrigins.java"),
            include_str!("../../docs/EngineOrigins.java"),
        )
        .unwrap();
        let anchors = [
            "org/objectweb/asm/tree/analysis/Analyzer",
            "org/objectweb/asm/commons/ClassRemapper",
            "org/objectweb/asm/tree/ClassNode",
            "org/objectweb/asm/util/ASMifier",
            "com/googlecode/dex2jar/ir/IrMethod",
            "com/googlecode/d2j/Field",
            "com/googlecode/d2j/reader/DexFileReader",
            "com/googlecode/d2j/dex/Dex2Asm",
            "org/benf/cfr/reader/api/CfrDriver",
            "org/jetbrains/java/decompiler/main/decompiler/BaseDecompiler",
            "com/google/gson/Gson",
        ];
        let jars = inventory["classpath"].as_array().unwrap();
        assert_eq!(jars.len(), anchors.len() + 1);
        let paths = std::env::split_paths(cp).collect::<Vec<_>>();
        assert_eq!(paths.len(), jars.len());
        for (path, jar) in paths.iter().zip(jars) {
            assert_eq!(path, &root.join(jar["path"].as_str().unwrap()));
        }
        for reverse in [false, true] {
            let mut rows = String::new();
            for entry in overlaps {
                let source = if reverse { "later" } else { "first" };
                rows.push_str(&format!(
                    "{}\t{}\n",
                    entry[source].as_str().unwrap(),
                    entry["entry"].as_str().unwrap()
                ));
            }
            for name in [
                "ComputeLimits",
                "LimitExceededException",
                "SymbolTable$LabelEntry",
            ] {
                rows.push_str(&format!(
                    "{}\torg/objectweb/asm/{name}.class\n",
                    jars.last().unwrap()["path"].as_str().unwrap()
                ));
            }
            for (jar, name) in jars[1..].iter().zip(anchors) {
                rows.push_str(&format!(
                    "{}\t{name}.class\n",
                    jar["path"].as_str().unwrap()
                ));
            }
            fs::write(work.join("origins.tsv"), rows).unwrap();
            let order = if reverse {
                PathBuf::from(std::env::join_paths(paths.iter().rev()).unwrap())
            } else {
                cp.to_owned()
            };
            let mut command = java_command(work, &order);
            command.arg("EngineOrigins.java").arg(root);
            let log = work.join("origins.log");
            let status = execute(command, &log).unwrap();
            let output = fs::read_to_string(log).unwrap();
            let expected = "Verified engine class origins: 51";
            assert!(
                status.success() && output.lines().any(|line| line == expected),
                "{output}"
            );
            println!("reverse={reverse} {expected}");
        }
    }

    #[test]
    #[ignore = "JDK 21, Android Build Tools and pinned engine JARs"]
    fn generated_method_behavior() {
        let temp = tempfile::tempdir().unwrap();
        let local = std::env::var_os("TRIM_TEST_ENGINE_HOME").map(PathBuf::from);
        let root = temp.path();
        if let Some(local) = local {
            let jar = checked(&local).unwrap();
            let cp = classpath(&local.join("engines"), &jar).unwrap();
            fs::create_dir(root.join("engines")).unwrap();
            for entry in std::env::split_paths(&cp) {
                let folder = if entry == jar {
                    root.to_path_buf()
                } else {
                    root.join("engines")
                };
                fs::copy(&entry, folder.join(entry.file_name().unwrap())).unwrap();
            }
        } else {
            tauri::async_runtime::block_on(setup(root)).unwrap();
        }
        let cp = classpath(&root.join("engines"), &checked(root).unwrap()).unwrap();
        check_origins(root, &cp);
        let input = tempfile::tempdir_in(root).unwrap();
        let status = Command::new(if cfg!(windows) { "python" } else { "python3" })
            .arg("-I")
            .arg(Path::new(env!("CARGO_MANIFEST_DIR")).join("docs/dex-behavior.py"))
            .env("TRIM_CHECKED_CLASSPATH", cp)
            .env("TRIM_TEST_SPLIT", input.path())
            .status()
            .unwrap();
        assert!(status.success());
        let registry: Value =
            serde_json::from_str(include_str!("../../docs/DEX-REBUILD.json")).unwrap();
        let jar = checked(root).unwrap();
        let work = input.path();
        fs::write(
            work.join("PluginCheck.java"),
            include_str!("../../docs/PluginCheck.java"),
        )
        .unwrap();
        let mut cmd = java_command(work, &jar);
        cmd.arg("PluginCheck.java");
        for entry in registry["plugins"].as_object().unwrap().values() {
            cmd.arg(entry.as_str().unwrap());
        }
        let log = work.join("plugins.log");
        let status = execute(cmd, &log).unwrap();
        let trace = fs::read_to_string(log).unwrap();
        assert!(status.success(), "{trace}");
        assert!(
            !trace.lines().any(|line| line.starts_with("ERROR")),
            "{trace}"
        );
        for (prefix, count) in [("PASS resolved ", 2), ("PASS format ", 14)] {
            let rows = trace
                .lines()
                .filter(|s| s.starts_with(prefix))
                .collect::<std::collections::BTreeSet<_>>();
            assert_eq!(rows.len(), count, "{trace}");
            for line in rows {
                println!("{line}");
            }
        }
        let report = json!({"files":(0..2).map(|i|{
            let data=fs::read(input.path().join(format!("{i}.apk"))).unwrap();
            json!({"bytes":data.len(),"sha256":hash(&data)})
        }).collect::<Vec<_>>()});
        let scan = Scan {
            serial: "simulated".into(),
            ..Default::default()
        };
        let invoke = |query: Value, metadata: &Value| {
            crate::decompile::run(
                root,
                input.path(),
                &scan,
                0,
                "lab.generated",
                metadata,
                &format!("methods:{query}"),
            )
        };
        let index = invoke(json!({"mode":"dex_methods","query":"->value("}), &report).unwrap();
        assert_eq!(index["matches"], 24);
        let parts = index["parts"].as_array().unwrap();
        assert_eq!(parts.len(), 4);
        for (i, (part, name)) in [
            (0, "classes.dex"),
            (0, "classes2.dex"),
            (1, "classes.dex"),
            (1, "classes2.dex"),
        ]
        .into_iter()
        .enumerate()
        {
            assert_eq!(parts[i]["part"], part);
            assert_eq!(parts[i]["name"], name);
        }
        for i in [7, 12] {
            let descriptor = format!("Llab/Case{i};->value(II)I");
            let row = index["rows"]
                .as_array()
                .unwrap()
                .iter()
                .find(|r| r["descriptor"] == descriptor)
                .unwrap();
            assert_eq!(row["dex"], i / 6);
            let request = json!({"mode":"dex_compare","run":index["run"],"dex":row["dex"],"descriptor":descriptor,"engines":true});
            let result = invoke(request.clone(), &report).unwrap();
            assert_eq!(result["cacheHit"], false);
            let alt = &result["alternatives"];
            assert_eq!(alt["descriptor"], descriptor);
            if i == 12 {
                assert_eq!(alt["initialHandlers"], 0);
                assert_eq!(alt["preserveHandlers"], true);
                assert_eq!(alt["jvmHandlers"], 1);
                assert!(
                    result["smali"]
                        .as_str()
                        .unwrap()
                        .contains(".catch Ljava/lang/IndexOutOfBoundsException;")
                );
            } else {
                assert_eq!(alt["cfr"]["catchOrderRestored"], true);
                assert!(alt["cfr"]["originalSource"].is_string());
            }
            assert_eq!(invoke(request.clone(), &report).unwrap()["cacheHit"], true);
            let mut changed = report.clone();
            changed["files"][1]["sha256"] = json!(hash(b"changed"));
            assert!(invoke(request, &changed).unwrap_err().contains("stale"));
        }
    }
    #[test]
    fn restrict_classpath_to_checked_files() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        let name = LIBS[0].0;
        fs::write(root.join(name), b"invalid").unwrap();
        assert!(checked_file(root, name, LIBS[0].1).is_err());
        assert!(checked_file(root, name, &hash(b"invalid")).is_ok());
        assert!(classpath(root, Path::new("x")).is_err());
        for (file, digest) in LIBS
            .iter()
            .copied()
            .chain(ENGINES.iter().map(|x| (x.0, x.1)))
        {
            assert!(file.ends_with(".jar") && !file.contains(['/', '\\']));
            assert!(digest.len() == 64 && digest.bytes().all(|c| c.is_ascii_hexdigit()));
        }
    }
}
