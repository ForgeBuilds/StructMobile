import type { ChatMessage, ProviderSettings, ToolCall, ToolSpec } from "./types";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";

/** OpenAI-compatible providers that work from a mobile webview. */
export const PROVIDERS = [
  {
    id: "openai",
    label: "OpenAI",
    baseUrl: "https://api.openai.com/v1",
    model: "gpt-4o-mini",
    keyOptional: false,
  },
  {
    id: "openrouter",
    label: "OpenRouter",
    baseUrl: "https://openrouter.ai/api/v1",
    model: "meta-llama/llama-3.3-70b-instruct",
    keyOptional: false,
  },
  {
    id: "groq",
    label: "Groq",
    baseUrl: "https://api.groq.com/openai/v1",
    model: "llama-3.1-8b-instant",
    keyOptional: false,
  },
  {
    id: "nvidia",
    label: "NVIDIA NIM",
    baseUrl: "https://integrate.api.nvidia.com/v1",
    model: "",
    keyOptional: false,
  },
  {
    id: "google",
    label: "Google Gemini",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
    model: "gemini-2.0-flash",
    keyOptional: false,
  },
  {
    id: "ollama",
    label: "Ollama",
    baseUrl: "http://127.0.0.1:11434/v1",
    model: "llama3.2",
    keyOptional: true,
  },
  {
    id: "llamacpp",
    label: "llama.cpp",
    baseUrl: "http://127.0.0.1:18080/v1",
    model: "local",
    keyOptional: true,
  },
  {
    id: "freellmapi",
    label: "FreeLLMAPI",
    baseUrl: "http://127.0.0.1:3001/v1",
    model: "auto",
    keyOptional: true,
  },
  {
    id: "custom",
    label: "Custom",
    baseUrl: "",
    model: "",
    keyOptional: false,
  },
] as const;

/** Lookup used by migrated UI; unknown ids fall back to the id. */
export function providerById(id: string) {
  const found = PROVIDERS.find((provider) => provider.id === id);
  const base = found ?? { id, label: id, baseUrl: "", model: "", keyOptional: false };
  // Desktop components read `defaultModel` / `defaultBaseUrl`.
  return { ...base, defaultModel: base.model, defaultBaseUrl: base.baseUrl };
}

/** Desktop-compatible provider helpers used by migrated UI components. */
export type ProviderSpec = {
  id: string;
  label: string;
  defaultModel: string;
  defaultBaseUrl: string;
};

export function getProviderSpec(settings: { provider: string }): ProviderSpec {
  const provider = providerById(settings.provider);
  return {
    id: provider.id,
    label: provider.label,
    defaultModel: provider.model,
    defaultBaseUrl: provider.baseUrl,
  };
}

export const PROVIDER_OPTIONS = PROVIDERS.map((provider) => ({
  id: provider.id,
  label: provider.label,
}));


export const DEFAULT_SETTINGS: ProviderSettings = {
  providerId: "openai",
  baseUrl: "https://api.openai.com/v1",
  model: "gpt-4o-mini",
  apiKey: "",
  keyOptional: false,
  systemPrompt:
    "You are Struct, a helpful mobile agent. Keep answers short and use the available tools when they make a task easier. Ask before doing anything risky.",
  temperature: 0.7,
  askBeforeTools: true,
};

/** Accept a base URL with or without the /v1 suffix. */
export function chatCompletionsUrl(baseUrl: string): string {
  const clean = baseUrl.trim().replace(/\/+$/, "");
  if (!clean) throw new Error("Set an API base URL in Settings.");
  if (/\/chat\/completions$/.test(clean)) return clean;
  return `${clean}/chat/completions`;
}

