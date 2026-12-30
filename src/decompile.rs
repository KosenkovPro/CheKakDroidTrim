//! Only DEX streams with generated names reach the pinned local Java process.
use super::*;
pub mod engines;
pub mod library;
use std::io::{Read, Seek, SeekFrom};
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};
const JAR: &str = "jadx-1.5.7-all.jar";
const DIGEST: &str = "31d8d8add65e5c7fcc130c9acc006a45466a1345155d722fb6577e0975136ecf";
pub(crate) fn checked(dir: &Path) -> R<PathBuf> {
    let jar = dir.join(JAR);
    let mut h = Sha256::new();
    std::io::copy(
        &mut fs::File::open(&jar).map_err(|_| "Install JADX first (jadx_setup)")?,
        &mut h,
    )
    .map_err(err)?;
    if format!("{:x}", h.finalize()) != DIGEST {
        return Err("JADX SHA-256 mismatch".into());
    }
    Ok(jar)
}
pub async fn setup(dir: &Path) -> R<Value> {
    let notices = include_bytes!("../packaging/JADX-NOTICES.txt");
    let path = dir.join("JADX-1.5.7-NOTICES.txt");
    let pending = if checked(dir).is_err() {
        let b = updates::get(
            "https://github.com/skylot/jadx/releases/download/v1.5.7/jadx-1.5.7.zip",
            80 << 20,
        )
        .await?;
        if hash(&b) != "1755e4242ade71a077438723689f404079592ec7764a3a0572f98fef94ebcbf3" {
            return Err("JADX archive SHA-256".into());
        }
        let mut zip = zip::ZipArchive::new(std::io::Cursor::new(b)).map_err(err)?;
        let mut jar = Vec::new();
        zip.by_name(&format!("lib/{JAR}"))
            .map_err(err)?
            .take(82 << 20)
            .read_to_end(&mut jar)
            .map_err(err)?;
        if hash(&jar) != DIGEST {
            return Err("JADX JAR SHA-256".into());
        }
        Some(jar)
    } else {
        None
    };
    save(&path, notices)?;
    if let Some(jar) = pending {
        save(&dir.join(JAR), &jar)?;
    }
    Ok(
        json!({"engine":"JADX 1.5.7","sha256":DIGEST,"installed":true,
        "noticeFile":path,"noticeSha256":hash(notices)}),
    )
}
fn scope(dir: &Path, s: &str, user: u32, p: &str) -> PathBuf {
    dir.join("sources")
        .join(hash(json!([s, user, p]).to_string().as_bytes()))
}
fn collect(root: &Path, dir: &Path, depth: usize, paths: &mut Vec<String>) -> R<()> {
    if depth > 96 || stopped() {
        return Err("Source tree too deep or cancelled".into());
    }
    for item in fs::read_dir(dir).map_err(err)? {
        let item = item.map_err(err)?;
        let typ = item.file_type().map_err(err)?;
        let path = item.path();
        if typ.is_dir() {
            collect(root, &path, depth + 1, paths)?
        } else if typ.is_file() && path.extension().is_some_and(|s| s == "java") {
            if paths.len() >= 500000 {
                return Err("Source count limit".into());
            }
            paths.push(
                path.strip_prefix(root)
                    .map_err(err)?
                    .to_str()
                    .ok_or("Source path")?
                    .to_owned(),
            );
        }
    }
    Ok(())
}
fn invoke_jadx(
    input: &Path,
    jar: &Path,
    args: &[PathBuf],
    out: &Path,
    log: &Path,
    mode: &str,
) -> R<std::process::ExitStatus> {
    let mut command = java_command(input, jar);
    command
        .arg("jadx.cli.JadxCLI")
        .args([
            "--config",
            "none",
            "-j",
            "3",
            "-r",
            "--show-bad-code",
            "--log-level",
            "error",
            "-m",
            if mode == "inference" {
                "simple"
            } else if mode == "structured" {
                "restructure"
            } else {
                mode
            },
            "-ds",
        ])
        .arg(out);
    if mode == "structured" {
        command.args([
            "--no-finally",
            "--no-inline-methods",
            "--no-inline-kotlin-lambda",
            "--no-restore-switch-over-string",
        ]);
    }
    if mode == "inference" {
        command.args([
            "--type-update-limit",
            "100",
            "--no-debug-info",
            "--no-inline-methods",
            "--no-inline-kotlin-lambda",
            "--no-replace-consts",
        ]);
    }
    command.args(args);
    execute(command, log)
}
const JAVA_OVERRIDES: &[&str] = &[
    "JAVA_TOOL_OPTIONS",
    "_JAVA_OPTIONS",
    "JDK_JAVA_OPTIONS",
    "CLASSPATH",
    "JADX_DISABLE_ALL_SECURITY_FLAGS",
    "JADX_DISABLE_XML_SECURITY",
    "JADX_DISABLE_ZIP_SECURITY",
    "JADX_ZIP_MAX_ENTRIES_COUNT",
    "JADX_ZIP_BOMB_MIN_UNCOMPRESSED_SIZE",
    "JADX_ZIP_BOMB_DETECTION_FACTOR",
    "JADX_CLS_PROCESS_LIMIT",
];

