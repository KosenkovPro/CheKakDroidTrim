//! A dead WebView2 browser can leave its host window responsive but blank.
use super::*;
use std::os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle};
use windows_sys::Win32::{
    Foundation::WAIT_OBJECT_0,
    System::Threading::{OpenProcess, PROCESS_SYNCHRONIZE, WaitForSingleObject},
};
const RECOVERY: &str = "bridge-recovery";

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
                if label == "main" && BRIDGE.get().is_none() && ACCESS.get().is_some() {
                    *active = RECOVERY;
                    true
                } else {
                    false
                }
            };
            // Allow a native operation, including compensation, to finish on its own.
            drop(BUSY.lock().unwrap_or_else(|e| e.into_inner()));
            if retry {
                milestone(Milestone::Recovery);
                let mut cfg = host.config().app.windows[0].clone();
                cfg.label = RECOVERY.into();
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
