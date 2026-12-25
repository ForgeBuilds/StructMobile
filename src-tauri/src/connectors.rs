//! OAuth connector storage, token exchange and authenticated API calls.

use reqwest::Client;
use serde_json::{Value, json};
use tauri::AppHandle;

const CONNECTORS_KEY: &str = "struct-mobile.connectors.v1";

fn now_ms() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|duration| duration.as_millis() as u64)
        .unwrap_or(0)
}

fn find(app: &AppHandle, id: &str) -> Result<Value, String> {
    crate::data::read_array(app, CONNECTORS_KEY)?
        .into_iter()
        .find(|connector| connector.get("id").and_then(Value::as_str) == Some(id))
        .ok_or_else(|| "Connector not found.".to_string())
}

#[tauri::command]
pub fn connectors_list(app: AppHandle) -> Result<Vec<Value>, String> {
    crate::data::read_array(&app, CONNECTORS_KEY)
}

#[tauri::command]
pub fn connectors_save(app: AppHandle, connector: Value) -> Result<(), String> {
    let id = connector
        .get("id")
        .and_then(Value::as_str)
        .ok_or("Connector needs an id.")?
        .to_string();
    let mut list = crate::data::read_array(&app, CONNECTORS_KEY)?;
    match list
        .iter()
        .position(|entry| entry.get("id").and_then(Value::as_str) == Some(id.as_str()))
    {
        Some(index) => list[index] = connector,
        None => list.push(connector),
    }
    crate::data::write_array(&app, CONNECTORS_KEY, &list)
}

#[tauri::command]
pub fn connectors_remove(app: AppHandle, id: String) -> Result<(), String> {
    let list: Vec<Value> = crate::data::read_array(&app, CONNECTORS_KEY)?
        .into_iter()
        .filter(|entry| entry.get("id").and_then(Value::as_str) != Some(id.as_str()))
        .collect();
    crate::data::write_array(&app, CONNECTORS_KEY, &list)
}

async fn json_or_error(response: reqwest::Response) -> Result<Value, String> {
    let status = response.status();
    let text = response.text().await.unwrap_or_default();
    if !status.is_success() {
        return Err(format!(
            "Service error ({}): {}",
            status.as_u16(),
            text.chars().take(400).collect::<String>()
        ));
    }
    serde_json::from_str(&text).map_err(|error| format!("Expected JSON: {error}"))
}

/// Exchange an authorization code (PKCE) for tokens and store them.
fn client() -> Client {
    Client::builder()
        .connect_timeout(std::time::Duration::from_secs(15))
        .timeout(std::time::Duration::from_secs(120))
        .build()
        .unwrap_or_else(|_| Client::new())
}

#[tauri::command]
pub async fn connector_exchange(
    app: AppHandle,
    id: String,
    code: String,
    verifier: String,
) -> Result<Value, String> {
    if code.trim().is_empty() {
        return Err("Paste the redirect URL (or the code) first.".into());
    }
    let connector = find(&app, &id)?;
    let token_url = connector
        .get("tokenUrl")
        .and_then(Value::as_str)
        .ok_or("Connector has no token URL.")?;
    let client_id = connector
        .get("clientId")
        .and_then(Value::as_str)
        .ok_or("Connector has no client id.")?;
    let redirect_uri = connector
        .get("redirectUri")
        .and_then(Value::as_str)
        .unwrap_or_default();

    let response = client()
        .post(token_url)
        .header("Accept", "application/json")
        .form(&[
            ("grant_type", "authorization_code"),
            ("code", code.trim()),
            ("client_id", client_id),
            ("redirect_uri", redirect_uri),
            ("code_verifier", verifier.as_str()),
        ])
        .send()
        .await
        .map_err(|error| error.to_string())?;
    let data = json_or_error(response).await?;
    let access = data
        .get("access_token")
        .and_then(Value::as_str)
        .ok_or_else(|| {
            data.get("error_description")
                .and_then(Value::as_str)
                .unwrap_or("The token response had no access_token.")
                .to_string()
        })?
        .to_string();
    let expires_at = data
        .get("expires_in")
        .and_then(Value::as_u64)
        .map(|seconds| now_ms() + seconds * 1000);
    let tokens = json!({
        "accessToken": access,
        "refreshToken": data.get("refresh_token").cloned(),
        "expiresAt": expires_at,
    });

    let mut list = crate::data::read_array(&app, CONNECTORS_KEY)?;
    if let Some(entry) = list
        .iter_mut()
        .find(|entry| entry.get("id").and_then(Value::as_str) == Some(id.as_str()))
    {
        entry["tokens"] = tokens.clone();
    }
    crate::data::write_array(&app, CONNECTORS_KEY, &list)?;
    Ok(tokens)
}

/// Call the connected service with its bearer token.
#[tauri::command]
pub async fn connector_http(
    app: AppHandle,
    id: String,
    path: String,
    method: Option<String>,
    body: Option<String>,
    headers: Option<std::collections::HashMap<String, String>>,
) -> Result<String, String> {
    let connector = find(&app, &id)?;
    let token = connector
        .pointer("/tokens/accessToken")
        .and_then(Value::as_str)
        .filter(|value| !value.is_empty())
        .ok_or("Connector is not connected.")?;
    if let Some(expires) = connector
        .pointer("/tokens/expiresAt")
        .and_then(Value::as_u64)
    {
        if expires < now_ms() {
            return Err("Connector expired. Reconnect it in Settings → Connectors.".into());
        }
    }
    let base = connector
        .get("baseUrl")
        .and_then(Value::as_str)
        .unwrap_or("")
        .trim_end_matches('/');
    let url = if path.starts_with("http://") || path.starts_with("https://") {
        path.clone()
    } else {
        format!(
            "{base}{}",
            if path.starts_with('/') {
                path.clone()
            } else {
                format!("/{path}")
            }
        )
    };
    let client = client();
    let verb = method.as_deref().unwrap_or("GET").to_uppercase();
    let mut request = match verb.as_str() {
        "POST" => client.post(&url),
        "PUT" => client.put(&url),
        "PATCH" => client.patch(&url),
        "DELETE" => client.delete(&url),
        _ => client.get(&url),
    }
    .bearer_auth(token);
    if let Some(extra_headers) = headers {
        for (name, value) in extra_headers {
            if !name.eq_ignore_ascii_case("authorization") {
                request = request.header(name, value);
            }
        }
    }
    if let Some(payload) = body {
        request = request
            .header("Content-Type", "application/json")
            .body(payload);
    }
    let response = request.send().await.map_err(|error| error.to_string())?;
    let status = response.status();
    let text = response.text().await.unwrap_or_default();
    if !status.is_success() {
        return Err(format!(
            "Connector API error ({}): {}",
            status.as_u16(),
            text.chars().take(400).collect::<String>()
        ));
    }
    Ok(text.chars().take(8000).collect())
}
