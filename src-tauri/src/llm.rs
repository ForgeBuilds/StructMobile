//! Provider streaming in Rust: one OpenAI-compatible chat completion, parsed
//! from SSE and forwarded to the React UI as Tauri events.

use std::collections::BTreeMap;

use futures_util::StreamExt;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use tauri::{AppHandle, Emitter};

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StreamChatArgs {
    pub run_id: String,
    pub base_url: String,
    pub model: String,
    #[serde(default)]
    pub api_key: String,
    #[serde(default)]
    pub key_optional: bool,
    #[serde(default)]
    pub system_prompt: String,
    #[serde(default)]
    pub temperature: f64,
    #[serde(default)]
    pub history: Vec<HistoryMessage>,
    #[serde(default)]
    pub tools: Vec<ToolDefinition>,
}

/// One message of the mobile chat history.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HistoryMessage {
    pub role: String,
    #[serde(default)]
    pub content: String,
    #[serde(default)]
    pub tool_calls: Vec<MobileToolCall>,
    #[serde(default)]
    pub tool_call_id: Option<String>,
    #[serde(default)]
    pub attachments: Vec<Attachment>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MobileToolCall {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub args: Value,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Attachment {
    pub name: String,
    pub kind: String,
    #[serde(default)]
    pub data: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ToolDefinition {
    pub name: String,
    #[serde(default)]
    pub description: String,
    #[serde(default)]
    pub parameters: Value,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct DeltaEvent {
    run_id: String,
    text: String,
}

#[derive(Clone, Serialize)]
pub struct UsagePayload {
    pub input: u64,
    pub output: u64,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StreamDone {
    pub content: String,
    pub tool_calls: Vec<Value>,
    pub usage: Option<UsagePayload>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TranscribeArgs {
    pub base_url: String,
    #[serde(default)]
    pub api_key: String,
    #[serde(default)]
    pub key_optional: bool,
    pub wav_bytes: Vec<u8>,
}

#[tauri::command]
pub async fn transcribe_audio(args: TranscribeArgs) -> Result<String, String> {
    let base = args.base_url.trim().trim_end_matches('/');
    if base.is_empty() {
        return Err("Set an API base URL in Settings.".into());
    }
    let base = base.strip_suffix("/chat/completions").unwrap_or(base);
    let url = format!("{}/audio/transcriptions", base.trim_end_matches('/'));
    let file = reqwest::multipart::Part::bytes(args.wav_bytes)
        .file_name("speech.wav")
        .mime_str("audio/wav")
        .map_err(|error| error.to_string())?;
    let form = reqwest::multipart::Form::new()
        .part("file", file)
        .text("model", "whisper-1");
    let client = reqwest::Client::builder()
        .connect_timeout(std::time::Duration::from_secs(15))
        .build()
        .unwrap_or_else(|_| reqwest::Client::new());
    let mut request = client.post(url).multipart(form);
    if !args.key_optional && !args.api_key.trim().is_empty() {
        request = request.bearer_auth(args.api_key.trim());
    }
    let response = request.send().await.map_err(|error| error.to_string())?;
    let status = response.status();
    let text = response.text().await.unwrap_or_default();
    if !status.is_success() {
        return Err(format!(
            "Transcription failed ({}): {}",
            status.as_u16(),
            text.chars().take(300).collect::<String>()
        ));
    }
    let data: Value = serde_json::from_str(&text)
        .map_err(|_| "The transcription response was not JSON.".to_string())?;
    data.get("text")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|text| !text.is_empty())
        .map(str::to_string)
        .ok_or_else(|| "The transcription was empty.".into())
}

/// Convert mobile history into OpenAI-compatible messages (attachments
/// included as text or image parts).
fn to_api_messages(history: &[HistoryMessage]) -> Vec<Value> {
    history
        .iter()
        .map(|message| {
            if message.role == "tool" {
                return json!({
                    "role": "tool",
                    "tool_call_id": message.tool_call_id.clone().unwrap_or_default(),
                    "content": message.content,
                });
            }
            if message.role == "assistant" && !message.tool_calls.is_empty() {
                return json!({
                    "role": "assistant",
                    "content": if message.content.is_empty() { Value::Null } else { json!(message.content) },
                    "tool_calls": message
                        .tool_calls
                        .iter()
                        .map(|call| json!({
                            "id": call.id,
                            "type": "function",
                            "function": { "name": call.name, "arguments": call.args.to_string() },
                        }))
                        .collect::<Vec<_>>(),
                });
            }
            let mut text = message.content.clone();
            for attachment in &message.attachments {
                if (attachment.kind == "text" || attachment.kind == "pdf")
                    && !attachment.data.is_empty()
                {
                    if !text.is_empty() {
                        text.push_str("\n\n");
                    }
                    text.push_str(&format!("Attached file \"{}\":\n{}", attachment.name, attachment.data));
                }
            }
            let unreadable: Vec<&str> = message
                .attachments
                .iter()
                .filter(|attachment| attachment.kind == "other")
                .map(|attachment| attachment.name.as_str())
                .collect();
            if !unreadable.is_empty() {
                if !text.is_empty() {
                    text.push_str("\n\n");
                }
                text.push_str(&format!(
                    "(Attached but not readable by the model: {})",
                    unreadable.join(", ")
                ));
            }
            let media: Vec<&Attachment> = message
                .attachments
                .iter()
                .filter(|attachment| {
                    (attachment.kind == "image" || attachment.kind == "video")
                        && !attachment.data.is_empty()
                })
                .collect();
            if media.is_empty() {
                json!({ "role": message.role, "content": text })
            } else {
                let mut parts = vec![json!({
                    "type": "text",
                    "text": if text.is_empty() { "See the attached media.".to_string() } else { text },
                })];
                for attachment in media {
                    parts.push(json!({
                        "type": "image_url",
                        "image_url": { "url": attachment.data },
                    }));
                }
                json!({ "role": message.role, "content": parts })
            }
        })
        .collect()
}

fn to_api_tools(tools: &[ToolDefinition]) -> Vec<Value> {
    tools
        .iter()
        .map(|tool| {
            json!({
                "type": "function",
                "function": {
                    "name": tool.name,
                    "description": tool.description,
                    "parameters": tool.parameters,
                },
            })
        })
        .collect()
}

fn chat_completions_url(base_url: &str) -> Result<String, String> {
    let base = base_url.trim().trim_end_matches('/');
    if base.is_empty() {
        return Err("Set an API base URL in Settings.".into());
    }
    if base.ends_with("/chat/completions") {
        return Ok(base.to_string());
    }
    Ok(format!("{base}/chat/completions"))
}

/// Stream one assistant reply. Text deltas are emitted as `llm:delta`; the
/// command resolves with the full text, assembled tool calls and token usage.
#[tauri::command]
pub async fn stream_chat(app: AppHandle, args: StreamChatArgs) -> Result<StreamDone, String> {
    let url = chat_completions_url(&args.base_url)?;

    let mut messages: Vec<Value> = Vec::with_capacity(args.history.len() + 1);
    if !args.system_prompt.trim().is_empty() {
        messages.push(json!({ "role": "system", "content": args.system_prompt }));
    }
    messages.extend(to_api_messages(&args.history));

    let mut body = json!({
        "model": args.model,
        "messages": messages,
        "stream": true,
        "stream_options": { "include_usage": true },
        "temperature": args.temperature,
    });
    if !args.tools.is_empty() {
        body["tools"] = json!(to_api_tools(&args.tools));
        body["tool_choice"] = json!("auto");
    }

    let client = reqwest::Client::builder()
        .connect_timeout(std::time::Duration::from_secs(15))
        .build()
        .unwrap_or_else(|_| reqwest::Client::new());
    // Rate-limited BYOK users should not lose the turn: retry 429/5xx with
    // Retry-After (capped) before surfacing the provider error.
    let mut attempt: u32 = 0;
    let response = loop {
        let mut request = client.post(&url).json(&body);
        if !args.key_optional && !args.api_key.trim().is_empty() {
            request = request.bearer_auth(args.api_key.trim());
        }
        let response = request.send().await.map_err(|error| error.to_string())?;
        let status = response.status();
        if status.is_success() {
            break response;
        }
        let retryable = status.as_u16() == 429 || matches!(status.as_u16(), 502 | 503 | 504);
        if retryable && attempt < 2 {
            let wait = response
                .headers()
                .get("retry-after")
                .and_then(|value| value.to_str().ok())
                .and_then(|value| value.parse::<u64>().ok())
                .unwrap_or(2 * (u64::from(attempt) + 1))
                .min(5);
            attempt += 1;
            let _ = app.emit(
                "llm:retry",
                serde_json::json!({
                    "runId": args.run_id,
                    "status": status.as_u16(),
                    "waitMs": wait * 1000,
                    "attempt": attempt,
                }),
            );
            tokio::time::sleep(std::time::Duration::from_secs(wait)).await;
            continue;
        }
        let detail = response.text().await.unwrap_or_default();
        let media_hint = if args.history.iter().any(|message| {
            message
                .attachments
                .iter()
                .any(|attachment| attachment.kind == "image" || attachment.kind == "video")
        }) {
            " This request included image/video data. The selected model or provider endpoint may not support vision, or it rejected the image payload."
        } else {
            ""
        };
        return Err(format!(
            "API error ({}): {} {}{}",
            status.as_u16(),
            detail.chars().take(500).collect::<String>(),
            if retryable {
                "(the provider kept rate-limiting; try again or switch providers)"
            } else {
                ""
            },
            media_hint
        ));
    };

    let mut stream = response.bytes_stream();
    let mut buffer = String::new();
    let mut raw = String::new();
    let mut saw_sse = false;
    let mut content = String::new();
    let mut pending: BTreeMap<usize, (String, String, String)> = BTreeMap::new();
    let mut usage: Option<UsagePayload> = None;

    while let Some(chunk) = stream.next().await {
        let bytes = chunk.map_err(|error| error.to_string())?;
        let text = String::from_utf8_lossy(&bytes);
        raw.push_str(&text);
        buffer.push_str(&text);
        while let Some(index) = buffer.find('\n') {
            let line = buffer[..index].trim().to_string();
            buffer.drain(..=index);
            let Some(data) = line.strip_prefix("data:") else {
                continue;
            };
            let data = data.trim();
            if data.is_empty() || data == "[DONE]" {
                continue;
            }
            let Ok(parsed) = serde_json::from_str::<Value>(data) else {
                continue; // partial or provider-specific line
            };
            saw_sse = true;
            if let Some(raw) = parsed.get("usage").filter(|value| !value.is_null()) {
                usage = Some(UsagePayload {
                    input: raw
                        .get("prompt_tokens")
                        .and_then(Value::as_u64)
                        .unwrap_or(0),
                    output: raw
                        .get("completion_tokens")
                        .and_then(Value::as_u64)
                        .unwrap_or(0),
                });
            }
            let Some(delta) = parsed.pointer("/choices/0/delta") else {
                continue;
            };
            if let Some(text) = delta.get("content").and_then(Value::as_str) {
                content.push_str(text);
                let _ = app.emit(
                    "llm:delta",
                    DeltaEvent {
                        run_id: args.run_id.clone(),
                        text: text.to_string(),
                    },
                );
            }
            if let Some(calls) = delta.get("tool_calls").and_then(Value::as_array) {
                for call in calls {
                    let index = call.get("index").and_then(Value::as_u64).unwrap_or(0) as usize;
                    let entry = pending.entry(index).or_default();
                    if let Some(id) = call.get("id").and_then(Value::as_str) {
                        entry.0 = id.to_string();
                    }
                    if let Some(name) = call.pointer("/function/name").and_then(Value::as_str) {
                        entry.1.push_str(name);
                    }
                    if let Some(fragment) =
                        call.pointer("/function/arguments").and_then(Value::as_str)
                    {
                        entry.2.push_str(fragment);
                    }
                }
            }
        }
    }

    // Some OpenAI-compatible servers ignore stream:true and answer with one
    // plain JSON completion. Parse that instead of returning an empty reply.
    if !saw_sse && content.is_empty() && pending.is_empty() {
        if let Ok(parsed) = serde_json::from_str::<Value>(raw.trim()) {
            if let Some(text) = parsed
                .pointer("/choices/0/message/content")
                .and_then(Value::as_str)
            {
                content.push_str(text);
            }
            if let Some(calls) = parsed
                .pointer("/choices/0/message/tool_calls")
                .and_then(Value::as_array)
            {
                for (index, call) in calls.iter().enumerate() {
                    let id = call
                        .get("id")
                        .and_then(Value::as_str)
                        .unwrap_or("")
                        .to_string();
                    let name = call
                        .pointer("/function/name")
                        .and_then(Value::as_str)
                        .unwrap_or("")
                        .to_string();
                    let arguments = call
                        .pointer("/function/arguments")
                        .map(|value| match value {
                            Value::String(text) => text.clone(),
                            other => other.to_string(),
                        })
                        .unwrap_or_default();
                    pending.insert(index, (id, name, arguments));
                }
            }
            if let Some(raw_usage) = parsed.get("usage").filter(|value| !value.is_null()) {
                usage = Some(UsagePayload {
                    input: raw_usage
                        .get("prompt_tokens")
                        .and_then(Value::as_u64)
                        .unwrap_or(0),
                    output: raw_usage
                        .get("completion_tokens")
                        .and_then(Value::as_u64)
                        .unwrap_or(0),
                });
            }
        }
    }

    let tool_calls = pending
        .into_values()
        .filter(|(_, name, _)| !name.is_empty())
        .enumerate()
        .map(|(index, (id, name, raw_args))| {
            json!({
                "id": if id.is_empty() { format!("call_{index}") } else { id },
                "name": name,
                "args": serde_json::from_str::<Value>(&raw_args).unwrap_or_else(|_| json!({})),
            })
        })
        .collect();

    Ok(StreamDone {
        content,
        tool_calls,
        usage,
    })
}

#[cfg(test)]
mod tests {
    use super::{HistoryMessage, chat_completions_url, to_api_messages};
    use serde_json::json;

    #[test]
    fn builds_chat_urls() {
        assert_eq!(
            chat_completions_url("https://api.openai.com/v1/").unwrap(),
            "https://api.openai.com/v1/chat/completions"
        );
        assert_eq!(
            chat_completions_url("http://127.0.0.1:11434/v1").unwrap(),
            "http://127.0.0.1:11434/v1/chat/completions"
        );
        assert_eq!(
            chat_completions_url("https://example.com/v1/chat/completions").unwrap(),
            "https://example.com/v1/chat/completions"
        );
        assert!(chat_completions_url("   ").is_err());
    }

    #[test]
    fn converts_history_to_api_messages() {
        let history: Vec<HistoryMessage> = serde_json::from_value(json!([
            { "role": "user", "content": "hi" },
            { "role": "assistant", "content": "checking", "toolCalls": [{ "id": "c1", "name": "get_time", "args": {} }] },
            { "role": "tool", "content": "12:00", "toolCallId": "c1", "toolName": "get_time" },
            { "role": "user", "content": "see this", "attachments": [{ "name": "a.png", "kind": "image", "data": "data:image/png;base64,xx" }] }
        ]))
        .unwrap();
        let api = to_api_messages(&history);
        assert_eq!(api.len(), 4);
        assert_eq!(api[0]["content"], "hi");
        assert_eq!(api[1]["tool_calls"][0]["function"]["name"], "get_time");
        assert_eq!(api[2]["tool_call_id"], "c1");
        assert_eq!(
            api[3]["content"][1]["image_url"]["url"],
            "data:image/png;base64,xx"
        );
    }
}
