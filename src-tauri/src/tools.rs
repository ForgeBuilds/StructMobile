//! Device-facing tools implemented in Rust (clipboard, notifications, links).

use serde_json::{Value, json};
use tauri::AppHandle;
use tauri::plugin::PermissionState;
use tauri_plugin_clipboard_manager::ClipboardExt;
use tauri_plugin_notification::NotificationExt;
use tauri_plugin_opener::OpenerExt;

#[tauri::command]
pub async fn web_search(query: String, max_results: Option<u32>) -> Result<String, String> {
    let clean = query.trim();
    if clean.is_empty() {
        return Err("A search query is required.".into());
    }
    let limit = max_results.unwrap_or(10).clamp(1, 20) as usize;
    let client = reqwest::Client::builder()
        .connect_timeout(std::time::Duration::from_secs(10))
        .build()
        .unwrap_or_else(|_| reqwest::Client::new());
    let mut url =
        reqwest::Url::parse("https://api.duckduckgo.com/").map_err(|error| error.to_string())?;
    url.query_pairs_mut()
        .append_pair("q", clean)
        .append_pair("format", "json")
        .append_pair("no_html", "1")
        .append_pair("skip_disambig", "1");
    let response = client
        .get(url)
        .send()
        .await
        .map_err(|error| error.to_string())?;
    if !response.status().is_success() {
        return Err(format!("Search API error ({})", response.status()));
    }
    let data: Value = response.json().await.map_err(|error| error.to_string())?;

    let mut results: Vec<(String, String, String)> = Vec::new();
    if let Some(answer) = data
        .get("AbstractText")
        .and_then(Value::as_str)
        .filter(|value| !value.is_empty())
    {
        let url = data
            .get("AbstractURL")
            .and_then(Value::as_str)
            .unwrap_or("");
        results.push((
            "DuckDuckGo instant answer".into(),
            answer.into(),
            url.into(),
        ));
    }
    if let Some(items) = data.get("Results").and_then(Value::as_array) {
        for item in items {
            let title = item
                .get("Text")
                .and_then(Value::as_str)
                .unwrap_or("Result")
                .to_string();
            let url = item
                .pointer("/FirstURL")
                .and_then(Value::as_str)
                .unwrap_or("")
                .to_string();
            if !url.is_empty() {
                results.push((title.clone(), title, url));
            }
        }
    }
    collect_topics(data.get("RelatedTopics"), &mut results);

    if results.is_empty() {
        return Ok(format!("No web results found for: {clean}"));
    }
    let text = results
        .into_iter()
        .take(limit)
        .enumerate()
        .map(|(index, (title, snippet, url))| {
            format!(
                "[{}] {}{}\n{}",
                index + 1,
                title,
                if snippet.is_empty() {
                    String::new()
                } else {
                    format!(" — {snippet}")
                },
                if url.is_empty() {
                    "Source URL unavailable".into()
                } else {
                    url
                },
            )
        })
        .collect::<Vec<_>>()
        .join("\n\n");
    Ok(format!("Search: {clean}\n\n{text}"))
}

fn collect_topics(value: Option<&Value>, results: &mut Vec<(String, String, String)>) {
    let Some(items) = value.and_then(Value::as_array) else {
        return;
    };
    for item in items {
        if let Some(nested) = item.get("Topics").and_then(Value::as_array) {
            for topic in nested {
                push_topic(topic, results);
            }
        } else {
            push_topic(item, results);
        }
    }
}

fn push_topic(item: &Value, results: &mut Vec<(String, String, String)>) {
    let text = item.get("Text").and_then(Value::as_str).unwrap_or("");
    let url = item.get("FirstURL").and_then(Value::as_str).unwrap_or("");
    if text.is_empty() || url.is_empty() {
        return;
    }
    let title = text.split(" — ").next().unwrap_or(text).to_string();
    results.push((title, text.to_string(), url.to_string()));
}

#[tauri::command]
pub fn tool_catalog() -> Value {
    json!([
        {"name":"web_search","description":"Search the web and return numbered sources with URLs.","category":"network"},
        {"name":"clipboard_read","description":"Read device clipboard text.","category":"device"},
        {"name":"clipboard_write","description":"Write device clipboard text.","category":"device"},
        {"name":"open_link","description":"Open an allowed external URL.","category":"network"},
        {"name":"notify","description":"Send a local notification.","category":"communication"}
    ])
}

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
