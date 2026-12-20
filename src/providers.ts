import type { ChatMessage, ProviderSettings, ToolCall, ToolSpec } from "./types";

/** OpenAI-compatible providers that work from a mobile webview. */
export const PROVIDERS = [
  {
    id: "openai",
    label: "OpenAI",
    baseUrl: "https://api.openai.com/v1",
    model: "gpt-4o-mini",
  },
  {
    id: "groq",
    label: "Groq",
    baseUrl: "https://api.groq.com/openai/v1",
    model: "llama-3.3-70b-versatile",
  },
  {
    id: "openrouter",
    label: "OpenRouter",
    baseUrl: "https://openrouter.ai/api/v1",
    model: "meta-llama/llama-3.3-70b-instruct",
  },
  {
    id: "gemini",
    label: "Gemini",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
    model: "gemini-2.0-flash",
  },
  {
    id: "ollama",
    label: "Ollama",
    baseUrl: "http://127.0.0.1:11434/v1",
    model: "llama3.2",
  },
  {
    id: "custom",
    label: "Custom",
    baseUrl: "",
    model: "",
  },
] as const;

export const DEFAULT_SETTINGS: ProviderSettings = {
  providerId: "openai",
  baseUrl: "https://api.openai.com/v1",
  model: "gpt-4o-mini",
  apiKey: "",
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
      out.push({ role: message.role, content: message.content });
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

export interface StreamResult {
  content: string;
  toolCalls: ToolCall[];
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
  const { settings } = opts;
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (settings.apiKey.trim()) headers.Authorization = `Bearer ${settings.apiKey.trim()}`;
  if (settings.providerId === "openrouter") {
    headers["HTTP-Referer"] = "https://struct.mobile";
    headers["X-Title"] = "Struct Mobile";
  }

  const response = await fetch(chatCompletionsUrl(settings.baseUrl), {
    method: "POST",
    headers,
    signal: opts.signal,
    body: JSON.stringify({
      model: settings.model,
      messages: toApiMessages(opts.messages, settings.systemPrompt),
      stream: true,
      temperature: settings.temperature,
      ...(opts.tools.length > 0
        ? { tools: toApiTools(opts.tools), tool_choice: "auto" }
        : {}),
    }),
  });

  if (!response.ok || !response.body) {
    const detail = await response.text().catch(() => "");
    throw new Error(
      `API error (${response.status}): ${detail.trim().slice(0, 500) || response.statusText}`,
    );
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let content = "";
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
      };
      try {
        chunk = JSON.parse(data);
      } catch {
        continue; // partial JSON line
      }
      const delta = chunk.choices?.[0]?.delta;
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
  };
}
