//! JSON-file-backed local data domains. Memory is ported here first; notes,
//! reminders, usage and connectors follow the same pattern.

use serde_json::{json, Value};
use tauri::AppHandle;

const MEMORY_KEY: &str = "struct-mobile.memory.v1";
const MAX_FACTS: usize = 300;

fn now_ms() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|duration| duration.as_millis() as u64)
        .unwrap_or(0)
}

fn read_array(app: &AppHandle, key: &str) -> Result<Vec<Value>, String> {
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

fn write_array(app: &AppHandle, key: &str, items: &[Value]) -> Result<(), String> {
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
            let id = reminder.get("id").and_then(Value::as_str).unwrap_or_default().to_string();
            if ids.contains(&id) {
                reminder["fired"] = Value::Bool(true);
            }
            reminder
        })
        .collect();
    write_array(&app, REMINDERS_KEY, &next)
}