#[test]
fn isolated_java_environment() {
    let dir = Path::new("work");
    let cmd = java_command(dir, Path::new("test.jar"));
    let vars: std::collections::BTreeMap<_, _> = cmd.get_envs().collect();
    for &key in JAVA_OVERRIDES {
        assert_eq!(vars.get(std::ffi::OsStr::new(key)), Some(&None));
    }
    for (key, subdir) in [("JADX_CONFIG_DIR", "config"), ("JADX_CACHE_DIR", "cache")] {
        assert_eq!(
            vars[std::ffi::OsStr::new(key)],
            Some(dir.join(subdir).as_os_str())
        );
    }
}

fn java_command(input: &Path, jar: &Path) -> Command {
    let mut command = Command::new("java");
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x08000000);
    }

    // Keep host JVM injection flags and JADX safety overrides out of every engine.
    for key in JAVA_OVERRIDES {
        command.env_remove(key);
    }
    command
        .current_dir(input)
        .env("JADX_CONFIG_DIR", input.join("config"))
        .env("JADX_CACHE_DIR", input.join("cache"))
        .args([
            "-Xmx2048m",
            "-Xss8m",
            "-XX:ActiveProcessorCount=4",
            "-Dfile.encoding=UTF-8",
            "-Djava.awt.headless=true",
            "-cp",
        ])
        .arg(jar);
    command
}
fn execute(mut command: Command, log: &Path) -> R<std::process::ExitStatus> {
    let writer = fs::File::create(log).map_err(err)?;
    let mut child = command
        .stdin(Stdio::null())
        .stderr(writer.try_clone().map_err(err)?)
        .stdout(writer)
        .spawn()
        .map_err(|e| format!("Java 17+ required: {e}"))?;
    drop(command);
    let start = Instant::now();
    let status = loop {
        if let Some(code) = child.try_wait().map_err(err)? {
            break code;
        }
        if stopped() || start.elapsed() > Duration::from_secs(900) {
            let _ = child.kill();
            let _ = child.wait();
            return Err(if stopped() {
                "cancelled"
            } else {
                "JADX time limit"
            }
            .into());
        }
        std::thread::sleep(Duration::from_millis(150));
    };
    Ok(status)
}

#[derive(serde::Deserialize, serde::Serialize, Default)]
#[serde(default, deny_unknown_fields)]
struct MethodRequest {
    mode: String,
    query: String,
    owner: String,
    descriptor: String,
    engines: bool,
    variant: String,
    dex: u32,
    offset: u32,
    run: String,
}
fn method_pin(serial: &str, user: u32, package: &str, files: &Value) -> String {
    hash(json!([serial, user, package, files]).to_string().as_bytes())
}

fn method_request(request: &str, pin: &str, count: usize) -> R<MethodRequest> {
    let mut q: MethodRequest = serde_json::from_str(request).map_err(err)?;
    if !matches!(
        q.mode.as_str(),
        "dex_classes" | "dex_methods" | "dex_compare" | "dex_references"
    ) || q.dex as usize >= count
        || q.offset > 100_000_000
        || q.query.len() > 4096
        || q.descriptor.len() > 65536
        || q.owner.len() > 65536
    {
        return Err("Invalid DEX selection".into());
    }
    if q.mode == "dex_compare" {
        if q.variant.is_empty() {
            q.variant = "auto".into();
        }
        if !matches!(
            q.variant.as_str(),
            "auto" | "simple" | "restructure" | "fallback"
        ) {
            return Err("Unknown JADX variant".into());
        }
    } else if !q.variant.is_empty() || q.engines {
        return Err("Unexpected variant".into());
    }
    let selected = matches!(q.mode.as_str(), "dex_compare" | "dex_references");
    if selected && q.descriptor.is_empty() {
        return Err("Missing method descriptor".into());
    }
    if (selected
        || !q.descriptor.is_empty()
        || !q.run.is_empty()
        || q.offset != 0
        || !q.owner.is_empty())
        && q.run != pin
    {
        return Err("Missing or stale APK fingerprint".into());
    }
    Ok(q)
}