function parseArgs(raw: string): Record<string, unknown> {
  if (!raw.trim()) return {};
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

/** Map our chat history to OpenAI's message shape. */
function toApiMessages(messages: ChatMessage[], systemPrompt: string) {
  const out: Array<Record<string, unknown>> = [];
  if (systemPrompt.trim()) out.push({ role: "system", content: systemPrompt });
  for (const message of messages) {
    if (message.role === "tool") {
      out.push({
        role: "tool",
        tool_call_id: message.toolCallId ?? "",
        content: message.content,
      });
    } else if (message.role === "assistant" && message.toolCalls?.length) {
      out.push({
        role: "assistant",
        content: message.content || null,
        tool_calls: message.toolCalls.map((call) => ({
          id: call.id,
          type: "function",
          function: { name: call.name, arguments: JSON.stringify(call.args) },
        })),
      });
    } else {
      const attachments = message.attachments ?? [];
      const textFiles = attachments
        .filter((attachment) => (attachment.kind === "text" || attachment.kind === "pdf") && attachment.data)
        .map((attachment) => `Attached file "${attachment.name}":\n${attachment.data}`);
      const media = attachments.filter(
        (attachment) =>
          (attachment.kind === "image" || attachment.kind === "video") && attachment.data,
      );
      const unreadable = attachments
        .filter(
          (attachment) =>
            attachment.kind === "other" ||
            ((attachment.kind === "image" || attachment.kind === "video") && !attachment.data),
        )
        .map((attachment) => attachment.name);
      const text = [
        message.content,
        ...textFiles,
        unreadable.length > 0
          ? `(Attached but not readable by the model: ${unreadable.join(", ")})`
          : "",
      ]
        .filter(Boolean)
        .join("\n\n");
      if (media.length > 0) {
        out.push({
          role: message.role,
          content: [
            { type: "text", text: text || "See the attached media." },
            ...media.map((attachment) => ({
              type: "image_url",
              image_url: { url: attachment.data },
            })),
          ],
        });
      } else {
        out.push({ role: message.role, content: text });
      }
    }
  }
  return out;
}

function toApiTools(tools: ToolSpec[]) {
  return tools.map((tool) => ({
    type: "function",
    function: {
      name: tool.name,
      description: tool.description,
      parameters: tool.parameters,
    },
  }));
}

export interface StreamResult {  content: string;
  toolCalls: ToolCall[];
  /** Provider-reported (or estimated) token usage for this reply. */
  usage?: { input: number; output: number };
}

/** Browser development requests use Vite's same-origin bridge because most
 * provider APIs do not permit arbitrary browser origins (CORS). Native builds
 * continue to make direct requests from Rust/Javascript runtime. */
export async function providerFetch(url: string, init: RequestInit = {}): Promise<Response> {
  if (isTauri() || typeof window === "undefined") return fetch(url, init);
  const method = (init.method ?? "GET").toUpperCase();
  const headers = new Headers(init.headers);
  const formBody = init.body instanceof FormData ? init.body : null;
  let formData:
    | {
        fields: Array<{ name: string; value: string }>;
        file?: { name: string; filename: string; type: string; base64: string };
      }
    | undefined;
  if (formBody) {
    const fields: Array<{ name: string; value: string }> = [];
    for (const [name, value] of formBody.entries()) {
      if (typeof value === "string") fields.push({ name, value });
    }
    const fileEntry = formBody.get("file");
    if (fileEntry instanceof Blob) {
      const bytes = new Uint8Array(await fileEntry.arrayBuffer());
      let binary = "";
      for (let offset = 0; offset < bytes.length; offset += 0x8000) {
        binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
      }
      const filename = fileEntry instanceof File ? fileEntry.name : "upload";
      formData = {
        fields,
        file: {
          name: "file",
          filename,
          type: fileEntry.type || "application/octet-stream",
          base64: btoa(binary),
        },
      };
    }
  }
  const body = typeof init.body === "string" ? init.body : "";
  try {
    const response = await fetch("/__struct_provider", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        url,
        method,
        headers: Object.fromEntries(headers.entries()),
        body,
        formData,
      }),
      signal: init.signal ?? undefined,
    });
    if (response.headers.get("content-type")?.includes("text/html")) return fetch(url, init);
    return response;
  } catch (error) {
    if (init.signal?.aborted) throw error;
    return fetch(url, init);
  }
}

