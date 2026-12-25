//! JSON-file-backed local data domains. Memory is ported here first; notes,
//! reminders, usage and connectors follow the same pattern.

use serde_json::{Value, json};
use tauri::AppHandle;

const MEMORY_KEY: &str = "struct-mobile.memory.v1";
const MAX_FACTS: usize = 300;

fn now_ms() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|duration| duration.as_millis() as u64)
        .unwrap_or(0)
}

pub(crate) fn read_array(app: &AppHandle, key: &str) -> Result<Vec<Value>, String> {
    let path = crate::state_file(app, key)?;
    match std::fs::read_to_string(path) {
        Ok(text) => Ok(serde_json::from_str::<Value>(&text)
            .ok()
            .and_then(|value| value.as_array().cloned())
            .unwrap_or_default()),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(Vec::new()),
        Err(error) => Err(error.to_string()),
    }
}

pub(crate) fn write_array(app: &AppHandle, key: &str, items: &[Value]) -> Result<(), String> {
    let path = crate::state_file(app, key)?;
    let tmp = path.with_extension("json.tmp");
    let text = serde_json::to_string(items).map_err(|error| error.to_string())?;
    std::fs::write(&tmp, text).map_err(|error| error.to_string())?;
    std::fs::rename(tmp, path).map_err(|error| error.to_string())
}

#[tauri::command]
pub fn memory_list(app: AppHandle) -> Result<Vec<Value>, String> {
    read_array(&app, MEMORY_KEY)
}

#[tauri::command]
pub fn memory_remember(app: AppHandle, text: String) -> Result<Value, String> {
    let clean = text.trim();
    if clean.is_empty() {
        return Err("A memory needs some text.".into());
    }
    let mut facts = read_array(&app, MEMORY_KEY)?;
    if let Some(existing) = facts.iter().find(|fact| {
        fact.get("text")
            .and_then(Value::as_str)
            .is_some_and(|value| value.eq_ignore_ascii_case(clean))
    }) {
        return Ok(existing.clone());
    }
    let fact = json!({
        "id": format!("mem_{}_{}", now_ms(), facts.len()),
        "text": clean,
        "at": now_ms(),
    });
    facts.insert(0, fact.clone());
    facts.truncate(MAX_FACTS);
    write_array(&app, MEMORY_KEY, &facts)?;
    Ok(fact)
}

#[tauri::command]
pub fn memory_forget(app: AppHandle, id: String) -> Result<bool, String> {
    let facts = read_array(&app, MEMORY_KEY)?;
    let before = facts.len();
    let next: Vec<Value> = facts
        .into_iter()
        .filter(|fact| fact.get("id").and_then(Value::as_str) != Some(id.as_str()))
        .collect();
    if next.len() == before {
        return Ok(false);
    }
    write_array(&app, MEMORY_KEY, &next)?;
    Ok(true)
}

const NOTES_KEY: &str = "struct-mobile.notes.v1";
const REMINDERS_KEY: &str = "struct-mobile.reminders.v1";

#[tauri::command]
pub fn notes_list(app: AppHandle) -> Result<Vec<Value>, String> {
    read_array(&app, NOTES_KEY)
}

#[tauri::command]
pub fn notes_add(app: AppHandle, text: String) -> Result<Value, String> {
    let clean = text.trim();
    if clean.is_empty() {
        return Err("A note needs some text.".into());
    }
    let mut notes = read_array(&app, NOTES_KEY)?;
    let note = json!({
        "id": format!("note_{}_{}", now_ms(), notes.len()),
        "text": clean,
        "at": now_ms(),
    });
    notes.insert(0, note.clone());
    notes.truncate(500);
    write_array(&app, NOTES_KEY, &notes)?;
    Ok(note)
}

#[tauri::command]
pub fn notes_clear(app: AppHandle) -> Result<(), String> {
    write_array(&app, NOTES_KEY, &[])
}

#[tauri::command]
pub fn reminders_list(app: AppHandle) -> Result<Vec<Value>, String> {
    read_array(&app, REMINDERS_KEY)
}

#[tauri::command]
pub fn reminders_add(app: AppHandle, text: String, minutes: f64) -> Result<Value, String> {
    let clean = text.trim();
    if clean.is_empty() {
        return Err("A reminder needs some text.".into());
    }
    let delay = minutes.clamp(1.0, 60.0 * 24.0 * 30.0).round() as u64;
    let mut reminders = read_array(&app, REMINDERS_KEY)?;
    let reminder = json!({
        "id": format!("rem_{}_{}", now_ms(), reminders.len()),
        "text": clean,
        "dueAt": (now_ms() as f64 + delay as f64 * 60_000.0) as u64,
        "fired": false,
    });
    reminders.push(reminder.clone());
    reminders.truncate(100);
    write_array(&app, REMINDERS_KEY, &reminders)?;
    Ok(reminder)
}

#[tauri::command]
pub fn reminders_cancel(app: AppHandle, id: String) -> Result<bool, String> {
    let reminders = read_array(&app, REMINDERS_KEY)?;
    let before = reminders.len();
    let next: Vec<Value> = reminders
        .into_iter()
        .filter(|reminder| reminder.get("id").and_then(Value::as_str) != Some(id.as_str()))
        .collect();
    if next.len() == before {
        return Ok(false);
    }
    write_array(&app, REMINDERS_KEY, &next)?;
    Ok(true)
}