pub(crate) enum Reader {
    Method,
    Apk,
}
pub(crate) fn run_helper(
    input: &Path,
    jar: &Path,
    log: &Path,
    request: &impl serde::Serialize,
    count: usize,
    reader: Reader,
) -> R<Value> {
    let (name, source) = match reader {
        Reader::Method => ("MethodView.java", include_str!("MethodView.java")),
        Reader::Apk => ("ApkView.java", include_str!("ApkView.java")),
    };
    fs::write(input.join(name), source).map_err(err)?;
    fs::write(
        input.join("request.json"),
        serde_json::to_vec(request).map_err(err)?,
    )
    .map_err(err)?;
    let mut command = java_command(input, jar);
    command.arg(name).arg(count.to_string());
    if !execute(command, log)?.success() {
        let mut msg = vec![];
        fs::File::open(log)
            .map_err(err)?
            .take(2048)
            .read_to_end(&mut msg)
            .map_err(err)?;
        return Err(format!(
            "APK reader (JDK 17+ required): {}",
            String::from_utf8_lossy(&msg).replace(input.to_string_lossy().as_ref(), "<input>")
        ));
    }
    serde_json::from_reader(
        fs::File::open(input.join("result.json"))
            .map_err(err)?
            .take(8 << 20),
    )
    .map_err(err)
}

// Keep the raw engines intact. A DEX allocation without <init> has no
// equivalent Java new expression. Preserve that boundary in the listing.
fn reconstruct(view: &Value) -> Value {
    let engines = &view["alternatives"];
    if engines["descriptor"] != view["descriptor"] || !engines["descriptor"].is_string() {
        return Value::Null;
    }
    for key in ["vineflower", "cfr", "vineflowerRetry"] {
        let v = &engines[key];
        if v["declarations"] != 1
            || v["syntaxErrors"] != 0
            || v["stubMarker"] != false
            || v["truncated"] != false
            || v["catchOrderRestored"] == true
        {
            continue;
        }
        let Some(source) = v["source"].as_str().filter(|s| !s.trim().is_empty()) else {
            continue;
        };
        if v["status"] == "parsed" {
            return json!({"engine":key,"format":"javaCandidate","source":source,"verified":false});
        }
        let Some([site]) = view["allocationThrows"].as_array().map(Vec::as_slice) else {
            continue;
        };
        let Some([item]) = v["uninitializedAllocations"].as_array().map(Vec::as_slice) else {
            continue;
        };
        if key != "vineflowerRetry"
            || v["status"] != "pseudocode"
            || view["allocationScanLimited"] != false
            || site["throwValue"] != "null"
            || site["type"] != format!("L{};", item["type"].as_str().unwrap_or(""))
            || source
                .matches("DroidTrimPseudo.allocateWithoutConstructor(")
                .count()
                != 1
        {
            continue;
        }
        let Some((start, end)) = source.split_once("DroidTrimPseudo.allocateWithoutConstructor(")
        else {
            continue;
        };
        let Some((_, tail)) = end.split_once(");") else {
            continue;
        };
        let Some(rest) = tail.trim_start().strip_prefix("throw null;") else {
            continue;
        };
        let Some((prior, line)) = start.rsplit_once('\n') else {
            continue;
        };
        if !line.ends_with(" = ") {
            continue;
        }
        let indent = &line[..line.len() - line.trim_start().len()];
        let body = format!(
            "{prior}\n{indent}dex {{\n{indent}  @{:x} new-instance v{}, {}\n{indent}  @{:x} throw v{} // null\n{indent}}}{rest}",
            site["allocationPc"].as_u64().unwrap_or_default(),
            site["allocationRegister"],
            site["type"].as_str().unwrap_or(""),
            site["throwPc"].as_u64().unwrap_or_default(),
            site["throwRegister"]
        );
        return json!({"engine":key,"format":"javaWithDex","source":body,"verified":false});
    }
    Value::Null
}

