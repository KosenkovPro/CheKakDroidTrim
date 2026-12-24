//! Portable generation format. The only plaintext temporary files are the
//! numbered APKs needed for signature checks. Never unpack a caller's paths.
use super::*;
use age::secrecy::{ExposeSecret, SecretString};
use std::io::{BufReader, Read};

const FORMAT: &str = "CheKakDroidTrim-1";
const MAX_PARTS: usize = 1024;
const MAX_BYTES: u64 = 16 * 1024 * 1024 * 1024;
const MAX_MANIFEST: u64 = 1024 * 1024;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Request {
    user: u32,
    package: String,
    action: String,
    archive_id: Option<String>,
    transfer_id: Option<String>,
    passphrase: String,
}

// Hash the encrypted stream actually consumed by the authenticated reader.
// A renamed file retains its identity. A fresh export has a new identity.
struct Hashed<R>(R, Sha256);
impl<R: Read> Read for Hashed<R> {
    fn read(&mut self, buf: &mut [u8]) -> std::io::Result<usize> {
        let n = self.0.read(buf)?;
        self.1.update(&buf[..n]);
        Ok(n)
    }
}
struct Cancellable<R>(R);
impl<R: Read> Read for Cancellable<R> {
    fn read(&mut self, buf: &mut [u8]) -> std::io::Result<usize> {
        if stopped() {
            return Err(std::io::Error::other("cancelled"));
        }
        self.0.read(buf)
    }
}

fn parts(m: &Value) -> R<&Vec<Value>> {
    let files = m["files"]
        .as_array()
        .filter(|v| !v.is_empty() && v.len() <= MAX_PARTS)
        .ok_or("Invalid part count")?;
    let mut total = 0u64;
    for (i, f) in files.iter().enumerate() {
        let bytes = f["bytes"]
            .as_u64()
            .filter(|n| *n > 0)
            .ok_or("Invalid part size")?;
        total = total
            .checked_add(bytes)
            .filter(|n| *n <= MAX_BYTES)
            .ok_or("Archive too large")?;
        if f["name"] != format!("{i}.apk")
            || !f["sha256"]
                .as_str()
                .is_some_and(|s| s.len() == 64 && s.bytes().all(|c| c.is_ascii_hexdigit()))
        {
            return Err("Invalid part metadata".into());
        }
    }
    Ok(files)
}

fn append(w: &mut tar::Builder<impl Write>, name: &str, len: u64, data: impl Read) -> R<()> {
    let mut header = tar::Header::new_ustar();
    header.set_mode(0o600);
    header.set_size(len);
    header.set_entry_type(tar::EntryType::Regular);
    w.append_data(&mut header, name, Cancellable(data))
        .map_err(err)
}

fn seal(out: impl Write, stage: &Path, m: &Value, secret: SecretString) -> R<()> {
    let files = parts(m)?;
    let data = serde_json::to_vec(m).map_err(err)?;
    if data.len() as u64 > MAX_MANIFEST {
        return Err("Manifest too large".into());
    }
    let mut recipient = age::scrypt::Recipient::new(secret);
    recipient.set_work_factor(18);
    let encryptor =
        age::Encryptor::with_recipients(std::iter::once(&recipient as &dyn age::Recipient))
            .map_err(err)?;
    let mut writer = tar::Builder::new(encryptor.wrap_output(out).map_err(err)?);
    append(&mut writer, "manifest.json", data.len() as u64, &data[..])?;
    for f in files {
        let name = f["name"].as_str().ok_or("Part name")?;
        let file = fs::File::open(stage.join(name)).map_err(err)?;
        let len = file.metadata().map_err(err)?.len();
        if f["bytes"] != len {
            return Err("APK size changed".into());
        }
        append(&mut writer, name, len, file)?;
    }
    writer.into_inner().map_err(err)?.finish().map_err(err)?;
    Ok(())
}

