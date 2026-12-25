use std::fs;
use std::path::PathBuf;
use tauri::{Emitter, Manager};

mod artifacts;
mod chatsync;
mod connectors;
mod data;
mod github;
mod llm;
mod tools;

/// Durable app state lives in Rust: JSON files under the app data directory.
/// The React UI keeps its in-memory state and calls these commands.
pub(crate) fn state_dir(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|e| e.to_string())?
        .join("state");
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir)
}

/// Keep keys filesystem-safe regardless of what the renderer sends.
pub(crate) fn state_file(app: &tauri::AppHandle, key: &str) -> Result<PathBuf, String> {
    let safe: String = key
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '-' || c == '_' || c == '.' {
                c
            } else {
                '_'
            }
        })
        .collect();
    Ok(state_dir(app)?.join(format!("{safe}.json")))
}

#[tauri::command]
fn load_state(app: tauri::AppHandle, key: String) -> Result<Option<String>, String> {
    let path = state_file(&app, &key)?;
    match fs::read_to_string(path) {
        Ok(text) => Ok(Some(text)),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(e.to_string()),
    }
}

#[tauri::command]
fn save_state(app: tauri::AppHandle, key: String, value: String) -> Result<(), String> {
    let path = state_file(&app, &key)?;
    // Write-then-rename so a crash never leaves a half-written settings file.
    let tmp = path.with_extension("json.tmp");
    fs::write(&tmp, value).map_err(|e| e.to_string())?;
    fs::rename(tmp, path).map_err(|e| e.to_string())
}

#[tauri::command]
fn delete_state(app: tauri::AppHandle, key: String) -> Result<(), String> {
    let path = state_file(&app, &key)?;
    match fs::remove_file(path) {
        Ok(()) => Ok(()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(e) => Err(e.to_string()),
    }
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct DeviceInfo {
    os: String,
    arch: String,
    family: String,
    hostname: String,
    cpu_count: usize,
    memory_bytes: u64,
}

fn total_memory_bytes() -> u64 {
    #[cfg(target_os = "linux")]
    {
        if let Ok(text) = fs::read_to_string("/proc/meminfo") {
            for line in text.lines() {
                if let Some(rest) = line.strip_prefix("MemTotal:") {
                    if let Some(kb) = rest.trim().strip_suffix("kB") {
                        return kb.trim().parse::<u64>().unwrap_or(0) * 1024;
                    }
                }
            }
        }
    }
    0
}

#[tauri::command]
fn device_info() -> DeviceInfo {
    let hostname = std::env::var("HOSTNAME")
        .ok()
        .filter(|value| !value.is_empty())
        .or_else(|| fs::read_to_string("/proc/sys/kernel/hostname").ok())
        .unwrap_or_else(|| "device".into());
    DeviceInfo {
        os: std::env::consts::OS.into(),
        arch: std::env::consts::ARCH.into(),
        family: std::env::consts::FAMILY.into(),
        hostname: hostname.trim().to_string(),
        cpu_count: std::thread::available_parallelism()
            .map(|value| value.get())
            .unwrap_or(0),
        memory_bytes: total_memory_bytes(),
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .invoke_handler(tauri::generate_handler![
            load_state,
            save_state,
            delete_state,
            device_info,
            llm::stream_chat,
            llm::transcribe_audio,
            tools::clipboard_read,
            tools::clipboard_write,
            tools::notify,
            tools::open_link,
            tools::web_search,
            tools::tool_catalog,
            data::memory_list,
            data::memory_remember,
            data::memory_forget,
            data::notes_list,
            data::notes_add,
            data::notes_clear,
            data::reminders_list,
            data::reminders_add,
            data::reminders_cancel,
            data::reminders_mark_fired,
            connectors::connectors_list,
            connectors::connectors_save,
            connectors::connectors_remove,
            connectors::connector_exchange,
            connectors::connector_http,
            data::usage_get,
            data::usage_record,
            data::usage_merge,
            data::usage_reset,
            github::github_auth,
            github::github_connect,
            github::github_disconnect,
            github::github_tool,
            chatsync::merge_cloud_chats,
            artifacts::build_calendar_event,
            artifacts::build_document
        ])
        .setup(|app| {
            if cfg!(debug_assertions) {
                app.handle().plugin(
                    tauri_plugin_log::Builder::default()
                        .level(log::LevelFilter::Info)
                        .build(),
                )?;
            }
            // Rust owns reminder scheduling while the app runs.
            let handle = app.handle().clone();
            std::thread::spawn(move || {
                loop {
                    std::thread::sleep(std::time::Duration::from_secs(30));
                    if let Ok(fired) = crate::data::fire_due_reminders(&handle) {
                        if !fired.is_empty() {
                            let _ = handle.emit("reminder:fired", fired);
                        }
                    }
                }
            });
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while building tauri application");
}
