//! Only status is subject to this deadline. No device action is ever retried or cancelled.
use super::*;
use std::collections::BTreeMap;
use tokio::sync::oneshot;
#[derive(Default)]
struct Pending {
    next: u64,
    entries: BTreeMap<u64, (Value, oneshot::Sender<()>)>,
}
impl Pending {
    fn add(&mut self, id: &Value) -> Option<(u64, oneshot::Receiver<()>)> {
        if self.entries.len() >= 256 {
            return None;
        }
        self.next = self.next.checked_add(1)?;
        let (tx, rx) = oneshot::channel();
        self.entries.insert(self.next, (id.clone(), tx));
        Some((self.next, rx))
    }
    fn claim(&mut self, token: u64, id: &Value) -> bool {
        if !self
            .entries
            .get(&token)
            .is_some_and(|(saved, _)| saved == id)
        {
            return false;
        }
        self.entries.remove(&token);
        true
    }
}
static PENDING: std::sync::LazyLock<Mutex<Pending>> = std::sync::LazyLock::new(Default::default);
pub(super) fn claim(token: u64, id: &Value) -> bool {
    PENDING.lock().unwrap().claim(token, id)
}
pub(super) fn emit(app: &AppHandle, mut event: Value) -> bool {
    milestone(Milestone::Dispatch);
    if event["name"] != "status" {
        return app.emit_to(target(), "mcp-request", event).is_ok();
    }
    let id = event["id"].clone();
    let Some((token, rx)) = PENDING.lock().unwrap().add(&id) else {
        return false;
    };
    event["statusToken"] = json!(token.to_string());
    let handle = app.clone();
    tauri::async_runtime::spawn(async move {
        if tokio::time::timeout(std::time::Duration::from_secs(30), rx)
            .await
            .is_err()
            && claim(token, &id)
        {
            milestone(Milestone::StatusTimeout);
            let result = error(&id, -32001, "WebView status timeout");
            if CALL.get().is_some() {
                let ok = write_reply(io::stdout().lock(), &result).is_ok();
                finish_cli(if ok { 5 } else { 3 });
            } else {
                write_from_webview(handle, move |app| {
                    send(&app, result);
                });
            }
        }
    });
    let sent = app.emit_to(target(), "mcp-request", &event).is_ok();
    if sent {
        milestone(Milestone::Emitted);
    }
    sent || !claim(token, &event["id"])
}

#[test]
fn one_terminal_response_per_status_even_when_ids_are_reused() {
    let mut pending = Pending::default();
    let id = json!("a");
    let (a, mut rx) = pending.add(&id).unwrap();
    assert!(!pending.claim(a, &json!("b")));
    assert!(pending.claim(a, &id));
    assert!(matches!(
        rx.try_recv(),
        Err(oneshot::error::TryRecvError::Closed)
    ));
    let (b, _) = pending.add(&id).unwrap();
    assert!(!pending.claim(a, &id));
    assert!(pending.claim(b, &id));
    assert!(!pending.claim(b, &id));
    for _ in 0..256 {
        assert!(pending.add(&id).is_some());
    }
    assert!(pending.add(&id).is_none());
}
