//! A dead WebView2 browser can leave its host window responsive but blank.
use super::*;
use std::os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle};
use windows_sys::Win32::{
    Foundation::WAIT_OBJECT_0,
    System::Threading::{OpenProcess, PROCESS_SYNCHRONIZE, WaitForSingleObject},
};
pub(crate) const RECOVERY: &str = "bridge-recovery";
pub(crate) const LAST: &str = "bridge-recovery-final";

fn replacement(
    label: &str,
    state: Option<&Bridge>,
    configured: bool,
) -> Option<(&'static str, u64)> {
    if state.is_some() || !configured {
        return None;
    }
    match label {
        "main" => Some((RECOVERY, 300)),
        RECOVERY => Some((LAST, 1500)),
        _ => None,
    }
}

pub fn watch(window: tauri::WebviewWindow) {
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
            // No dispatch can race the decision to replace an uninitialized window.
            let retry = {
                let mut active = WINDOW.lock().unwrap();
                if *active != label {
                    return;
                }
                let next = replacement(&label, BRIDGE.get(), ACCESS.get().is_some());
                if let Some((name, _)) = next {
                    *active = name;
                }
                next
            };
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