#[tauri::command]
pub fn reminders_mark_fired(app: AppHandle, ids: Vec<String>) -> Result<(), String> {
    let reminders = read_array(&app, REMINDERS_KEY)?;
    let next: Vec<Value> = reminders
        .into_iter()
        .map(|mut reminder| {
            let id = reminder
                .get("id")
                .and_then(Value::as_str)
                .unwrap_or_default()
                .to_string();
            if ids.contains(&id) {
                reminder["fired"] = Value::Bool(true);
            }
            reminder
        })
        .collect();
    write_array(&app, REMINDERS_KEY, &next)
}

const USAGE_KEY: &str = "struct-mobile.usage.v1";
const MAX_USAGE_RECENT: usize = 500;

fn read_usage(app: &AppHandle) -> Result<Value, String> {
    let path = crate::state_file(app, USAGE_KEY)?;
    match std::fs::read_to_string(path) {
        Ok(text) => Ok(serde_json::from_str::<Value>(&text)
            .unwrap_or_else(|_| json!({ "input": 0, "output": 0, "requests": 0, "recent": [] }))),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
            Ok(json!({ "input": 0, "output": 0, "requests": 0, "recent": [] }))
        }
        Err(error) => Err(error.to_string()),
    }
}

fn write_usage(app: &AppHandle, store: &Value) -> Result<(), String> {
    let path = crate::state_file(app, USAGE_KEY)?;
    let tmp = path.with_extension("json.tmp");
    let text = serde_json::to_string(store).map_err(|error| error.to_string())?;
    std::fs::write(&tmp, text).map_err(|error| error.to_string())?;
    std::fs::rename(tmp, path).map_err(|error| error.to_string())
}

fn as_u64(value: Option<&Value>) -> u64 {
    value.and_then(Value::as_u64).unwrap_or(0)
}

#[tauri::command]
pub fn usage_get(app: AppHandle) -> Result<Value, String> {
    read_usage(&app)
}

#[tauri::command]
pub fn usage_record(app: AppHandle, entry: Value) -> Result<Value, String> {
    let mut store = read_usage(&app)?;
    let input = as_u64(entry.get("input"));
    let output = as_u64(entry.get("output"));
    store["input"] = json!(as_u64(store.get("input")) + input);
    store["output"] = json!(as_u64(store.get("output")) + output);
    store["requests"] = json!(as_u64(store.get("requests")) + 1);
    let mut recent = store
        .get("recent")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();
    recent.insert(0, entry);
    recent.truncate(MAX_USAGE_RECENT);
    store["recent"] = Value::Array(recent);
    write_usage(&app, &store)?;
    Ok(store)
}

#[tauri::command]
pub fn usage_merge(app: AppHandle, entries: Vec<Value>) -> Result<Value, String> {
    let mut store = read_usage(&app)?;
    let recent = store
        .get("recent")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();
    let known: std::collections::HashSet<String> = recent
        .iter()
        .filter_map(|entry| entry.get("id").and_then(Value::as_str).map(str::to_string))
        .collect();
    let fresh: Vec<Value> = entries
        .into_iter()
        .filter(|entry| {
            entry
                .get("id")
                .and_then(Value::as_str)
                .map(|id| !known.contains(id))
                .unwrap_or(false)
        })
        .collect();
    if fresh.is_empty() {
        return Ok(store);
    }
    store["input"] = json!(
        as_u64(store.get("input")) + fresh.iter().map(|e| as_u64(e.get("input"))).sum::<u64>()
    );
    store["output"] = json!(
        as_u64(store.get("output")) + fresh.iter().map(|e| as_u64(e.get("output"))).sum::<u64>()
    );
    store["requests"] = json!(as_u64(store.get("requests")) + fresh.len() as u64);
    let mut merged: Vec<Value> = fresh.into_iter().chain(recent).collect();
    merged.sort_by_key(|entry| std::cmp::Reverse(as_u64(entry.get("at"))));
    merged.truncate(MAX_USAGE_RECENT);
    store["recent"] = Value::Array(merged);
    write_usage(&app, &store)?;
    Ok(store)
}

#[tauri::command]
pub fn usage_reset(app: AppHandle) -> Result<(), String> {
    let path = crate::state_file(&app, USAGE_KEY)?;
    match std::fs::remove_file(path) {
        Ok(()) => Ok(()),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(error) => Err(error.to_string()),
    }
}

/// Notify every reminder that is due and mark it fired. Called by the Rust
/// scheduler thread in lib.rs, so reminders no longer depend on the webview.
pub fn fire_due_reminders(app: &AppHandle) -> Result<Vec<String>, String> {
    use tauri_plugin_notification::NotificationExt;

    let now = now_ms();
    let reminders = read_array(app, REMINDERS_KEY)?;
    let mut fired: Vec<String> = Vec::new();
    let mut changed = false;
    let next: Vec<Value> = reminders
        .into_iter()
        .map(|mut reminder| {
            let due = reminder
                .get("dueAt")
                .and_then(Value::as_u64)
                .unwrap_or(u64::MAX)
                <= now;
            let already = reminder
                .get("fired")
                .and_then(Value::as_bool)
                .unwrap_or(false);
            if due && !already {
                let text = reminder
                    .get("text")
                    .and_then(Value::as_str)
                    .unwrap_or("Reminder")
                    .to_string();
                let _ = app
                    .notification()
                    .builder()
                    .title("Struct reminder")
                    .body(&text)
                    .show();
                reminder["fired"] = Value::Bool(true);
                fired.push(text);
                changed = true;
            }
            reminder
        })
        .collect();
    if changed {
        write_array(app, REMINDERS_KEY, &next)?;
    }
    Ok(fired)
}