/**
 * Stream one assistant reply (SSE) from an OpenAI-compatible endpoint.
 * `onText` fires for each text delta; tool calls are accumulated and returned
 * once the stream ends.
 */
export async function streamChat(opts: {
  settings: ProviderSettings;
  messages: ChatMessage[];
  tools: ToolSpec[];
  signal: AbortSignal;
  onText: (delta: string) => void;
}): Promise<StreamResult> {
  // On a Tauri shell the HTTP + SSE work runs in Rust (src-tauri/src/llm.rs).
  if (isTauri()) return streamChatNative(opts);
  const { settings } = opts;
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (settings.apiKey.trim() && !settings.keyOptional) {
    headers.Authorization = `Bearer ${settings.apiKey.trim()}`;
  }
  if (settings.providerId === "openrouter") {
    headers["HTTP-Referer"] = "https://struct.mobile";
    headers["X-Title"] = "Struct Mobile";
  }

  const requestBody = JSON.stringify({
    model: settings.model,
    messages: toApiMessages(opts.messages, settings.systemPrompt),
    stream: true,
    stream_options: { include_usage: true },
    temperature: settings.temperature,
    ...(opts.tools.length > 0
      ? { tools: toApiTools(opts.tools), tool_choice: "auto" }
      : {}),
  });
  const url = chatCompletionsUrl(settings.baseUrl);
  const request = () =>
    providerFetch(url, {
      method: "POST",
      headers,
      signal: opts.signal,
      body: requestBody,
    });
  let response: Response;
  try {
    response = await request();
  } catch (error) {
    if (opts.signal.aborted) throw error;
    const detail = error instanceof Error ? error.message : String(error);
    throw new Error(
      `Network request failed for ${url}: ${detail}. Check DNS/TLS/network connectivity and provider CORS configuration.`,
    );
  }
  // Same policy as the Rust path: back off on rate limits / server errors.
  for (
    let attempt = 0;
    attempt < 2 &&
    (response.status === 429 ||
      response.status === 502 ||
      response.status === 503 ||
      response.status === 504);
    attempt += 1
  ) {
    const retryAfter = Number(response.headers.get("retry-after"));
    const waitSeconds = Math.min(
      5,
      Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter : 2 * (attempt + 1),
    );
    await new Promise((resolve) => setTimeout(resolve, waitSeconds * 1000));
    response = await request();
  }

  if (!response.ok || !response.body) {
    const detail = await response.text().catch(() => "");
    const hadMedia = opts.messages.some((message) =>
      (message.attachments ?? []).some(
        (attachment) => attachment.kind === "image" || attachment.kind === "video",
      ),
    );
    throw new Error(
      `API error (${response.status}): ${detail.trim().slice(0, 500) || response.statusText}` +
        (hadMedia && response.status >= 500
          ? " This request included image/video data. The selected model or provider endpoint may not support vision, or it rejected the image payload."
          : ""),
    );
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let content = "";
  let usage: { input: number; output: number } | undefined;
  const pending: Array<{ id: string; name: string; args: string }> = [];

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let newline = buffer.indexOf("\n");
    while (newline >= 0) {
      const line = buffer.slice(0, newline).trim();
      buffer = buffer.slice(newline + 1);
      newline = buffer.indexOf("\n");
      if (!line.startsWith("data:")) continue;
      const data = line.slice(5).trim();
      if (!data || data === "[DONE]") continue;
      let chunk: {
        choices?: Array<{
          delta?: {
            content?: string;
            tool_calls?: Array<{
              index?: number;
              id?: string;
              function?: { name?: string; arguments?: string };
            }>;
          };
        }>;
        usage?: { prompt_tokens?: number; completion_tokens?: number };
      };
      try {
        chunk = JSON.parse(data);
      } catch {
        continue; // partial JSON line
      }
      const delta = chunk.choices?.[0]?.delta;
      if (chunk.usage) {
        usage = {
          input: Number(chunk.usage.prompt_tokens) || 0,
          output: Number(chunk.usage.completion_tokens) || 0,
        };
      }
      if (delta?.content) {
        content += delta.content;
        opts.onText(delta.content);
      }
      for (const part of delta?.tool_calls ?? []) {
        const index = part.index ?? pending.length;
        pending[index] ??= { id: "", name: "", args: "" };
        if (part.id) pending[index].id = part.id;
        if (part.function?.name) pending[index].name += part.function.name;
        if (part.function?.arguments) pending[index].args += part.function.arguments;
      }
    }
  }

  return {
    content,
    toolCalls: pending
      .filter((call) => call && call.name)
      .map((call, index) => ({
        id: call.id || `call_${Date.now()}_${index}`,
        name: call.name,
        args: parseArgs(call.args),
      })),
    // Some local/compatible servers omit usage: estimate from the payload.
    usage:
      usage ?? {
        input: Math.ceil(
          JSON.stringify(toApiMessages(opts.messages, settings.systemPrompt)).length / 4,
        ),
        output: Math.ceil(content.length / 4),
      },
  };
}