fn method_view(
    input: &Path,
    jar: &Path,
    log: &Path,
    request: &str,
    pin: &str,
    count: usize,
) -> R<Value> {
    let q = method_request(request, pin, count)?;
    let mut out = run_helper(input, jar, log, &q, count, Reader::Method)?;
    if q.mode == "dex_compare" && !out["smali"].is_string() {
        return Err("Unknown method".into());
    }
    if q.engines {
        out["alternatives"] = match engines::compare(input, jar, &q) {
            Ok(v) => v,
            Err(e) if stopped() || e == "cancelled" => return Err(e),
            Err(e) => json!({"failure":e}),
        };
    }
    if let Some(rows) = out["rows"].as_array() {
        let next = q.offset as u64 + rows.len() as u64;
        if out["matches"].as_u64().unwrap_or_default() > next {
            out["next"] = json!(next);
        }
    }
    out.as_object_mut().ok_or("DEX response")?.extend(
        serde_json::to_value(q)
            .map_err(err)?
            .as_object()
            .ok_or("DEX request")?
            .clone(),
    );
    if out["mode"] == "dex_compare" {
        let review = trim_core::method_review::review(&out);
        out["review"] = review;
        if out["quality"] == "stub" && out["effects"]["complete"] == true {
            out["reconstruction"] = reconstruct(&out);
        }
    }
    out["run"] = json!(pin);
    Ok(out)
}

