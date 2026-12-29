// Named-file interruption runs on all hosts. Only the Linux ENOSPC case needs a private tmpfs.
use super::*;

fn secret() -> SecretString {
    SecretString::from("isolated archive fixture".to_owned())
}
fn fixture(stage: &Path, bytes: usize) -> Value {
    let data = vec![43u8; bytes];
    fs::write(stage.join("0.apk"), &data).unwrap();
    json!({"format":FORMAT,"device":hash(b"lab"),"profile":10,"package":"example.test",
           "files":[{"name":"0.apk","bytes":bytes,"sha256":hash(&data)}]})
}

// Stop the child at a real write boundary. The parent verifies the partial file
// on disk and kills the producer without giving tempfile a chance to run Drop.
struct Paused<'a>(&'a mut fs::File);
impl Write for Paused<'_> {
    fn write(&mut self, data: &[u8]) -> std::io::Result<usize> {
        use std::io::Seek;
        let n = self.0.write(data)?;
        if self.0.stream_position()? >= 64 * 1024 {
            self.0.sync_all()?;
            println!("partial on disk {}", self.0.stream_position()?);
            std::io::stdout().flush()?;
            let mut line = String::new();
            std::io::stdin().read_line(&mut line)?;
            return Err(std::io::Error::other("parent disconnected"));
        }
        Ok(n)
    }
    fn flush(&mut self) -> std::io::Result<()> {
        self.0.flush()
    }
}

#[cfg(target_os = "linux")]
fn check_vault(dir: &Path) {
    let source = tempfile::tempdir().unwrap();
    let stage = source.path();
    let root = vault::root(dir, "lab", 10, "example.test");
    let mut previous = fixture(stage, 64 * 1024);
    let first = hash(b"first transfer");
    assert!(!vault::import_once(&root, stage, &mut previous, &first).unwrap());
    let id = previous["archiveId"].as_str().unwrap();
    let second = hash(b"retry after failure");
    let before = fs::read(root.join(id).join("manifest.json")).unwrap();
    for writing_manifest in [false, true] {
        let mut next = fixture(
            stage,
            if writing_manifest {
                64 * 1024
            } else {
                2 * 1024 * 1024
            },
        );
        if writing_manifest {
            // A reused object leaves only the manifest and import receipt to write.
            next["metadata"] = json!({"description":"x".repeat(2*1024*1024)});
        }
        let error = vault::import_once(&root, stage, &mut next, &second).unwrap_err();
        assert!(error.contains("os error 28"), "{error}");
        assert_eq!(fs::read_dir(root.join("objects")).unwrap().count(), 1);
        assert_eq!(fs::read_dir(&root).unwrap().count(), 2);
        assert_eq!(
            fs::read(root.join(id).join("manifest.json")).unwrap(),
            before
        );
        let copy = tempfile::tempdir().unwrap();
        vault::portable_stage(dir, "lab", 10, "example.test", id, copy.path()).unwrap();
        assert_eq!(
            fs::read(copy.path().join("0.apk")).unwrap(),
            vec![43; 64 * 1024]
        );
    }
    let mut retry = fixture(stage, 128 * 1024);
    assert!(!vault::import_once(&root, stage, &mut retry, &second).unwrap());
    assert!(vault::import_once(&root, stage, &mut retry, &second).unwrap());
    assert_eq!(fs::read_dir(&root).unwrap().count(), 3);
    println!(
        "PASS vault ENOSPC on object and manifest, previous generation intact, retry idempotent"
    );
}

#[cfg(target_os = "linux")]
#[test]
#[ignore = "needs isolated 1 MiB tmpfs and a child process"]
fn disk_full_and_interruption() {
    let mount = PathBuf::from(std::env::var_os("TRIM_FAULT_DIR").unwrap());
    check_vault(tempfile::tempdir_in(&mount).unwrap().path());
    check_exports(tempfile::tempdir_in(&mount).unwrap().path(), false);
}

#[test]
#[ignore = "child process used by the interruption tests"]
fn interrupted_writer() {
    use std::io::IsTerminal;
    assert!(!std::io::stdin().is_terminal());
    let stage = PathBuf::from(std::env::var_os("TRIM_TEST_CHILD_STAGE").unwrap());
    let mount = PathBuf::from(std::env::var_os("TRIM_FAULT_DIR").unwrap());
    let m = fixture(&stage, 512 * 1024);
    let write = |f: &mut fs::File| seal(Paused(f), &stage, &m, secret());
    if std::env::var("TRIM_NAMED").unwrap() == "true" {
        publish_named(&mount, write).unwrap();
    } else {
        publish(&mount, write).unwrap();
    }
    panic!("child completed unexpectedly");
}

#[test]
#[ignore = "run separately from other memory-intensive encrypted transfers"]
fn interrupted_named_export() {
    check_exports(tempfile::tempdir().unwrap().path(), true);
}