/** Transcribe a recorded clip with the provider's Whisper-compatible endpoint. */
export async function transcribeAudio(blob: Blob, settings: ProviderSettings): Promise<string> {
  if (isTauri()) {
    const bytes = new Uint8Array(await blob.arrayBuffer());
    return invoke<string>("transcribe_audio", {
      args: {
        baseUrl: settings.baseUrl,
        apiKey: settings.apiKey,
        keyOptional: settings.keyOptional,
        wavBytes: Array.from(bytes),
      },
    });
  }
  const base = settings.baseUrl.trim().replace(/\/+$/, "").replace(/\/chat\/completions$/, "");
  if (!base) throw new Error("Set an API base URL in Settings.");
  const headers: Record<string, string> = {};
  if (settings.apiKey.trim() && !settings.keyOptional) {
    headers.Authorization = `Bearer ${settings.apiKey.trim()}`;
  }
  const form = new FormData();
  form.append("file", blob, "speech.wav");
  form.append("model", settings.providerId === "openai" ? "whisper-1" : "whisper-1");
  const response = await providerFetch(`${base}/audio/transcriptions`, {
    method: "POST",
    headers,
    body: form,
  });
  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    throw new Error(
      `Transcription failed (${response.status}): ${detail.trim().slice(0, 300) || response.statusText}`,
    );
  }
  const data = (await response.json().catch(() => null)) as { text?: string } | null;
  const text = data?.text?.trim();
  if (!text) throw new Error("The transcription was empty.");
  return text;
}

/** Same contract as the fetch path, but the request and SSE parsing run in Rust. */
async function streamChatNative(opts: {
  settings: ProviderSettings;
  messages: ChatMessage[];
  tools: ToolSpec[];
  signal: AbortSignal;
  onText: (delta: string) => void;
}): Promise<StreamResult> {
  const runId = `run_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const unlisten = await listen<{ runId: string; text: string }>("llm:delta", (event) => {
    if (event.payload.runId !== runId) return;
    opts.onText(event.payload.text);
  });
  const aborted = new Promise<never>((_, reject) => {
    const fail = () => reject(new DOMException("Aborted", "AbortError"));
    if (opts.signal.aborted) fail();
    else opts.signal.addEventListener("abort", fail, { once: true });
  });
  try {
    const done = await Promise.race([
      invoke<{
        content: string;
        toolCalls: ToolCall[];
        usage?: { input: number; output: number };
      }>("stream_chat", {
        args: {
          runId,
          baseUrl: opts.settings.baseUrl,
          model: opts.settings.model,
          apiKey: opts.settings.apiKey,
          keyOptional: opts.settings.keyOptional,
          systemPrompt: opts.settings.systemPrompt,
          temperature: opts.settings.temperature,
          history: opts.messages,
          tools: opts.tools.map((tool) => ({
            name: tool.name,
            description: tool.description,
            parameters: tool.parameters,
          })),
        },
      }),
      aborted,
    ]);
    return { content: done.content, toolCalls: done.toolCalls ?? [], usage: done.usage };
  } finally {
    unlisten();
  }
}
