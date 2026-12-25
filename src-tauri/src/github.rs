//! GitHub connector: token storage, validation and the agent's GitHub tools,
//! all executed in Rust.

use reqwest::Client;
use serde_json::{Value, json};
use tauri::AppHandle;

const GITHUB_KEY: &str = "struct-mobile.github.v1";

fn read_auth(app: &AppHandle) -> Result<Option<Value>, String> {
    let path = crate::state_file(app, GITHUB_KEY)?;
    match std::fs::read_to_string(path) {
        Ok(text) => Ok(serde_json::from_str(&text).ok()),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(error) => Err(error.to_string()),
    }
}

fn write_auth(app: &AppHandle, value: &Value) -> Result<(), String> {
    let path = crate::state_file(app, GITHUB_KEY)?;
    let tmp = path.with_extension("json.tmp");
    std::fs::write(
        &tmp,
        serde_json::to_string(value).map_err(|e| e.to_string())?,
    )
    .map_err(|e| e.to_string())?;
    std::fs::rename(tmp, path).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn github_auth(app: AppHandle) -> Result<Option<Value>, String> {
    Ok(read_auth(&app)?.filter(|value| {
        value
            .get("token")
            .and_then(Value::as_str)
            .is_some_and(|token| !token.is_empty())
    }))
}

#[tauri::command]
pub async fn github_connect(app: AppHandle, token: String) -> Result<String, String> {
    let token = token.trim().to_string();
    if token.is_empty() {
        return Err("Paste a GitHub token first.".into());
    }
    let response = client()
        .get("https://api.github.com/user")
        .header("Accept", "application/vnd.github+json")
        .header("X-GitHub-Api-Version", "2022-11-28")
        .bearer_auth(&token)
        .send()
        .await
        .map_err(|error| error.to_string())?;
    if !response.status().is_success() {
        let status = response.status();
        let detail = response.text().await.unwrap_or_default();
        return Err(format!(
            "GitHub rejected the token ({}): {}",
            status.as_u16(),
            detail.chars().take(200).collect::<String>()
        ));
    }
    let user: Value = response.json().await.map_err(|error| error.to_string())?;
    let login = user
        .get("login")
        .and_then(Value::as_str)
        .unwrap_or("github")
        .to_string();
    write_auth(&app, &json!({ "token": token, "login": login }))?;
    Ok(login)
}

#[tauri::command]
pub fn github_disconnect(app: AppHandle) -> Result<(), String> {
    let path = crate::state_file(&app, GITHUB_KEY)?;
    match std::fs::remove_file(path) {
        Ok(()) => Ok(()),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(error) => Err(error.to_string()),
    }
}

fn client() -> Client {
    Client::builder()
        .connect_timeout(std::time::Duration::from_secs(15))
        .timeout(std::time::Duration::from_secs(120))
        .build()
        .unwrap_or_else(|_| Client::new())
}

async fn api(token: &str, method: &str, url: &str, body: Option<Value>) -> Result<Value, String> {
    let client = client();
    let request = match method {
        "POST" => client.post(url),
        _ => client.get(url),
    }
    .header("Accept", "application/vnd.github+json")
    .header("X-GitHub-Api-Version", "2022-11-28")
    .bearer_auth(token);
    let request = match body {
        Some(payload) => request.json(&payload),
        None => request,
    };
    let response = request.send().await.map_err(|error| error.to_string())?;
    let status = response.status();
    let text = response.text().await.unwrap_or_default();
    if !status.is_success() {
        return Err(format!(
            "GitHub API error ({}): {}",
            status.as_u16(),
            text.chars().take(400).collect::<String>()
        ));
    }
    serde_json::from_str(&text).map_err(|error| format!("Expected JSON: {error}"))
}

fn valid_repo(repo: &str) -> bool {
    match repo.split_once('/') {
        Some((owner, name)) => {
            !owner.is_empty()
                && !name.is_empty()
                && !repo.contains("..")
                && repo
                    .chars()
                    .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.' | '/'))
        }
        None => false,
    }
}

#[tauri::command]
pub async fn github_tool(app: AppHandle, name: String, args: Value) -> Result<String, String> {
    let auth =
        read_auth(&app)?.ok_or("GitHub is not connected. Add a token in Settings → Connectors.")?;
    let token = auth
        .get("token")
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_string();

    match name.as_str() {
        "github_repos" => {
            let repos = api(
                &token,
                "GET",
                "https://api.github.com/user/repos?per_page=10&sort=updated",
                None,
            )
            .await?;
            let list = repos.as_array().cloned().unwrap_or_default();
            if list.is_empty() {
                return Ok("No repositories.".into());
            }
            Ok(list
                .iter()
                .map(|repo| {
                    let private = if repo
                        .get("private")
                        .and_then(Value::as_bool)
                        .unwrap_or(false)
                    {
                        " (private)"
                    } else {
                        ""
                    };
                    let description = repo
                        .get("description")
                        .and_then(Value::as_str)
                        .map(|text| format!(" — {text}"))
                        .unwrap_or_default();
                    format!(
                        "- {}{}{}",
                        repo.get("full_name").and_then(Value::as_str).unwrap_or("?"),
                        private,
                        description
                    )
                })
                .collect::<Vec<_>>()
                .join("\n"))
        }
        "github_issues" => {
            let repo = args.get("repo").and_then(Value::as_str).unwrap_or("");
            if !valid_repo(repo) {
                return Err("repo must look like owner/name.".into());
            }
            let state = match args.get("state").and_then(Value::as_str) {
                Some(value @ ("open" | "closed" | "all")) => value,
                _ => "open",
            };
            let issues = api(
                &token,
                "GET",
                &format!("https://api.github.com/repos/{repo}/issues?per_page=10&state={state}"),
                None,
            )
            .await?;
            let list = issues.as_array().cloned().unwrap_or_default();
            let rows: Vec<String> = list
                .iter()
                .filter(|issue| issue.get("pull_request").is_none())
                .map(|issue| {
                    format!(
                        "#{} [{}] {} — @{}",
                        issue.get("number").and_then(Value::as_u64).unwrap_or(0),
                        issue.get("state").and_then(Value::as_str).unwrap_or("?"),
                        issue.get("title").and_then(Value::as_str).unwrap_or("?"),
                        issue
                            .pointer("/user/login")
                            .and_then(Value::as_str)
                            .unwrap_or("?")
                    )
                })
                .collect();
            Ok(if rows.is_empty() {
                format!("No {state} issues in {repo}.")
            } else {
                rows.join("\n")
            })
        }
        "github_create_issue" => {
            let repo = args.get("repo").and_then(Value::as_str).unwrap_or("");
            if !valid_repo(repo) {
                return Err("repo must look like owner/name.".into());
            }
            let title = args
                .get("title")
                .and_then(Value::as_str)
                .unwrap_or("")
                .trim();
            if title.is_empty() {
                return Err("title is required.".into());
            }
            let body = args.get("body").and_then(Value::as_str).unwrap_or("");
            let created = api(
                &token,
                "POST",
                &format!("https://api.github.com/repos/{repo}/issues"),
                Some(json!({ "title": title, "body": body })),
            )
            .await?;
            Ok(format!(
                "Created issue #{}: {}",
                created.get("number").and_then(Value::as_u64).unwrap_or(0),
                created
                    .get("html_url")
                    .and_then(Value::as_str)
                    .unwrap_or("")
            ))
        }
        other => Err(format!("Unknown GitHub tool: {other}")),
    }
}