fn unpack(input: impl Read, stage: &Path, serial: &str, user: u32, p: &str) -> R<Value> {
    let mut archive = tar::Archive::new(Cancellable(input));
    let mut m = Value::Null;
    let mut count = 0usize;
    for entry in archive.entries().map_err(err)?.raw(true) {
        let mut item = entry.map_err(err)?;
        if !item.header().entry_type().is_file() {
            return Err("Expected regular files".into());
        }
        if count == 0 {
            if item.path_bytes().as_ref() != b"manifest.json" || item.size() > MAX_MANIFEST {
                return Err("Missing or oversized manifest".into());
            }
            m = serde_json::from_reader(&mut item).map_err(err)?;
            if m["format"] != FORMAT
                || m["device"] != hash(serial.as_bytes())
                || m["profile"] != user
                || m["package"] != p
            {
                return Err("Archive format, device, profile or package mismatch".into());
            }
            vault::saved_generation(&m)?;
            parts(&m)?;
        } else {
            let part = &m["files"][count - 1];
            let name = format!("{}.apk", count - 1);
            if item.path_bytes().as_ref() != name.as_bytes() || part["bytes"] != item.size() {
                return Err("Unexpected archive entry".into());
            }
            let mut out = fs::File::create_new(stage.join(name)).map_err(err)?;
            let mut sha = Sha256::new();
            let mut buf = vec![0; 128 * 1024];
            let mut size = 0u64;
            loop {
                let n = item.read(&mut buf).map_err(err)?;
                if n == 0 {
                    break;
                }
                sha.update(&buf[..n]);
                out.write_all(&buf[..n]).map_err(err)?;
                size += n as u64;
            }
            if part["bytes"] != size || part["sha256"] != format!("{:x}", sha.finalize()) {
                return Err("Portable APK checksum mismatch".into());
            }
        }
        count += 1;
    }
    if count != parts(&m)?.len() + 1 {
        return Err("Missing archive parts".into());
    }
    // tar stops after the first zero header. Consume the remaining zero
    // block and require authenticated EOF before accepting the transfer.
    let mut tail = Vec::new();
    archive
        .into_inner()
        .take(513)
        .read_to_end(&mut tail)
        .map_err(err)?;
    if tail != [0u8; 512] {
        return Err("Invalid archive terminator".into());
    }
    Ok(m)
}

#[cfg(test)]
fn open(
    input: impl Read,
    stage: &Path,
    serial: &str,
    user: u32,
    p: &str,
    secret: SecretString,
) -> R<Value> {
    open_reported(input, stage, serial, user, p, secret, || Ok(()))
}

fn open_reported(
    input: impl Read,
    stage: &Path,
    serial: &str,
    user: u32,
    p: &str,
    secret: SecretString,
    unlocked: impl FnOnce() -> R<()>,
) -> R<Value> {
    let decrypt =
        age::Decryptor::new_buffered(BufReader::new(input)).map_err(|_| "Invalid age archive")?;
    if !decrypt.is_scrypt() {
        return Err("Expected password-encrypted age archive".into());
    }
    let mut key = age::scrypt::Identity::new(secret);
    key.set_max_work_factor(19);
    let reader = decrypt
        .decrypt(std::iter::once(&key as &dyn age::Identity))
        .map_err(|_| "Wrong passphrase or damaged archive")?;
    unlocked()?;
    unpack(reader, stage, serial, user, p)
}

fn filename(id: &str) -> R<String> {
    if id.len() != 32 || !id.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Err("Invalid transfer ID".into());
    }
    Ok(format!("{id}.tar.age"))
}

fn publish(exports: &Path, write: impl FnOnce(&mut fs::File) -> R<()>) -> R<(String, PathBuf)> {
    fs::create_dir_all(exports).map_err(err)?;
    #[cfg(target_os = "linux")]
    {
        use rustix::fs::{AtFlags, CWD, Mode, OFlags, linkat, openat};
        use std::os::fd::AsRawFd;
        // An unnamed inode disappears even on SIGKILL. Some filesystems (notably
        // network shares) lack O_TMPFILE, so retain the portable path below.
        if let Ok(fd) = openat(
            CWD,
            exports,
            OFlags::TMPFILE | OFlags::RDWR | OFlags::CLOEXEC,
            Mode::RUSR | Mode::WUSR,
        ) {
            let mut file = fs::File::from(fd);
            let mut random = [0u8; 16];
            getrandom::fill(&mut random).map_err(err)?;
            let token = format!("{:032x}", u128::from_be_bytes(random));
            let path = exports.join(filename(&token)?);
            write(&mut file)?;
            file.sync_all().map_err(err)?;
            if stopped() {
                return Err("cancelled".into());
            }
            // Both link operations fail if the intended destination exists.
            let linked = linkat(&file, "", CWD, &path, AtFlags::EMPTY_PATH).or_else(|_| {
                linkat(
                    CWD,
                    format!("/proc/self/fd/{}", file.as_raw_fd()),
                    CWD,
                    &path,
                    AtFlags::SYMLINK_FOLLOW,
                )
            });
            match linked {
                Ok(()) => return Ok((token, path)),
                Err(
                    rustix::io::Errno::NOENT | rustix::io::Errno::PERM | rustix::io::Errno::ACCESS,
                ) => {
                    // Sandboxes can deny both publication mechanisms. Copy only
                    // the completed ciphertext, never rerun the supplied closure.
                    use std::io::Seek;
                    file.rewind().map_err(err)?;
                    return publish_named(exports, |out| {
                        std::io::copy(&mut Cancellable(file), out)
                            .map(|_| ())
                            .map_err(err)
                    });
                }
                Err(e) => return Err(err(e)),
            }
        }
    }
    publish_named(exports, write)
}

