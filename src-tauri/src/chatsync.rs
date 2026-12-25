//! Chat-row compatibility and cloud merging, ported from src/chatSync.ts.

use serde_json::{Value, json};

const ROLES: [&str; 4] = ["system", "user", "assistant", "tool"];
const TOOL_LIMIT: usize = 12_000;

fn role_of(raw: &str) -> &str {
    match raw {
        "human" => "user",
        "ai" => "assistant",
        "function" => "tool",
        other if ROLES.contains(&other) => other,
        _ => "assistant",
    }
}

/// Coerce any stored content (string, typed parts, object) into display text.
fn content_to_text(content: &Value) -> String {
    match content {
        Value::String(text) => text.clone(),
        Value::Null => String::new(),
        Value::Array(parts) => {
            let mut out = String::new();
            for part in parts {
                match part {
                    Value::String(text) => out.push_str(text),
                    Value::Object(record) => {
                        if let Some(text) = record.get("text").and_then(Value::as_str) {
                            out.push_str(text);
                        } else if record.get("type").and_then(Value::as_str) == Some("tool_use") {
                            out.push_str(&format!(
                                "\n[tool: {}]\n",
                                record.get("name").and_then(Value::as_str).unwrap_or("tool")
                            ));
                        } else if record.get("type").and_then(Value::as_str) == Some("tool_result")
                        {
                            out.push_str(&content_to_text(
                                record.get("content").unwrap_or(&Value::Null),
                            ));
                        } else if record.get("type").and_then(Value::as_str) == Some("thinking") {
                            // hidden reasoning: skip
                        } else if matches!(
                            record.get("type").and_then(Value::as_str),
                            Some("image_url") | Some("image")
                        ) {
                            out.push_str("\n[image]\n");
                        } else if let Some(kind) = record.get("type").and_then(Value::as_str) {
                            out.push_str(&format!("\n[{kind}]\n"));
                        }
                    }
                    _ => {}
                }
            }
            out
        }
        Value::Object(record) => {
            if let Some(text) = record.get("text").and_then(Value::as_str) {
                return text.to_string();
            }
            if let Some(output) = record.get("output").and_then(Value::as_str) {
                return output.to_string();
            }
            format!(
                "```json\n{}\n```",
                serde_json::to_string_pretty(content).unwrap_or_default()
            )
        }
        other => other.to_string(),
    }
}

fn truncate(text: String) -> String {
    if text.chars().count() <= TOOL_LIMIT {
        return text;
    }
    let cut: String = text.chars().take(TOOL_LIMIT).collect();
    format!("{cut}\n… (truncated)")
}

fn parse_args(value: &Value) -> Value {
    if value.is_object() {
        return value.clone();
    }
    if let Some(raw) = value.as_str() {
        if let Ok(parsed) = serde_json::from_str::<Value>(raw) {
            if parsed.is_object() {
                return parsed;
            }
        }
    }
    json!({})
}

fn from_desktop_message(raw: &Value, index: usize, chat_id: &str) -> Value {
    let record = raw.as_object().cloned().unwrap_or_default();
    let role_raw = record
        .get("role")
        .and_then(Value::as_str)
        .unwrap_or("assistant");
    let role = role_of(role_raw);
    let content = content_to_text(record.get("content").unwrap_or(&Value::Null));
    let tool_calls: Vec<Value> = record
        .get("toolCalls")
        .and_then(Value::as_array)
        .map(|calls| {
            calls
                .iter()
                .enumerate()
                .map(|(call_index, call)| {
                    json!({
                        "id": call.get("id").and_then(Value::as_str).map(str::to_string).unwrap_or_else(|| format!("call_{index}_{call_index}")),
                        "name": call.get("name").and_then(Value::as_str).unwrap_or("tool"),
                        "args": parse_args(call.get("arguments").unwrap_or(&Value::Null)),
                    })
                })
                .collect()
        })
        .unwrap_or_default();

    let mut attachments: Vec<Value> = Vec::new();
    if let Some(list) = record.get("attachments").and_then(Value::as_array) {
        for entry in list {
            attachments.push(json!({
                "name": entry.get("name").and_then(Value::as_str).unwrap_or("file"),
                "mime": "",
                "size": 0,
                "kind": if entry.get("kind").and_then(Value::as_str) == Some("folder") { "other" } else { "text" },
                "data": "",
                "note": entry.get("path").and_then(Value::as_str),
            }));
        }
    }
    if let Some(images) = record.get("images").and_then(Value::as_array) {
        if !images.is_empty() {
            attachments.push(json!({
                "name": format!("image ({})", images.len()),
                "mime": "image/*",
                "size": 0,
                "kind": "image",
                "data": "",
                "note": "Screenshot from the desktop app",
            }));
        }
    }

    let ok = record.get("ok").and_then(Value::as_bool).or_else(|| {
        (role == "tool").then(|| {
            let lower = content.trim().to_lowercase();
            !(lower.starts_with("error")
                || lower.starts_with("failed")
                || lower.starts_with("exception"))
        })
    });

    json!({
        "id": format!("cloud_{chat_id}_{index}"),
        "role": role,
        "content": truncate(content),
        "toolCalls": if tool_calls.is_empty() { Value::Null } else { Value::Array(tool_calls) },
        "toolCallId": record.get("toolCallId").and_then(Value::as_str),
        "toolName": record.get("toolName").and_then(Value::as_str),
        "ok": ok,
        "denied": record.get("denied").and_then(Value::as_bool),
        "model": record.get("model").and_then(Value::as_str),
        "provider": record.get("provider").and_then(Value::as_str),
        "usage": record.get("usage"),
        "attachments": if attachments.is_empty() { Value::Null } else { Value::Array(attachments) },
    })
}

