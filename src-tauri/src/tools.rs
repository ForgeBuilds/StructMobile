//! Device-facing tools implemented in Rust (clipboard, notifications, links).

use tauri::plugin::PermissionState;
use tauri::AppHandle;
use tauri_plugin_clipboard_manager::ClipboardExt;
use tauri_plugin_notification::NotificationExt;
use tauri_plugin_opener::OpenerExt;

#[tauri::command]
pub fn clipboard_read(app: AppHandle) -> Result<String, String> {
    app.clipboard()
        .read_text()
        .map_err(|error| error.to_string())
}

#[tauri::command]
pub fn clipboard_write(app: AppHandle, text: String) -> Result<(), String> {
    app.clipboard()
        .write_text(text)
        .map_err(|error| error.to_string())
}

#[tauri::command]
pub fn notify(app: AppHandle, title: String, body: String) -> Result<(), String> {
    let notifications = app.notification();
    let state = notifications
        .permission_state()
        .map_err(|error| error.to_string())?;
    match state {
        PermissionState::Granted => {}
        PermissionState::Denied => return Err("Notification permission was denied.".into()),
        PermissionState::Prompt | PermissionState::PromptWithRationale => {
            let granted = notifications
                .request_permission()
                .map_err(|error| error.to_string())?;
            if matches!(granted, PermissionState::Denied) {
                return Err("Notification permission was denied.".into());
            }
        }
    }
    notifications
        .builder()
        .title(title)
        .body(body)
        .show()
        .map_err(|error| error.to_string())
}

const ALLOWED_SCHEMES: [&str; 5] = ["http://", "https://", "mailto:", "tel:", "sms:"];

#[tauri::command]
pub fn open_link(app: AppHandle, url: String) -> Result<(), String> {
    if !ALLOWED_SCHEMES.iter().any(|scheme| url.starts_with(scheme)) {
        return Err("Unsupported URL scheme.".into());
    }
    app.opener()
        .open_url(url, None::<&str>)
        .map_err(|error| error.to_string())
}