fn publish_named(
    exports: &Path,
    write: impl FnOnce(&mut fs::File) -> R<()>,
) -> R<(String, PathBuf)> {
    fs::create_dir_all(exports).map_err(err)?;
    let mut file = tempfile::Builder::new()
        .prefix(".trim-export-")
        .suffix(".partial")
        .rand_bytes(24)
        .tempfile_in(exports)
        .map_err(err)?;
    let token = hash(file.path().to_string_lossy().as_bytes())[..32].to_owned();
    let name = filename(&token)?;
    write(file.as_file_mut())?;
    file.as_file().sync_all().map_err(err)?;
    if stopped() {
        return Err("cancelled".into());
    }
    let path = exports.join(&name);
    file.persist_noclobber(fs::canonicalize(exports).map_err(err)?.join(&name))
        .map_err(err)?;
    Ok((token, path))
}

pub fn run(dir: &Path, serial: &str, r: Request, event: &dyn Fn(Value)) -> R<Value> {
    run_with_picker(dir, serial, r, event, || {
        #[cfg(windows)]
        {
            picker::encrypted()
        }
        #[cfg(not(windows))]
        {
            rfd::FileDialog::new()
                .add_filter("CheKakDroidTrim", &["age"])
                .pick_file()
                .ok_or_else(|| "cancelled".into())
        }
    })
}

fn run_with_picker(
    dir: &Path,
    serial: &str,
    r: Request,
    event: &dyn Fn(Value),
    pick: impl FnOnce() -> R<PathBuf>,
) -> R<Value> {
    let action = match r.action.as_str() {
        "export" => "export",
        "import" => "import",
        _ => return Err("Invalid transfer arguments".into()),
    };
    // Report only fixed labels and elapsed time. Errors can include paths.
    let start = std::time::Instant::now();
    let report = |stage: &'static str, status: &str| {
        event(
            json!({"transfer":action,"stage":stage,"ms":start.elapsed().as_millis(),"status":status}),
        );
    };
    let current = std::cell::Cell::new("prepare");
    let step = |stage| {
        current.set(stage);
        report(stage, "running");
        if stopped() {
            Err("cancelled".to_owned())
        } else {
            Ok(())
        }
    };
    let result = execute(dir, serial, r, pick, &step);
    let status = match &result {
        Ok(_) => "ok",
        Err(e) if e == "cancelled" => "cancelled",
        Err(_) => "failed",
    };
    report(current.get(), status);
    result
}