fn parse_messages(raw: &Value) -> Vec<Value> {
    match raw {
        Value::Array(list) => list.clone(),
        Value::String(text) => serde_json::from_str::<Value>(text)
            .ok()
            .and_then(|value| value.as_array().cloned())
            .unwrap_or_default(),
        _ => Vec::new(),
    }
}

fn row_to_session(row: &Value) -> Value {
    let updated_at = row
        .get("updated_at")
        .and_then(Value::as_str)
        .and_then(|value| chrono_like_parse(value))
        .unwrap_or(0);
    let created_at = row
        .get("created_at")
        .and_then(Value::as_str)
        .and_then(|value| chrono_like_parse(value));
    let id = row.get("id").and_then(Value::as_str).unwrap_or("chat");
    let messages: Vec<Value> = parse_messages(row.get("messages").unwrap_or(&Value::Null))
        .iter()
        .enumerate()
        .map(|(index, message)| from_desktop_message(message, index, id))
        .collect();
    json!({
        "id": id,
        "title": row.get("title").and_then(Value::as_str).filter(|t| !t.is_empty()).unwrap_or("Untitled chat"),
        "messages": messages,
        "updatedAt": updated_at,
        "createdAt": created_at,
        "settings": row.get("settings"),
    })
}

/// Parse the ISO timestamps Supabase returns into epoch milliseconds.
pub(crate) fn chrono_like_parse(value: &str) -> Option<u64> {
    let millis = value.parse::<u64>().ok();
    if millis.is_some() {
        return millis;
    }
    // Minimal RFC 3339 parser: YYYY-MM-DDTHH:MM:SS(.sss)?(Z|±hh:mm)
    let (date, rest) = value.split_once('T')?;
    let mut date_parts = date.split('-');
    let year: i64 = date_parts.next()?.parse().ok()?;
    if !(1..=9999).contains(&year) {
        return None;
    }
    let month: i64 = date_parts.next()?.parse().ok()?;
    let day: i64 = date_parts.next()?.parse().ok()?;
    let time_part = rest.trim_end_matches('Z');
    let (time, offset_minutes) = match time_part.rfind(['+', '-']) {
        Some(index) if index > 7 => {
            let sign = if &time_part[index..index + 1] == "-" {
                -1
            } else {
                1
            };
            let offset = &time_part[index + 1..];
            let (hours, minutes) = offset.split_once(':').unwrap_or((offset, "0"));
            (
                &time_part[..index],
                sign * (hours.parse::<i64>().unwrap_or(0) * 60
                    + minutes.parse::<i64>().unwrap_or(0)),
            )
        }
        _ => (time_part, 0),
    };
    let mut time_parts = time.split(':');
    let hour: i64 = time_parts.next()?.parse().ok()?;
    let minute: i64 = time_parts.next()?.parse().ok()?;
    let second: f64 = time_parts.next().unwrap_or("0").parse().ok()?;
    // Days since epoch (Howard Hinnant's algorithm).
    let y = year - i64::from(month <= 2);
    let era = if y >= 0 { y } else { y - 399 } / 400;
    let yoe = y - era * 400;
    let mp = (month + 9) % 12;
    let doy = (153 * mp + 2) / 5 + day - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    let days = era * 146_097 + doe - 719_468;
    let seconds = days * 86_400 + hour * 3600 + minute * 60 + second as i64 - offset_minutes * 60;
    let millis = seconds.checked_mul(1000)?;
    u64::try_from(millis).ok()
}

