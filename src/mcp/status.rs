//! Only status is subject to this deadline. No device action is ever retried or cancelled.
use super::*;
use std::collections::BTreeMap;
use tokio::sync::oneshot;
#[derive(Default)]
struct Pending {
    next: u64,
    entries: BTreeMap<u64, (Value, oneshot::Sender<()>, bool)>,
}
impl Pending {
    fn add(&mut self, id: &Value) -> Option<(u64, oneshot::Receiver<()>)> {
        if self.entries.len() >= 256 {
            return None;
        }
        self.next = self.next.checked_add(1)?;
        let (tx, rx) = oneshot::channel();
        self.entries.insert(self.next, (id.clone(), tx, false));
        Some((self.next, rx))
    }
    fn receive(&mut self, token: u64) -> bool {
        self.entries
            .get_mut(&token)
            .is_some_and(|(_, _, received)| !std::mem::replace(received, true))
    }
    fn missing(&self, token: u64) -> bool {
        matches!(self.entries.get(&token), Some((_, _, false)))
    }
    fn claim(&mut self, token: u64, id: &Value) -> bool {
        if !self
            .entries
            .get(&token)
            .is_some_and(|(saved, _, _)| saved == id)
        {
            return false;
        }
        self.entries.remove(&token);
        true
    }
}
static PENDING: std::sync::LazyLock<Mutex<Pending>> = std::sync::LazyLock::new(Default::default);
pub(super) fn receive(token: u64) -> bool {
    PENDING.lock().unwrap().receive(token)
}
pub(super) fn claim(token: u64, id: &Value) -> bool {
    PENDING.lock().unwrap().claim(token, id)
}
pub(super) fn emit(app: &AppHandle, mut event: Value) -> bool {
    milestone(Milestone::Dispatch);
    if event["name"] != "status" {
        return app.emit_to(target(), "mcp-request", event).is_ok();
    }
    let id = event["id"].clone();
    let Some((token, mut rx)) = PENDING.lock().unwrap().add(&id) else {
        return false;
    };
    event["statusToken"] = json!(token.to_string());
    let handle = app.clone();
    let retry = event.clone();
    tauri::async_runtime::spawn(async move {
        use tokio::time::{Duration, Instant, timeout, timeout_at};
        let deadline = Instant::now() + Duration::from_secs(30);
        if timeout(Duration::from_secs(2), &mut rx).await.is_ok() {
            return;
        }
        // A delayed first delivery can race this emission. Both must acquire
        // the same one-shot receipt before reading state in the frontend.
        if PENDING.lock().unwrap().missing(token) {
            milestone(Milestone::Redelivery);
            let _ = handle.emit_to(target(), "mcp-request", retry);
        }
        if timeout_at(deadline, rx).await.is_err() && claim(token, &id) {
            milestone(Milestone::StatusTimeout);
            let result = error(&id, -32001, "WebView status timeout");
            if CALL.get().is_some() {
                let ok = write_reply(io::stdout().lock(), &result).is_ok();
                finish_cli(if ok { 5 } else { 3 });
            } else {
                queue_output(handle, move |app| {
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
    assert!(pending.missing(a));
    assert!(pending.receive(a));
    assert!(!pending.missing(a));
    assert!(!pending.receive(a));
    assert!(!pending.claim(a, &json!("b")));
    assert!(pending.claim(a, &id));
    assert!(matches!(
        rx.try_recv(),
        Err(oneshot::error::TryRecvError::Closed)
    ));
    let (b, _) = pending.add(&id).unwrap();
    assert!(!pending.receive(a));
    assert!(pending.missing(b));
    assert!(!pending.claim(a, &id));
    assert!(pending.claim(b, &id));
    assert!(!pending.claim(b, &id));
    for _ in 0..256 {
        assert!(pending.add(&id).is_some());
    }
    assert!(pending.add(&id).is_none());
}
