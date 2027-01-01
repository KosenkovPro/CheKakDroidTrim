//! A dead WebView2 browser can leave its host window responsive but blank.
use super::*;
use std::os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle};
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};
use windows_sys::Win32::{
    Foundation::WAIT_OBJECT_0,
    System::Threading::{OpenProcess, PROCESS_SYNCHRONIZE, WaitForSingleObject},
};
pub(crate) const RECOVERY: &str = "bridge-recovery";
pub(crate) const LAST: &str = "bridge-recovery-final";
const MARKER: &str = "webview-early-exit";
static DESKTOP_READY: AtomicBool = AtomicBool::new(false);

// Called under WINDOW, which also serializes the decision to replace a lost page.
pub(super) fn desktop_ready() {
    DESKTOP_READY.store(true, Ordering::Release);
}

fn eligible(configured: bool, desktop_ready: bool, age: Duration) -> bool {
    configured || (!desktop_ready && age < Duration::from_secs(15))
}

static CLOSING: AtomicBool = AtomicBool::new(false);
static STARTED: Mutex<Option<Instant>> = Mutex::new(None);

pub(super) fn closing() {
    CLOSING.store(true, Ordering::Release);
}

fn starts_with_picker(request: &Value) -> bool {
    let name = request
        .get("name")
        .or_else(|| request.pointer("/params/name"))
        .and_then(Value::as_str);
    matches!(
        name,
        Some("inspect_archive" | "archive_transfer" | "privacy_file")
    )
}

fn remaining(age: Duration, last_failure: Option<Duration>, guarded: bool) -> Duration {
    if guarded || last_failure.is_some_and(|elapsed| elapsed < Duration::from_secs(86400)) {
        Duration::from_secs(5).saturating_sub(age)
    } else {
        Duration::ZERO
    }
}

pub(super) fn settle(app: &AppHandle, label: &str) -> Duration {
    let last_failure = app
        .path()
        .app_local_data_dir()
        .ok()
        .and_then(|dir| fs::symlink_metadata(dir.join(MARKER)).ok())
        .filter(|m| m.is_file())
        .and_then(|m| m.modified().ok()?.elapsed().ok());
    let age = STARTED
        .lock()
        .unwrap()
        .map(|t| t.elapsed())
        .unwrap_or_default();
    // A native picker may outlive its WebView. Give the browser the same
    // startup grace period even on a fresh machine, before admitting the call.
    let picker = CALL.get().is_some_and(|c| starts_with_picker(&c.request))
        || FIRST
            .lock()
            .unwrap()
            .as_ref()
            .is_some_and(|f| starts_with_picker(&f.event));
    remaining(age, last_failure, label != "main" || picker)
}

fn replacement(
    label: &str,
    state: Option<&Bridge>,
    starting: bool,
) -> Option<(&'static str, u64)> {
    if state.is_some() || !starting {
        return None;
    }
    match label {
        "main" => Some((RECOVERY, 300)),
        RECOVERY => Some((LAST, 1500)),
        _ => None,
    }
}