fn check_exports(dir: &Path, named: bool) {
    use std::{
        io::BufRead,
        process::{Command, Stdio},
    };
    let stage = tempfile::tempdir().unwrap();
    let source = stage.path();
    let declared = fixture(source, 128 * 1024);
    let export = || {
        let write = |f: &mut fs::File| seal(f, source, &declared, secret());
        if named {
            publish_named(dir, write)
        } else {
            publish(dir, write)
        }
    };
    let (first, path) = export().unwrap();
    let original = fs::read(&path).unwrap();
    let entries = || {
        fs::read_dir(dir)
            .unwrap()
            .map(|e| e.unwrap().path())
            .collect::<Vec<_>>()
    };
    if !named {
        let oversized = fixture(source, 2 * 1024 * 1024);
        let failed = publish(dir, |f| seal(f, source, &oversized, secret())).unwrap_err();
        assert!(failed.contains("os error 28"), "{failed}");
        assert_eq!(entries(), vec![path.clone()]);
        let mut encrypted = vec![];
        seal(&mut encrypted, source, &oversized, secret()).unwrap();
        {
            let unpack = tempfile::tempdir_in(dir).unwrap();
            let err = open(
                &encrypted[..],
                unpack.path(),
                "lab",
                10,
                "example.test",
                secret(),
            )
            .unwrap_err();
            assert!(
                err.starts_with("Insufficient storage for APK staging"),
                "{err}"
            );
            assert!(fs::read_dir(unpack.path()).unwrap().next().is_none());
        }
        // Consume space only after the APK was opened, past the capacity check.
        // The small export spans multiple encrypted chunks, forcing another read.
        {
            struct Race<'a> {
                input: &'a [u8],
                stage: &'a Path,
                filled: bool,
            }
            impl Read for Race<'_> {
                fn read(&mut self, buf: &mut [u8]) -> std::io::Result<usize> {
                    if !self.filled && self.stage.join("0.apk").exists() {
                        let free = fs2::available_space(self.stage)?;
                        assert!(free <= 2 * 1024 * 1024);
                        fs::write(self.stage.join("other"), vec![1; free as usize])?;
                        self.filled = true;
                    }
                    self.input.read(buf)
                }
            }
            let unpack = tempfile::tempdir_in(dir).unwrap();
            let mut race = Race {
                input: &original,
                stage: unpack.path(),
                filled: false,
            };
            let err = open(
                &mut race,
                unpack.path(),
                "lab",
                10,
                "example.test",
                secret(),
            )
            .unwrap_err();
            assert!(race.filled && err.contains("os error 28"), "{err}");
        }
        assert_eq!(entries(), vec![path.clone()]);
        println!("PASS ENOSPC on encrypted export and import staging");
    }
    let child_stage = tempfile::tempdir().unwrap();
    let mut child = Command::new(std::env::current_exe().unwrap())
        .args([
            "--ignored",
            "--exact",
            "transfer::faults::interrupted_writer",
            "--nocapture",
        ])
        .env("TRIM_FAULT_DIR", dir)
        .env("TRIM_NAMED", named.to_string())
        .env("TRIM_TEST_CHILD_STAGE", child_stage.path())
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .spawn()
        .unwrap();
    let ready = BufReader::new(child.stdout.take().unwrap())
        .lines()
        .find_map(|line| {
            line.unwrap()
                .split_once("partial on disk ")
                .map(|(_, n)| n.parse::<usize>().unwrap())
        });
    let pending = entries();
    child.kill().unwrap();
    let status = child.wait().unwrap();
    let n = ready.unwrap();
    assert!(!status.success());
    #[cfg(unix)]
    assert_eq!(
        std::os::unix::process::ExitStatusExt::signal(&status),
        Some(9)
    );
    assert!((65536..512 * 1024).contains(&n));
    if named {
        assert_eq!(pending.len(), 2);
        let partial = pending.iter().find(|p| **p != path).unwrap();
        assert_eq!(partial.extension().unwrap(), "partial");
        let residue = fs::read(partial).unwrap();
        assert_eq!(residue.len(), n);
        assert!(residue.starts_with(b"age-encryption.org/v1"));
        assert!(
            open(
                &residue[..],
                tempfile::tempdir().unwrap().path(),
                "lab",
                10,
                "example.test",
                secret()
            )
            .is_err()
        );
    } else {
        assert_eq!(pending, vec![path.clone()]);
        assert_eq!(entries(), vec![path.clone()]);
    }
    let tmp = tempfile::tempdir().unwrap();
    assert!(
        open(
            &original[..n],
            tmp.path(),
            "lab",
            10,
            "example.test",
            secret()
        )
        .is_err()
    );
    assert_eq!(fs::read(&path).unwrap(), original);
    assert_eq!(fixture(source, 128 * 1024), declared);
    let (next, retry) = export().unwrap();
    assert_ne!(first, next);
    for p in [path, retry] {
        let out = tempfile::tempdir().unwrap();
        assert_eq!(
            open(
                fs::File::open(p).unwrap(),
                out.path(),
                "lab",
                10,
                "example.test",
                secret()
            )
            .unwrap(),
            declared
        );
    }
    println!(
        "PASS forced exit after {} bytes, named={named}, original and retry verified",
        n
    );
}
