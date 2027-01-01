//! A per-operation shell dialog. Its COM interface stays on a dedicated STA
//! thread, including cancellation while Show is dispatching modal messages.
use super::{PathBuf, R, err};
use std::sync::atomic::{AtomicBool, Ordering};

use std::cell::RefCell;
use std::os::windows::ffi::OsStringExt;
use windows::{
    Win32::{
        Foundation::{ERROR_CANCELLED, HWND},
        System::Com::{
            CLSCTX_INPROC_SERVER, COINIT_APARTMENTTHREADED, CoCreateInstance, CoInitializeEx,
            CoTaskMemFree, CoUninitialize,
        },
        System::{Ole::IOleWindow, Threading::GetCurrentThreadId},
        UI::{
            Shell::{
                Common::COMDLG_FILTERSPEC, FOS_ALLOWMULTISELECT, FOS_DONTADDTORECENT,
                FOS_FILEMUSTEXIST, FOS_FORCEFILESYSTEM, FOS_NOCHANGEDIR, FileOpenDialog,
                IFileOpenDialog, SIGDN_FILESYSPATH,
            },
            WindowsAndMessaging::{
                CreateWindowExW, DestroyWindow, GetWindowThreadProcessId, HWND_MESSAGE, KillTimer,
                PostMessageW, SetTimer, WM_CLOSE, WS_OVERLAPPED,
            },
        },
    },
    core::{Interface, w},
};

// The page that accepted the request is gone permanently. Unlike STOP,
// this must also cover a queued operation resetting STOP on entry.
static HOST_LOST: AtomicBool = AtomicBool::new(false);
pub(crate) fn host_lost() {
    HOST_LOST.store(true, Ordering::Release);
}
fn stopped() -> bool {
    super::stopped() || HOST_LOST.load(Ordering::Acquire)
}

thread_local! {
    static ACTIVE: RefCell<Option<IFileOpenDialog>> = const { RefCell::new(None) };
}

unsafe extern "system" fn tick(_: HWND, _: u32, _: usize, _: u32) {
    if !stopped() {
        return;
    }
    let _ = ACTIVE.try_with(|cell| {
        let Some(dialog) = cell.take() else { return };
        // Close can return S_OK without unblocking Show. Queue WM_CLOSE only
        // to the shell window returned by this object on our dedicated STA.
        // SAFETY: the dialog and window are owned by this callback's thread.
        unsafe {
            if let Ok(window) = dialog.cast::<IOleWindow>().and_then(|ole| ole.GetWindow())
                && !window.is_invalid()
                && GetWindowThreadProcessId(window, None) == GetCurrentThreadId()
            {
                let _ = PostMessageW(
                    Some(window),
                    WM_CLOSE,
                    Default::default(),
                    Default::default(),
                );
            } else {
                let _ = dialog.Close(ERROR_CANCELLED.to_hresult());
            }
        }
        cell.replace(Some(dialog));
    });
}

struct Apartment;
impl Drop for Apartment {
    fn drop(&mut self) {
        // SAFETY: constructed only after successful initialization on this thread.
        unsafe { CoUninitialize() };
    }
}

fn choose(limit: usize, privacy: bool) -> R<Vec<PathBuf>> {
    if stopped() {
        return Err("cancelled".into());
    }
    // SAFETY: fresh thread, COM objects released before the apartment guard.
    unsafe { CoInitializeEx(None, COINIT_APARTMENTTHREADED) }
        .ok()
        .map_err(err)?;
    let _apartment = Apartment;
    let dialog: IFileOpenDialog =
        unsafe { CoCreateInstance(&FileOpenDialog, None, CLSCTX_INPROC_SERVER) }.map_err(err)?;
    let spec = if privacy {
        COMDLG_FILTERSPEC {
            pszName: w!("APK / split APK / DEX"),
            pszSpec: w!("*.apk;*.dex"),
        }
    } else if limit == 1 {
        COMDLG_FILTERSPEC {
            pszName: w!("CheKakDroidTrim"),
            pszSpec: w!("*.age"),
        }
    } else {
        COMDLG_FILTERSPEC {
            pszName: w!("APK / split / APKS / APKM / XAPK"),
            pszSpec: w!("*.apk;*.apks;*.apkm;*.xapk"),
        }
    };
    // SAFETY: filter strings have static lifetime. No window handle or COM
    // pointer is shared across threads. The timer belongs only to this thread.
    unsafe {
        let mut flags = dialog.GetOptions().map_err(err)?
            | FOS_FORCEFILESYSTEM
            | FOS_NOCHANGEDIR
            | FOS_FILEMUSTEXIST
            | FOS_DONTADDTORECENT;
        if limit > 1 {
            flags |= FOS_ALLOWMULTISELECT;
        }
        dialog.SetOptions(flags).map_err(err)?;
        dialog.SetFileTypes(&[spec]).map_err(err)?;
        // The shell modal loop may discard thread messages without an HWND.
        // Route ticks through a private, message-only window instead.
        let sink = CreateWindowExW(
            Default::default(),
            w!("STATIC"),
            w!(""),
            WS_OVERLAPPED,
            0,
            0,
            0,
            0,
            Some(HWND_MESSAGE),
            None,
            None,
            None,
        )
        .map_err(err)?;
        let timer = SetTimer(Some(sink), 1, 100, Some(tick));
        if timer == 0 {
            let _ = DestroyWindow(sink);
            return Err("Could not start file picker cancellation timer".into());
        }
        ACTIVE.with(|cell| cell.replace(Some(dialog.clone())));
        let shown = dialog.Show(None);
        let _ = KillTimer(Some(sink), timer);
        let _ = DestroyWindow(sink);
        ACTIVE.with(|cell| cell.take());
        if stopped()
            || shown
                .as_ref()
                .is_err_and(|e| e.code() == ERROR_CANCELLED.to_hresult())
        {
            return Err("cancelled".into());
        }
        shown.map_err(err)?;
        let items = dialog.GetResults().map_err(err)?;
        let count = items.GetCount().map_err(err)? as usize;
        if count == 0 || count > limit {
            return Err("Invalid file count".into());
        }
        let mut paths = Vec::with_capacity(count);
        for index in 0..count {
            let item = items.GetItemAt(index as u32).map_err(err)?;
            let raw = item.GetDisplayName(SIGDN_FILESYSPATH).map_err(err)?;
            // GetDisplayName returns a NUL-terminated, task-allocated string.
            let name = std::ffi::OsString::from_wide(raw.as_wide());
            CoTaskMemFree(Some(raw.0.cast()));
            paths.push(PathBuf::from(name));
        }
        Ok(paths)
    }
}

fn pick(limit: usize, privacy: bool) -> R<Vec<PathBuf>> {
    std::thread::Builder::new()
        .name("archive-picker".into())
        .spawn(move || choose(limit, privacy))
        .map_err(err)?
        .join()
        .map_err(|_| "File picker thread failed".to_owned())?
}

pub fn encrypted() -> R<PathBuf> {
    pick(1, false)?.pop().ok_or_else(|| "cancelled".into())
}

pub fn apks(limit: usize) -> R<Vec<PathBuf>> {
    pick(limit, false)
}

pub fn privacy_files(limit: usize) -> R<Vec<PathBuf>> {
    pick(limit, true)
}