pub fn watch(window: tauri::WebviewWindow) {
    let started = Instant::now();
    *STARTED.lock().unwrap() = Some(started);
    let host = window.app_handle().clone();
    let label = window.label().to_owned();
    let _ = window.with_webview(move |wv| {
        // SAFETY: the WebView controller is queried only on its owning thread.
        // The returned process handle grants wait access only, and is owned once.
        let process = unsafe {
            let Ok(view) = wv.controller().CoreWebView2() else {
                return;
            };
            let mut pid = 0;
            if view.BrowserProcessId(&mut pid).is_err() || pid == 0 {
                return;
            }
            let handle = OpenProcess(PROCESS_SYNCHRONIZE, 0, pid);
            if handle.is_null() {
                return;
            }
            OwnedHandle::from_raw_handle(handle)
        };
        std::thread::spawn(move || {
            // SAFETY: process is alive as an owned handle for the duration of this wait.
            if unsafe { WaitForSingleObject(process.as_raw_handle(), u32::MAX) } != WAIT_OBJECT_0 {
                return;
            }
            let Some(old) = host.get_webview_window(&label) else {
                return;
            };
            if CLOSING.load(Ordering::Acquire) {
                return;
            }
            // No dispatch can race the decision to replace an uninitialized window.
            let retry = {
                let mut active = WINDOW.lock().unwrap();
                if *active != label {
                    return;
                }
                let starting = eligible(
                    ACCESS.get().is_some(),
                    DESKTOP_READY.load(Ordering::Acquire),
                    started.elapsed(),
                );
                let next = replacement(&label, BRIDGE.get(), starting);
                if let Some((name, _)) = next {
                    *active = name;
                }
                next
            };
            if ACCESS.get().is_some()
                && started.elapsed() < Duration::from_secs(15)
                && let Ok(dir) = host.path().app_local_data_dir()
            {
                // Only the mtime is needed. No request or device details are persisted.
                let _ = save(&dir.join(MARKER), b"");
            }
            // An open picker holds BUSY until its modal loop returns. Once the
            // page is lost it can no longer send Cancel. Signal only our picker
            // before waiting, leaving writes and compensation undisturbed.
            if retry.is_none() {
                crate::picker::host_lost();
            }
            // Allow a native operation, including compensation, to finish on its own.
            drop(BUSY.lock().unwrap_or_else(|e| e.into_inner()));
            if let Some((name, delay)) = retry {
                // Give the failed browser time to release the WebView2 profile.
                // The original startup deadline remains in force throughout.
                std::thread::sleep(std::time::Duration::from_millis(delay));
                if BRIDGE.get().is_some() || host.get_webview_window(&label).is_none() {
                    return;
                }
                milestone(if name == RECOVERY {
                    Milestone::Recovery
                } else {
                    Milestone::FinalRecovery
                });
                let mut cfg = host.config().app.windows[0].clone();
                cfg.label = name.into();
                if let Ok(replacement) =
                    tauri::WebviewWindowBuilder::from_config(&host, &cfg).and_then(|b| b.build())
                {
                    watch(replacement);
                    let _ = old.destroy();
                    return;
                }
            }
            // Never replay a command or silently reconnect an established session.
            if host.get_webview_window(&label).is_some() {
                eprintln!("WebView2 browser exited. Check device state before retrying.");
                finish_app(&host, 6);
            }
        });
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn picker_grace_period_covers_both_transports() {
        for name in ["archive_transfer", "inspect_archive", "privacy_file"] {
            assert!(starts_with_picker(&json!({"name":name})));
            assert!(starts_with_picker(&json!({"params":{"name":name}})));
        }
        assert!(!starts_with_picker(&json!({"name":"status"})));
        assert!(!starts_with_picker(
            &json!({"args":{"name":"archive_transfer"}})
        ));
    }
    #[test]
    fn settle_only_guarded_or_recent_failures() {
        let secs = Duration::from_secs;
        assert_eq!(remaining(secs(1), None, false), Duration::ZERO);
        assert_eq!(remaining(secs(1), Some(secs(86400)), false), Duration::ZERO);
        assert_eq!(remaining(secs(1), Some(secs(86399)), false), secs(4));
        assert_eq!(remaining(secs(1), None, true), secs(4));
        assert_eq!(remaining(secs(8), Some(secs(0)), true), Duration::ZERO);
    }
    #[test]
    fn desktop_retry_ends_at_readiness_or_timeout() {
        assert!(eligible(false, false, Duration::from_secs(1)));
        assert!(!eligible(false, true, Duration::ZERO));
        assert!(!eligible(false, false, Duration::from_secs(15)));
        assert!(eligible(true, false, Duration::from_secs(30)));
    }
    #[test]
    fn replacements_only_before_dispatch_and_inside_startup() {
        assert_eq!(replacement("main", None, true).unwrap().0, RECOVERY);
        assert_eq!(replacement(RECOVERY, None, true).unwrap().0, LAST);
        assert_eq!(replacement(LAST, None, true), None);
        for label in ["main", RECOVERY, LAST] {
            assert_eq!(replacement(label, None, false), None);
            for state in [Bridge::Ready, Bridge::Expired] {
                assert_eq!(replacement(label, Some(&state), true), None);
            }
        }
    }
}