fn merge_tool_messages(remote: &mut Vec<Value>, local_tools: &[Value]) -> () {
    let remote_ids: Vec<&str> = remote
        .iter()
        .filter_map(|message| message.get("toolCallId").and_then(Value::as_str))
        .collect();
    let missing: Vec<&Value> = local_tools
        .iter()
        .filter(|tool| {
            tool.get("toolCallId")
                .and_then(Value::as_str)
                .map(|id| !remote_ids.contains(&id))
                .unwrap_or(true)
        })
        .collect();
    for tool in missing {
        let anchor = tool
            .get("toolCallId")
            .and_then(Value::as_str)
            .and_then(|id| {
                remote.iter().position(|message| {
                    message.get("role").and_then(Value::as_str) == Some("assistant")
                        && message
                            .get("toolCalls")
                            .and_then(Value::as_array)
                            .map(|calls| {
                                calls
                                    .iter()
                                    .any(|call| call.get("id").and_then(Value::as_str) == Some(id))
                            })
                            .unwrap_or(false)
                })
            });
        match anchor {
            Some(index) => remote.insert(index + 1, tool.clone()),
            None => remote.push(tool.clone()),
        }
    }
}

/// Newest-wins merge of cloud rows into local sessions.
#[tauri::command]
pub fn merge_cloud_chats(local: Vec<Value>, rows: Vec<Value>) -> Vec<Value> {
    let mut sessions: Vec<Value> = local;
    for row in &rows {
        let remote = row_to_session(row);
        let id = remote
            .get("id")
            .and_then(Value::as_str)
            .unwrap_or("")
            .to_string();
        let remote_at = remote.get("updatedAt").and_then(Value::as_u64).unwrap_or(0);
        let current_index = sessions
            .iter()
            .position(|session| session.get("id").and_then(Value::as_str) == Some(id.as_str()));
        let current_at = current_index
            .and_then(|index| sessions[index].get("updatedAt").and_then(Value::as_u64))
            .unwrap_or(0);
        if current_index.is_some() && remote_at <= current_at {
            continue;
        }
        let mut merged = remote.clone();
        if let Some(index) = current_index {
            let local_tools: Vec<Value> = sessions[index]
                .get("messages")
                .and_then(Value::as_array)
                .map(|messages| {
                    messages
                        .iter()
                        .filter(|message| {
                            message.get("role").and_then(Value::as_str) == Some("tool")
                        })
                        .cloned()
                        .collect()
                })
                .unwrap_or_default();
            if !local_tools.is_empty() {
                let mut messages = merged
                    .get("messages")
                    .and_then(Value::as_array)
                    .cloned()
                    .unwrap_or_default();
                merge_tool_messages(&mut messages, &local_tools);
                merged["messages"] = Value::Array(messages);
            }
            sessions[index] = merged;
        } else {
            sessions.push(merged);
        }
    }
    sessions.sort_by_key(|session| {
        std::cmp::Reverse(
            session
                .get("updatedAt")
                .and_then(Value::as_u64)
                .unwrap_or(0),
        )
    });
    sessions
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_absurd_timestamps() {
        assert_eq!(chrono_like_parse("999999999999-01-01T00:00:00Z"), None);
        assert_eq!(chrono_like_parse("0000-01-01T00:00:00Z"), None);
        assert!(chrono_like_parse("2026-12-24T18:00:00Z").is_some());
    }

    #[test]
    fn coerces_content_shapes() {
        assert_eq!(content_to_text(&json!("hello")), "hello");
        assert_eq!(
            content_to_text(&json!([{ "text": "Hi" }, { "type": "image_url" }])),
            "Hi\n[image]\n"
        );
        assert_eq!(content_to_text(&json!({ "text": "obj" })), "obj");
    }

    #[test]
    fn merges_newest_wins_and_keeps_tool_rows() {
        let local = vec![json!({
            "id": "s1", "title": "Local", "updatedAt": 10,
            "messages": [
                { "id": "t1", "role": "tool", "toolCallId": "c1", "content": "ran" }
            ]
        })];
        let rows = vec![json!({
            "id": "s1", "title": "Cloud", "updated_at": "1970-01-01T00:00:01Z",
            "messages": [
                { "role": "assistant", "content": "checking", "toolCalls": [{ "id": "c1", "name": "get_time", "arguments": {} }] }
            ]
        })];
        let merged = merge_cloud_chats(local, rows);
        assert_eq!(merged.len(), 1);
        assert_eq!(merged[0]["title"], "Cloud");
        let messages = merged[0]["messages"].as_array().unwrap();
        assert_eq!(messages.len(), 2);
        assert_eq!(messages[1]["toolCallId"], "c1");
    }
}
