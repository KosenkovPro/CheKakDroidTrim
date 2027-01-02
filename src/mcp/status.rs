//! Status has an execution deadline. Ordinary calls bound delivery and reply transfer separately.
use super::*;
use std::collections::BTreeMap;
use tokio::sync::oneshot;
#[derive(Clone, Copy, PartialEq, Debug)]
enum Stage {
    Dispatched,
    Received,
    Synced,
}
#[derive(Default)]
struct Pending {
    next: u64,
    entries: BTreeMap<u64, (Value, oneshot::Sender<()>, Stage)>,
}
impl Pending {
    fn add(&mut self, id: &Value) -> Option<(u64, oneshot::Receiver<()>)> {
        if self.entries.len() >= 256 {
            return None;
        }
        self.next = self.next.checked_add(1)?;
        let (tx, rx) = oneshot::channel();
        self.entries
            .insert(self.next, (id.clone(), tx, Stage::Dispatched));
        Some((self.next, rx))
    }
    fn receive(&mut self, token: u64) -> bool {
        self.entries.get_mut(&token).is_some_and(|(_, _, stage)| {
            if *stage != Stage::Dispatched {
                return false;
            }
            *stage = Stage::Received;
            true
        })
    }
    fn sync(&mut self, token: u64) -> bool {
        if let Some((_, _, stage @ Stage::Received)) = self.entries.get_mut(&token) {
            *stage = Stage::Synced;
            return true;
        }
        false
    }
    fn expire(&mut self, token: u64, id: &Value) -> Option<Stage> {
        let stage = self.entries.get(&token)?.2;
        self.claim(token, id).then_some(stage)
    }
    fn missing(&self, token: u64) -> bool {
        matches!(self.entries.get(&token), Some((_, _, Stage::Dispatched)))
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
pub(super) fn sync(token: u64) -> bool {
    PENDING.lock().unwrap().sync(token)
}
pub(super) fn receive(token: u64) -> bool {
    PENDING.lock().unwrap().receive(token)
}
pub(super) fn claim(token: u64, id: &Value) -> bool {
    PENDING.lock().unwrap().claim(token, id)
}
// Separate from status so a delayed receipt cannot claim a different kind of call.
// Dropping the sender on receipt releases the timer before any device work starts.
static DELIVERY: std::sync::LazyLock<Mutex<Pending>> = std::sync::LazyLock::new(Default::default);

pub(super) fn accept(token: u64, id: &Value) -> bool {
    DELIVERY.lock().unwrap().claim(token, id)
}

// A tasks/result request can legitimately span a 30-minute observation.
// Bound silence from the WebView, not the execution time of the operation.
// Delivery tokens remain unique even when clients reuse JSON-RPC ids.
type Waiters = BTreeMap<u64, (Value, tokio::sync::watch::Sender<()>)>;
static WAITERS: Mutex<Waiters> = Mutex::new(BTreeMap::new());

pub(super) fn take_waiter(token: u64, id: &Value) -> bool {
    let mut pending = WAITERS.lock().unwrap();
    if pending.get(&token).is_some_and(|(saved, _)| saved == id) {
        pending.remove(&token);
        return true;
    }
    false
}

pub(super) fn pulse(token: u64, id: &Value) {
    if let Some((saved, tx)) = WAITERS.lock().unwrap().get(&token)
        && saved == id
    {
        let _ = tx.send(());
    }
}

pub(super) fn watch_result(app: AppHandle, token: u64, id: Value) -> bool {
    let (tx, mut rx) = tokio::sync::watch::channel(());
    {
        let mut pending = WAITERS.lock().unwrap();
        if pending.len() >= 256 {
            drop(pending);
            queue_output(app, move |app| {
                send(&app, error(&id, -32603, "Too many pending task requests"));
            });
            return false;
        }
        pending.insert(token, (id.clone(), tx));
    }
    tauri::async_runtime::spawn(async move {
        use tokio::time::{Duration, timeout};
        // Background WebViews can coalesce timers to one tick per minute.
        while let Ok(changed) = timeout(Duration::from_secs(90), rx.changed()).await {
            if changed.is_err() {
                return;
            }
        }
        if take_waiter(token, &id) {
            let mut lost = error(
                &id,
                -32001,
                "WebView stopped responding. Check the existing task with tasks/get.",
            );
            lost["error"]["data"] = json!({"lastStage":"WaitingForTask","retrySafe":false});
            queue_output(app, move |app| {
                send(&app, lost);
            });
        }
    });
    true
}

#[test]
fn waiting_task_ignores_late_heartbeat_and_reused_id() {
    let (tx, mut rx) = tokio::sync::watch::channel(());
    let id = json!("reused");
    let token = u64::MAX;
    WAITERS.lock().unwrap().insert(token, (id.clone(), tx));
    pulse(token - 1, &id);
    pulse(token, &Value::Null);
    assert!(!rx.has_changed().unwrap());
    pulse(token, &id);
    assert!(rx.has_changed().unwrap());
    rx.borrow_and_update();
    assert!(!take_waiter(token - 1, &id));
    assert!(!take_waiter(token, &Value::Null));
    assert!(take_waiter(token, &id));
    assert!(rx.has_changed().is_err());
    assert!(!take_waiter(token, &id));
}

static REPLIES: std::sync::LazyLock<Mutex<Pending>> = std::sync::LazyLock::new(Default::default);

pub(super) fn ready(app: AppHandle, id: Value) -> Option<String> {
    let (token, rx) = REPLIES.lock().unwrap().add(&id)?;
    tauri::async_runtime::spawn(async move {
        use tokio::time::{Duration, timeout};
        if timeout(Duration::from_secs(30), rx).await.is_ok() || !finish(token, &id) {
            return;
        }
        let mut result = error(
            &id,
            -32001,
            "WebView reply lost. Outcome unknown. Check state before retrying.",
        );
        result["error"]["data"] = json!({"lastStage":"ResultReady","retrySafe":false});
        if CALL.get().is_some() {
            let ok = write_reply(io::stdout().lock(), &result).is_ok();
            finish_cli(if ok { 5 } else { 3 });
        } else {
            queue_output(app, move |app| {
                send(&app, result);
            });
        }
    });
    Some(token.to_string())
}

pub(super) fn finish(token: u64, id: &Value) -> bool {
    REPLIES.lock().unwrap().claim(token, id)
}

fn delivery(app: &AppHandle, mut event: Value) -> bool {
    if event.get("id").is_none() {
        // Cancellation notifications have no reply.
        return app.emit_to(target(), "mcp-request", event).is_ok();
    }
    let id = event["id"].clone();
    let Some((token, rx)) = DELIVERY.lock().unwrap().add(&id) else {
        return false;
    };
    event["deliveryToken"] = json!(token.to_string());
    let handle = app.clone();
    tauri::async_runtime::spawn(async move {
        use tokio::time::{Duration, timeout};
        if timeout(Duration::from_secs(30), rx).await.is_ok() || !accept(token, &id) {
            return;
        }
        let mut result = error(&id, -32001, "WebView delivery timeout");
        result["error"]["data"] = json!({"lastStage":"Dispatched"});
        if CALL.get().is_some() {
            let ok = write_reply(io::stdout().lock(), &result).is_ok();
            finish_cli(if ok { 5 } else { 3 });
        } else {
            queue_output(handle, move |app| {
                send(&app, result);
            });
        }
    });
    app.emit_to(target(), "mcp-request", &event).is_ok() || !accept(token, &event["id"])
}

#[test]
fn late_delivery_cannot_start_work_or_consume_a_reused_request_id() {
    let mut pending = Pending::default();
    let id = json!("x");
    let (expired, _) = pending.add(&id).unwrap();
    assert!(pending.claim(expired, &id));
    let (next, mut timer) = pending.add(&id).unwrap();
    assert!(!pending.claim(expired, &id));
    assert!(!pending.claim(next, &json!("y")));
    assert!(pending.claim(next, &id));
    assert!(matches!(
        timer.try_recv(),
        Err(oneshot::error::TryRecvError::Closed)
    ));
    assert!(!pending.claim(next, &id));
}

pub(super) fn emit(app: &AppHandle, mut event: Value) -> bool {
    milestone(Milestone::Dispatch);
    if event["name"] != "status" {
        return delivery(app, event);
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
        if timeout_at(deadline, rx).await.is_err() {
            let Some(stage) = PENDING.lock().unwrap().expire(token, &id) else {
                return;
            };
            milestone(Milestone::StatusTimeout);
            let mut result = error(&id, -32001, "WebView status timeout");
            result["error"]["data"] = json!({"lastStage":format!("{stage:?}")});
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
fn timeout_only_reports_last_confirmed_stage() {
    let mut pending = Pending::default();
    let id = json!(1);
    for stage in [Stage::Dispatched, Stage::Received, Stage::Synced] {
        let (token, _rx) = pending.add(&id).unwrap();
        assert!(!pending.sync(token));
        if stage != Stage::Dispatched {
            assert!(pending.receive(token));
        }
        if stage == Stage::Synced {
            assert!(pending.sync(token));
        }
        if stage != Stage::Dispatched {
            assert!(!pending.receive(token));
        }
        assert_eq!(pending.expire(token, &json!(2)), None);
        assert_eq!(pending.expire(token, &id), Some(stage));
        assert_eq!(pending.expire(token, &id), None);
        assert!(!pending.claim(token, &id));
    }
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

#[test]
fn lost_reply_does_not_consume_a_new_response() {
    let id = json!(123);
    let add = || REPLIES.lock().unwrap().add(&id).unwrap().0;
    let token = add();
    assert!(!finish(token, &json!(456)));
    assert!(finish(token, &id));
    let next = add();
    assert!(!finish(token, &id));
    assert!(finish(next, &id));
}