#[test]
fn method_pin_and_bounds() {
    assert!(method_request(r#"{"mode":"dex_methods"}"#, "a", 1).is_ok());
    for r in [
        r#"{"mode":"dex_compare","descriptor":"x"}"#,
        r#"{"mode":"dex_classes","offset":1}"#,
        r#"{"mode":"dex_methods","run":"old"}"#,
        r#"{"mode":"dex_references","run":"a"}"#,
        r#"{"mode":"dex_methods","dex":1}"#,
        r#"{"mode":"dex_methods","engines":true}"#,
        r#"{"mode":"dex_compare","run":"a","descriptor":"t","variant":"invalid"}"#,
        r#"{"mode":"dex_methods","descriptor":"t"}"#,
        r#"{"mode":"dex_methods","offset":-1}"#,
        r#"{"mode":"dex_methods","path":".."}"#,
    ] {
        assert!(method_request(r, "a", 1).is_err());
    }
}

fn markers(path: &Path) -> R<(usize, usize, Vec<Value>)> {
    let mut points = Vec::new();
    let mut line_number = 0;
    let mut offset = 0;
    use std::io::BufRead;
    let mut errors = 0;
    let mut stubs = 0;
    let mut reader = std::io::BufReader::new(fs::File::open(path).map_err(err)?);
    let mut buf = Vec::new();
    while reader.read_until(b'\n', &mut buf).map_err(err)? != 0 {
        let line = String::from_utf8_lossy(&buf);
        line_number += 1;
        for (marker, count, kind) in [
            ("JADX ERROR:", &mut errors, "error"),
            ("Method not decompiled:", &mut stubs, "stub"),
        ] {
            for (at, _) in line.match_indices(marker) {
                *count += 1;
                if points.len() < 64 {
                    points.push(json!({"line":line_number,"offset":offset+at,"kind":kind,"message":line[at+marker.len()..].trim().chars().take(180).collect::<String>()}));
                }
            }
        }
        offset += buf.len();
        buf.clear();
    }
    Ok((errors, stubs, points))
}
// Keep only bounded, serialized responses. The APK fingerprint is recomputed before lookup.
#[derive(Default)]
struct MethodCache(std::collections::VecDeque<(String, Vec<u8>)>);
impl MethodCache {
    fn get(&mut self, key: &str) -> Option<Value> {
        let i = self.0.iter().position(|(id, _)| id == key)?;
        let entry = self.0.remove(i)?;
        let value = serde_json::from_slice(&entry.1).ok()?;
        self.0.push_back(entry);
        Some(value)
    }
    fn put(&mut self, key: String, value: &Value) {
        let Ok(bytes) = serde_json::to_vec(value) else {
            return;
        };
        if bytes.len() > 2 << 20 {
            return;
        }
        self.0.retain(|(id, _)| id != &key);
        let mut size = self.0.iter().map(|(_, v)| v.len()).sum::<usize>() + bytes.len();
        while self.0.len() >= 64 || size > 16 << 20 {
            let Some((_, old)) = self.0.pop_front() else {
                break;
            };
            size -= old.len();
        }
        self.0.push_back((key, bytes));
    }
}
static METHOD_CACHE: std::sync::Mutex<MethodCache> =
    std::sync::Mutex::new(MethodCache(std::collections::VecDeque::new()));

#[test]
fn bounded_method_cache() {
    let mut c = MethodCache::default();
    for i in 0..64 {
        c.put(i.to_string(), &json!(i));
    }
    assert_eq!(c.get("0"), Some(json!(0)));
    c.put("64".into(), &json!(64));
    assert!(c.get("1").is_none());
    assert!(c.get("0").is_some());
    c.put("big".into(), &json!("x".repeat(2 << 20)));
    assert!(c.get("big").is_none());
    for i in 0..17 {
        c.put(i.to_string(), &json!("x".repeat(1 << 20)));
    }
    assert_eq!(c.0.len(), 15);
}

pub fn run(
    dir: &Path,
    input: &Path,
    d: &Scan,
    user: u32,
    p: &str,
    report: &Value,
    mode: &str,
) -> R<Value> {
    let jar = checked(dir)?;
    if !mode.starts_with("methods:") && !matches!(mode, "auto" | "fallback" | "simple" | "quality")
    {
        return Err("JADX mode".into());
    }
    let methods = mode.strip_prefix("methods:").map(|request| {
        let pin = method_pin(&d.serial, user, p, &report["files"]);
        let key = hash(json!([pin, request]).to_string().as_bytes());
        (request, pin, key)
    });
    if let Some((_, _, key)) = &methods {
        if stopped() {
            return Err("cancelled".into());
        }
        if let Some(mut data) = METHOD_CACHE.lock().map_err(err)?.get(key) {
            data["cacheHit"] = json!(true);
            return Ok(data);
        }
    }
    let base = scope(dir, &d.serial, user, p);
    fs::create_dir_all(&base).map_err(err)?;
    let tmp = tempfile::tempdir_in(&base).map_err(err)?;
    let out = tmp.path().join("java");
    let mut args = vec![];
    let mut parts = vec![];
    let mut bytes = 0;
    for i in 0..report["files"].as_array().ok_or("files")?.len() {
        let mut zip =
            zip::ZipArchive::new(fs::File::open(input.join(format!("{i}.apk"))).map_err(err)?)
                .map_err(err)?;
        for j in 0..zip.len() {
            let f = zip.by_index(j).map_err(err)?;
            let name = f.name().to_owned();
            if !name.starts_with("classes") || !name.ends_with(".dex") || name.contains(['/', '\\'])
            {
                continue;
            }
            if args.len() >= 512 || stopped() {
                return Err("DEX count limit or cancelled".into());
            }
            let path = input.join(format!("code{}.dex", args.len()));
            let size = std::io::copy(
                &mut f.take((128 << 20) + 1),
                &mut fs::File::create(&path).map_err(err)?,
            )
            .map_err(err)?;
            bytes += size;
            if size == 0 || size > 128 << 20 || bytes > 1024 << 20 {
                return Err("DEX size limit".into());
            }
            parts.push(json!({"part":i,"name":name,"bytes":size}));
            args.push(path);
        }
    }
    if args.is_empty() {
        return Err("No classes*.dex".into());
    }
    let log = tmp.path().join("jadx.log");
    if let Some((request, pin, key)) = methods {
        let mut data = method_view(input, &jar, &log, request, &pin, parts.len())?;
        data["package"] = json!(p);
        data["profile"] = json!(user);
        data["parts"] = json!(parts);
        data["files"] = report["files"].clone();
        data["cacheHit"] = json!(false);
        if !stopped()
            && data["quality"] != "failed"
            && data["alternatives"]["failure"].is_null()
            && data["alternatives"]["conversionFailure"].is_null()
        {
            METHOD_CACHE.lock().map_err(err)?.put(key, &data);
        }
        return Ok(data);
    }
    let primary = if mode == "quality" { "auto" } else { mode };
    let status = invoke_jadx(input, &jar, &args, &out, &log, primary)?;
    let mut diagnostics = Vec::new();
    fs::File::open(&log)
        .map_err(err)?
        .take(4096)
        .read_to_end(&mut diagnostics)
        .map_err(err)?;
    let diagnostics =
        String::from_utf8_lossy(&diagnostics).replace(input.to_string_lossy().as_ref(), "<input>");
    let mut paths = Vec::new();
    if out.is_dir() {
        collect(&out, &out, 0, &mut paths)?
    }
    if paths.is_empty() {
        return Err(format!("JADX produced no Java files: {diagnostics}"));
    }
    paths.sort();
    let mut issues = Vec::new();
    for (index, name) in paths.iter().enumerate() {
        if stopped() {
            return Err("cancelled".into());
        }
        let (errors, stubs, _) = markers(&out.join(name))?;
        let count = errors + stubs;
        if count > 0 {
            issues.push(json!({"index":index,"path":name,"markers":count,"stubs":stubs,"bestMarkers":count,"bestStubs":stubs,"best":primary,"alternatives":[]}));
        }
    }
    let mut passes = vec![json!({"mode":primary,"exitCode":status.code()})];
    if mode == "quality" {
        for pass in ["structured", "simple", "inference", "fallback"] {
            if !issues.iter().any(|entry| entry["bestMarkers"] != 0) {
                break;
            }
            let retry = tempfile::tempdir_in(input).map_err(err)?;
            let target = retry.path().join("sources");
            let log = tmp.path().join(format!("{pass}.log"));
            let exit = invoke_jadx(input, &jar, &args, &target, &log, pass)?;
            let mut matched = 0;
            let mut improved = 0;
            for entry in &mut issues {
                if stopped() {
                    return Err("cancelled".into());
                }
                if entry["bestMarkers"] == 0 {
                    continue;
                }
                let name = entry["path"].as_str().ok_or("source")?;
                let src = target.join(name);
                if !src.is_file() || src.metadata().map_err(err)?.len() == 0 {
                    continue;
                }
                if !src
                    .canonicalize()
                    .map_err(err)?
                    .starts_with(target.canonicalize().map_err(err)?)
                {
                    return Err("Variant path".into());
                }
                let (errors, stubs, _) = markers(&src)?;
                let count = errors + stubs;
                let dst = tmp.path().join(pass).join(name);
                fs::create_dir_all(dst.parent().ok_or("folder")?).map_err(err)?;
                fs::copy(src, dst).map_err(err)?;
                matched += 1;
                entry["alternatives"]
                    .as_array_mut()
                    .ok_or("variants")?
                    .push(json!({"mode":pass,"markers":count,"stubs":stubs}));
                if pass != "fallback"
                    && count < entry["bestMarkers"].as_u64().unwrap() as usize
                    && stubs <= entry["bestStubs"].as_u64().unwrap() as usize
                {
                    improved += 1;
                    entry["best"] = json!(pass);
                    entry["bestMarkers"] = json!(count);
                    entry["bestStubs"] = json!(stubs);
                }
            }
            passes.push(
                json!({"mode":pass,"exitCode":exit.code(),"matched":matched,"improved":improved}),
            );
        }
    }
    let total = |key: &str| issues.iter().filter_map(|v| v[key].as_u64()).sum::<u64>();
    let quality = json!({"passes":passes,"markersBefore":total("markers"),"markersBest":total("bestMarkers"),"stubsBefore":total("stubs"),"stubsBest":total("bestStubs"),"improvedFiles":issues.iter().filter(|v|v["best"]!=primary).count(),"remainingFiles":issues.iter().filter(|v|v["bestMarkers"]!=0).count()});
    let id = hash(tmp.path().as_os_str().as_encoded_bytes());
    save(
        &tmp.path().join("issues.json"),
        &serde_json::to_vec(&issues).map_err(err)?,
    )?;
    let dest = base.join(&id);
    let summary = json!({"quality":quality,"engine":"JADX 1.5.7","mode":mode,"package":p,"profile":user,"run":id,"folder":dest.join("java"),"files":report["files"],"dexInputs":parts,"javaFiles":paths.len(),"partial":!status.success() || !issues.is_empty(),"issueFiles":issues.len(),"issueExamples":&issues[..issues.len().min(20)],"exitCode":status.code(),"diagnostics":diagnostics,"fingerprint":report["fingerprint"]});
    save(
        &tmp.path().join("index.json"),
        &serde_json::to_vec(&paths).map_err(err)?,
    )?;
    save(
        &tmp.path().join("summary.json"),
        &serde_json::to_vec(&summary).map_err(err)?,
    )?;
    fs::rename(tmp.path(), &dest).map_err(err)?;
    save(&base.join("latest"), id.as_bytes())?;
    Ok(summary)
}
#[derive(Deserialize)]
pub struct Browse {
    pub user: u32,
    pub package: String,
    run: Option<String>,
    query: Option<String>,
    issues: Option<bool>,
    remaining: Option<bool>,
    variant: Option<String>,
    index: Option<usize>,
    offset: Option<u64>,
}
pub fn browse(dir: &Path, s: &str, b: Browse) -> R<Value> {
    let base = scope(dir, s, b.user, &b.package);
    let id = match b.run {
        Some(v) => v,
        None => fs::read_to_string(base.join("latest")).map_err(|_| "Decompile first")?,
    };
    let folder = library::folder(dir, s, b.user, &b.package, &id)?;
    let mut v: Value = library::load(&folder, "summary.json")?;
    let paths: Vec<String> = library::load(&folder, "index.json")?;
    let offset = b.offset.unwrap_or_default();
    v["offset"] = json!(offset);
    if let Some(i) = b.index {
        let name = paths.get(i).ok_or("Source index")?;
        let variant = b.variant.as_deref().unwrap_or("original");
        if v["mode"] == "quality" {
            let entries: Vec<Value> = library::load(&folder, "issues.json")?;
            if let Some(entry) = entries.iter().find(|e| e["index"] == i) {
                v["comparison"] = entry.clone();
            }
        }
        let (variant, path) = library::source(&folder, name, variant, &v["comparison"])?;
        v["variant"] = json!(variant);
        if v["comparison"].is_object() || v["issueFiles"].as_u64().unwrap_or_default() > 0 {
            let (errors, stubs, points) = markers(&path)?;
            v["diagnosticLines"] = json!(points);
            v["diagnosticCount"] = json!(errors + stubs);
        }
        let mut f = fs::File::open(path).map_err(err)?;
        let size = f.metadata().map_err(err)?.len();
        if offset > size {
            return Err("Source offset".into());
        }
        f.seek(SeekFrom::Start(offset)).map_err(err)?;
        let mut buf = vec![];
        f.take(32768).read_to_end(&mut buf).map_err(err)?;
        let text = match std::str::from_utf8(&buf) {
            Ok(t) => t,
            Err(e) if e.error_len().is_none() => {
                std::str::from_utf8(&buf[..e.valid_up_to()]).map_err(err)?
            }
            Err(_) => return Err("Invalid UTF-8 offset".into()),
        };
        let end = offset + text.len() as u64;
        if end < size && text.is_empty() {
            return Err("Invalid Java encoding".into());
        }
        v["source"] = json!(text);
        v["index"] = json!(i);
        v["path"] = json!(name);
        v["bytes"] = json!(size);
        v["next"] = json!((end < size).then_some(end));
    } else {
        let q = b.query.unwrap_or_default().to_lowercase();
        let remaining = b.remaining.unwrap_or_default();
        v["remaining"] = json!(remaining);
        let filter = if remaining || b.issues.unwrap_or_default() {
            let entries: Vec<Value> = library::load(&folder, "issues.json")?;
            Some(
                entries
                    .iter()
                    .filter(|x| !remaining || x["bestMarkers"].as_u64().unwrap_or(1) > 0)
                    .filter_map(|x| x["index"].as_u64())
                    .collect::<std::collections::BTreeSet<_>>(),
            )
        } else {
            None
        };
        v["issues"] = json!(filter.is_some());
        let list: Vec<_> = paths
            .iter()
            .enumerate()
            .filter(|(i, name)| {
                filter.as_ref().is_none_or(|f| f.contains(&(*i as u64)))
                    && name.to_lowercase().contains(&q)
            })
            .skip(offset as usize)
            .take(51)
            .map(|(i, name)| json!({"index":i,"path":name}))
            .collect();
        v["query"] = json!(q);
        v["next"] = json!((list.len() > 50).then(|| offset + 50));
        v["sources"] = json!(&list[..list.len().min(50)]);
    }
    Ok(v)
}

#[cfg(test)]
mod tests {
    use super::*;
    fn browse_request(user: u32, run: Option<String>, index: Option<usize>, offset: u64) -> Browse {
        Browse {
            user,
            package: "demo".into(),
            run,
            index,
            offset: Some(offset),
            query: None,
            issues: None,
            remaining: None,
            variant: None,
        }
    }
    #[test]
    fn scoped_source_browser() {
        let dir = tempfile::tempdir().unwrap();
        let base = scope(dir.path(), "emulator-1", 0, "demo");
        let id = hash(b"demo");
        let folder = base.join(&id);
        let root = folder.join("java");
        fs::create_dir_all(&root).unwrap();
        fs::write(base.join("latest"), id).unwrap();
        fs::write(folder.join("summary.json"), "{}").unwrap();
        let mut names: Vec<_> = (0..51).map(|i| format!("Demo{i}.java")).collect();
        names.push("../Outside.java".into());
        fs::write(
            folder.join("index.json"),
            serde_json::to_vec(&names).unwrap(),
        )
        .unwrap();
        fs::write(folder.join("Outside.java"), "no").unwrap();
        fs::write(root.join("Demo0.java"), "a".repeat(32767) + "Я").unwrap();
        let read = |b| browse(dir.path(), "emulator-1", b);
        let page = read(browse_request(0, None, None, 0)).unwrap();
        assert_eq!(page["next"], 50);
        let page = read(browse_request(0, None, None, 50)).unwrap();
        assert_eq!(page["sources"].as_array().unwrap().len(), 2);
        let first = read(browse_request(0, None, Some(0), 0)).unwrap();
        assert_eq!(first["next"], 32767);
        let last = read(browse_request(0, None, Some(0), 32767)).unwrap();
        assert_eq!(last["source"], "Я");
        assert!(last["next"].is_null());
        assert!(read(browse_request(0, None, Some(0), 32768)).is_err());
        assert!(read(browse_request(0, None, Some(51), 0)).is_err());
        assert!(read(browse_request(0, Some("../demo".into()), None, 0)).is_err());
        assert!(read(browse_request(10, None, None, 0)).is_err());
    }
    #[test]
    fn variant_selection_is_scoped_to_the_index() {
        let dir = tempfile::tempdir().unwrap();
        let base = scope(dir.path(), "emulator-1", 0, "demo");
        let id = hash(b"demo");
        let folder = base.join(&id);
        for sub in ["java", "simple"] {
            fs::create_dir_all(folder.join(sub)).unwrap();
            fs::write(folder.join(sub).join("Demo.java"), sub).unwrap();
        }
        fs::write(base.join("latest"), id).unwrap();
        fs::write(folder.join("summary.json"), r#"{"mode":"quality"}"#).unwrap();
        fs::write(folder.join("index.json"), r#"["Demo.java"]"#).unwrap();
        fs::write(
            folder.join("issues.json"),
            r#"[{"index":0,"best":"simple","alternatives":[{"mode":"simple"}]}]"#,
        )
        .unwrap();
        let read = |variant: &str| {
            let mut b = browse_request(0, None, Some(0), 0);
            b.variant = Some(variant.into());
            browse(dir.path(), "emulator-1", b)
        };
        assert_eq!(read("best").unwrap()["source"], "simple");
        assert_eq!(read("original").unwrap()["source"], "java");
        assert!(read("structured").is_err());
        assert!(read("../").is_err());
    }
    #[test]
    fn diagnostic_offsets_are_utf8_bytes() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("Demo.java");
        let text = "/* строка */\r\n  JADX ERROR: Types fix failed\n  Method not decompiled: test";
        fs::write(&file, text).unwrap();
        let (errors, stubs, points) = markers(&file).unwrap();
        assert_eq!((errors, stubs), (1, 1));
        assert_eq!(points[0]["line"], 2);
        assert_eq!(points[1]["offset"], text.find("Method").unwrap());
    }
    #[test]
    fn reject_unverified_engine() {
        let tmp = tempfile::tempdir().unwrap();
        fs::write(tmp.path().join(JAR), b"invalid").unwrap();
        assert!(checked(tmp.path()).is_err());
    }
}