fn execute(
    dir: &Path,
    serial: &str,
    r: Request,
    pick: impl FnOnce() -> R<PathBuf>,
    step: &dyn Fn(&'static str) -> R<()>,
) -> R<Value> {
    step("prepare")?;
    let secret = SecretString::from(r.passphrase);
    let user = r.user;
    let p = &r.package;
    if serial.is_empty() || !valid(p) || secret.expose_secret().trim().is_empty() {
        return Err("Missing transfer target or passphrase".into());
    }
    let tmp = tempfile::tempdir_in(dir).map_err(err)?;
    let stage = tmp.path();
    let exports = dir.join("transfers");
    match r.action.as_str() {
        "export" if r.transfer_id.is_none() => {
            let id = r.archive_id.as_deref().ok_or("Select an archive ID")?;
            step("lock")?;
            let _lease = acquire_device(dir)?;
            step("stage")?;
            let saved = vault::portable_stage(dir, serial, user, p, id, stage)?;
            step("verify")?;
            let checked = archive::check_parts(stage, p, parts(&saved)?.len())?;
            let mut m = json!({"format":FORMAT,"device":hash(serial.as_bytes()),"profile":user,"package":p,"fingerprint":saved["fingerprint"],"source":id,"files":saved["files"]});
            if let Some(generation) = vault::saved_generation(&saved)? {
                m["profileGeneration"] = json!(generation);
            }
            step("encrypt")?;
            let (token, path) = publish(&exports, |file| seal(file, stage, &m, secret))?;
            Ok(
                json!({"mode":"archive_transfer","action":"export","archiveId":id,"transferId":token,"path":path,"package":p,"profileGeneration":m["profileGeneration"],"files":m["files"],"verification":checked}),
            )
        }
        "import" if r.archive_id.is_none() => {
            let path = match r.transfer_id {
                Some(token) => exports.join(filename(&token)?),
                None => {
                    step("choose")?;
                    pick()?
                }
            };
            step("lock")?;
            let _lease = acquire_device(dir)?;
            step("open")?;
            if !fs::symlink_metadata(&path).map_err(err)?.is_file() {
                return Err("Expected regular input file".into());
            }
            let mut input = Hashed(fs::File::open(&path).map_err(err)?, Sha256::new());
            step("unlock")?;
            let m = open_reported(&mut input, stage, serial, user, p, secret, || {
                step("unpack")
            })?;
            step("verify")?;
            let checked = archive::check_parts(stage, p, parts(&m)?.len())?;
            step("metadata")?;
            let meta = lab::metadata(&stage.join("0.apk"))?;
            let mut v = json!({"package":p,"profile":user,"files":m["files"],"fingerprint":m["fingerprint"],"metadata":meta});
            if let Some(generation) = vault::saved_generation(&m)? {
                v["profileGeneration"] = json!(generation);
            }
            let key = format!("{:x}", input.1.finalize());
            step("store")?;
            let replayed =
                vault::import_once(&vault::root(dir, serial, user, p), stage, &mut v, &key)?;
            Ok(
                json!({"mode":"archive_transfer","action":"import","replayed":replayed,"transferSha256":key,"archiveId":v["archiveId"],"package":p,"profileGeneration":v["profileGeneration"],"files":v["files"],"reusedBytes":v["reusedBytes"],"verification":checked}),
            )
        }
        _ => Err("Invalid transfer arguments".into()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn picker_runs_outside_device_lock_and_trace_excludes_input() {
        let tmp = tempfile::tempdir().unwrap();
        let dir = tmp.path();
        let events = std::cell::RefCell::new(Vec::new());
        let observer = |v| events.borrow_mut().push(v);
        let request = || {
            serde_json::from_value(json!({
                "action":"import","user":10,"package":"example.secret","passphrase":"private value"
            }))
            .unwrap()
        };
        let run = |picker: &dyn Fn() -> R<PathBuf>| {
            run_with_picker(dir, "private serial", request(), &observer, picker)
        };
        assert_eq!(
            run(&|| {
                let _other = acquire_device(dir).unwrap();
                Err("cancelled".into())
            })
            .unwrap_err(),
            "cancelled"
        );
        let trace = events.take();
        assert_eq!(trace.len(), 3);
        assert_eq!(trace[1]["stage"], "choose");
        assert_eq!(trace[2]["status"], "cancelled");
        let path = dir.join("private filename");
        let lock = acquire_device(dir).unwrap();
        assert!(
            run(&|| Ok(path.clone()))
                .unwrap_err()
                .contains("device lock")
        );
        let trace = events.take();
        assert_eq!(trace.last().unwrap()["stage"], "lock");
        drop(lock);
        fs::write(&path, b"private input").unwrap();
        assert!(run(&|| Ok(path.clone())).is_err());
        let trace = events.take();
        assert_eq!(trace.last().unwrap()["stage"], "unlock");
        assert_eq!(trace.last().unwrap()["status"], "failed");
        let encoded = json!(trace).to_string();
        assert!(!encoded.contains("private") && !encoded.contains("secret"));
        assert!(!dir.join("apk").exists());
    }

    fn fixture() -> Value {
        json!({"format":FORMAT,"device":hash(b"lab"),"profile":10,"package":"example.test","files":[
        {"name":"0.apk","bytes":4,"sha256":hash(b"base")},{"name":"1.apk","bytes":5,"sha256":hash(b"split")}]})
    }
    fn sample(m: &Value, entries: &[(&str, &[u8])]) -> Vec<u8> {
        let mut w = tar::Builder::new(vec![]);
        let bytes = m.to_string();
        append(
            &mut w,
            "manifest.json",
            bytes.len() as u64,
            bytes.as_bytes(),
        )
        .unwrap();
        for (name, data) in entries {
            append(&mut w, name, data.len() as u64, *data).unwrap();
        }
        w.into_inner().unwrap()
    }
    #[test]
    fn strict_order_content_scope_and_terminator() {
        let m = fixture();
        let correct = &[
            ("0.apk", b"base".as_slice()),
            ("1.apk", b"split".as_slice()),
        ];
        let good = sample(&m, correct);
        let check = |bytes: &[u8]| {
            let tmp = tempfile::tempdir().unwrap();
            unpack(bytes, tmp.path(), "lab", 10, "example.test")
        };
        assert_eq!(check(&good).unwrap(), m);
        for invalid in [
            json!(-1),
            json!(2147483648u64),
            json!("12"),
            Value::Null,
            json!(true),
        ] {
            let mut bad = m.clone();
            bad["profileGeneration"] = invalid;
            assert!(check(&sample(&bad, correct)).is_err());
        }
        assert!(check(&good[..good.len() - 1]).is_err());
        assert!(check(&[good.clone(), vec![1]].concat()).is_err());
        assert!(check(&sample(&m, &correct[..1])).is_err());
        assert!(check(&sample(&m, &[("0.apk", b"base"), ("1.apk", b"wrong")])).is_err());
        assert!(check(&sample(&m, &[("0.apk", b"base"), ("0.apk", b"split")])).is_err());
        assert!(check(&sample(&m, &[("dir/0.apk", b"base")])).is_err());
        assert!(
            check(&sample(
                &m,
                &[("0.apk", b"base"), ("1.apk", b"split"), ("2.apk", b"x")]
            ))
            .is_err()
        );
        for key in ["device", "profile", "package", "format"] {
            let mut other = m.clone();
            other[key] = json!("other");
            assert!(check(&sample(&other, correct)).is_err())
        }
        let mut big = m;
        big["files"][0]["bytes"] = json!(MAX_BYTES);
        assert!(parts(&big).is_err());
        assert!(filename("../elsewhere").is_err());
    }
    #[test]
    fn age_roundtrip_and_authenticated_end() {
        let tmp = tempfile::tempdir().unwrap();
        fs::write(tmp.path().join("0.apk"), b"base").unwrap();
        fs::write(tmp.path().join("1.apk"), b"split").unwrap();
        let mut ciphertext = vec![];
        let pass = || SecretString::from("sample input for automated tests".to_owned());
        seal(&mut ciphertext, tmp.path(), &fixture(), pass()).unwrap();
        assert!(ciphertext.starts_with(b"age-encryption.org/v1"));
        let check = |bytes: &[u8], password| {
            let out = tempfile::tempdir().unwrap();
            open(bytes, out.path(), "lab", 10, "example.test", password)
        };
        assert_eq!(check(&ciphertext, pass()).unwrap(), fixture());
        assert!(check(&ciphertext, SecretString::from("wrong".to_owned())).is_err());
        assert!(check(&ciphertext[..ciphertext.len() - 1], pass()).is_err());
        *ciphertext.last_mut().unwrap() ^= 1;
        assert!(check(&ciphertext, pass()).is_err());
    }
    #[test]
    fn named_export_only_publishes_completed_writes() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        let (id, original) =
            publish_named(root, |f| f.write_all(b"complete").map_err(err)).unwrap();
        assert_eq!(original, root.join(filename(&id).unwrap()));
        assert!(
            publish_named(root, |f| {
                f.write_all(b"interrupted").map_err(err)?;
                Err("cancelled".into())
            })
            .is_err()
        );
        assert_eq!(fs::read_dir(root).unwrap().count(), 1);
        assert_eq!(fs::read(original).unwrap(), b"complete");
    }
    #[test]
    fn writer_error_propagates() {
        struct Full;
        impl Write for Full {
            fn write(&mut self, _: &[u8]) -> std::io::Result<usize> {
                Err(std::io::ErrorKind::StorageFull.into())
            }
            fn flush(&mut self) -> std::io::Result<()> {
                Ok(())
            }
        }
        let mut writer = tar::Builder::new(Full);
        assert!(append(&mut writer, "0.apk", 4, b"base".as_slice()).is_err());
    }
}

#[cfg(test)]
mod faults;
