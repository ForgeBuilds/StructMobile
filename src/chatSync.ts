import { invoke, isTauri } from "@tauri-apps/api/core";
import type { ChatMessage, ChatSession, FileAttachment, ToolCall } from "./types";
import { contentToText } from "./messageText";

/**
 * Compatibility layer for the `chats` table shared with the Struct desktop app.
 *
 * Desktop rows store `messages` as the desktop Message shape (tool calls use
 * `arguments`, and rows may carry screenshots/context). Mobile stores `args`
 * and keeps binary attachments on-device, so we translate on the way in/out and
 * keep only metadata the phone can render.
 */

export interface DesktopToolCall {
  id: string;
  name: string;
  arguments: Record<string, unknown> | string;
}

export interface DesktopMessage {
  role: string;
  content: unknown;
  toolCalls?: DesktopToolCall[];
  toolCallId?: string;
  toolName?: string;
  [key: string]: unknown;
}

export interface CloudChatRow {
  id: string;
  title: string;
  messages: DesktopMessage[] | string;
  settings: Record<string, unknown> | null;
  created_at: string;
  updated_at: string;
}

const ROLES = new Set(["system", "user", "assistant", "tool"]);
const ROLE_ALIASES: Record<string, ChatMessage["role"]> = {
  human: "user",
  ai: "assistant",
  function: "tool",
};

function parseArgs(value: unknown): Record<string, unknown> {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  if (typeof value === "string" && value.trim()) {
    try {
      const parsed = JSON.parse(value);
      return parsed && typeof parsed === "object" && !Array.isArray(parsed)
        ? (parsed as Record<string, unknown>)
        : {};
    } catch {
      return {};
    }
  }
  return {};
}

export function toDesktopMessage(message: ChatMessage): DesktopMessage {
  return {
    role: message.role,
    content: message.content,
    ...(message.toolCalls
      ? {
          toolCalls: message.toolCalls.map((call) => ({
            id: call.id,
            name: call.name,
            arguments: call.args,
          })),
        }
      : {}),
    ...(message.toolCallId ? { toolCallId: message.toolCallId } : {}),
    ...(message.toolName ? { toolName: message.toolName } : {}),
    ...(message.ok !== undefined ? { ok: message.ok } : {}),
    ...(message.denied !== undefined ? { denied: message.denied } : {}),
    ...(message.feedback ? { feedback: message.feedback } : {}),
    ...(message.model ? { model: message.model } : {}),
    ...(message.provider ? { provider: message.provider } : {}),
    ...(message.usage ? { usage: message.usage } : {}),
  };
}

/** Desktop attachments/screenshots become chips; binary payloads stay out. */
function extrasOf(message: DesktopMessage): FileAttachment[] {
  const chips: FileAttachment[] = [];
  if (Array.isArray(message.attachments)) {
    for (const raw of message.attachments as Array<Record<string, unknown>>) {
      chips.push({
        name: String(raw?.name ?? "file"),
        mime: "",
        size: 0,
        kind: raw?.kind === "folder" ? "other" : "text",
        data: "",
        note: typeof raw?.path === "string" ? raw.path : undefined,
      });
    }
  }
  if (Array.isArray(message.images) && message.images.length > 0) {
    chips.push({
      name: `image (${message.images.length})`,
      mime: "image/*",
      size: 0,
      kind: "image",
      data: "",
      note: "Screenshot from the desktop app",
    });
  }
  return chips;
}

export function fromDesktopMessage(
  raw: unknown,
  index: number,
  chatId = "chat",
): ChatMessage {
  const message = (raw ?? {}) as DesktopMessage;
  const toolCalls: ToolCall[] | undefined = Array.isArray(message.toolCalls)
    ? message.toolCalls.map((call, callIndex) => ({
        id: String(call?.id ?? `call_${index}_${callIndex}`),
        name: String(call?.name ?? "tool"),
        args: parseArgs(call?.arguments),
      }))
    : undefined;
  const rawContent = contentToText(message.content);
  const role = ROLE_ALIASES[message.role] ?? (ROLES.has(message.role) ? (message.role as ChatMessage["role"]) : "assistant");
  const attachments = extrasOf(message);
  return {
    // Deterministic: a re-merge must not remount (and re-animate) every row.
    id: `cloud_${chatId}_${index}`,
    role,
    // Cloud rows can hold very large tool results; keep the UI responsive.
    content:
      rawContent.length > 12000 ? `${rawContent.slice(0, 12000)}\n… (truncated)` : rawContent,
    toolCalls,
    toolCallId: message.toolCallId ? String(message.toolCallId) : undefined,
    toolName: message.toolName ? String(message.toolName) : undefined,
    // Desktop doesn't persist success; infer it for tool rows when absent.
    ok:
      typeof message.ok === "boolean"
        ? message.ok
        : role === "tool"
          ? !/^(error|failed|exception)\b/i.test(rawContent.trim())
          : undefined,
    denied: typeof message.denied === "boolean" ? message.denied : undefined,
    feedback:
      message.feedback === "up" || message.feedback === "down"
        ? message.feedback
        : undefined,
    model: typeof message.model === "string" ? message.model : undefined,
    provider: typeof message.provider === "string" ? message.provider : undefined,
    usage:
      message.usage && typeof message.usage === "object"
        ? (message.usage as { input: number; output: number })
        : undefined,
    attachments: attachments.length > 0 ? attachments : undefined,
  };
}

function parseMessageList(raw: CloudChatRow["messages"]): DesktopMessage[] {
  if (Array.isArray(raw)) return raw;
  if (typeof raw === "string") {
    try {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? (parsed as DesktopMessage[]) : [];
    } catch {
      return [];
    }
  }
  return [];
}

export function rowToSession(row: CloudChatRow): ChatSession {
  // A malformed timestamp must never outrank a real local one.
  const updatedAt = Date.parse(row.updated_at) || 0;
  return {
    id: row.id,
    title: row.title || "Untitled chat",
    messages: parseMessageList(row.messages).map((message, index) =>
      fromDesktopMessage(message, index, row.id),
    ),
    updatedAt,
    createdAt: Date.parse(row.created_at) || undefined,
    settings:
      row.settings && typeof row.settings === "object"
        ? {
            provider:
              typeof row.settings.provider === "string" ? row.settings.provider : undefined,
            model: typeof row.settings.model === "string" ? row.settings.model : undefined,
          }
        : undefined,
  };
}

/** Re-insert local tool results next to the assistant call they belong to. */
function mergeToolMessages(remote: ChatMessage[], localTools: ChatMessage[]): ChatMessage[] {
  const remoteIds = new Set(
    remote.filter((message) => message.role === "tool").map((message) => message.toolCallId),
  );
  const missing = localTools.filter(
    (message) => !message.toolCallId || !remoteIds.has(message.toolCallId),
  );
  if (missing.length === 0) return remote;
  const merged = [...remote];
  for (const tool of missing) {
    const anchor = tool.toolCallId
      ? merged.findIndex(
          (message) =>
            message.role === "assistant" &&
            message.toolCalls?.some((call) => call.id === tool.toolCallId),
        )
      : -1;
    if (anchor >= 0) merged.splice(anchor + 1, 0, tool);
    else merged.push(tool);
  }
  return merged;
}

/** Newest-wins merge of cloud chats into the local list (same policy as desktop). */
export function mergeCloudSessions(local: ChatSession[], rows: CloudChatRow[]): ChatSession[] {
  const byId = new Map(local.map((session) => [session.id, session]));
  for (const row of rows) {
    const remote = rowToSession(row);
    const current = byId.get(remote.id);
    if (!current || remote.updatedAt > current.updatedAt) {
      // Desktop keeps tool activities outside `messages`; preserve local tool
      // results so the activity feed doesn't disappear after a merge.
      const localTools = current?.messages.filter((message) => message.role === "tool") ?? [];
      byId.set(
        remote.id,
        localTools.length > 0
          ? { ...remote, messages: mergeToolMessages(remote.messages, localTools) }
          : remote,
      );
    }
  }
  return [...byId.values()].sort((a, b) => b.updatedAt - a.updatedAt);
}

/** Rust merge on device; the TS merge above stays as the web fallback. */
export async function mergeCloudSessionsAsync(
  local: ChatSession[],
  rows: CloudChatRow[],
): Promise<ChatSession[]> {
  if (isTauri()) {
    try {
      return await invoke<ChatSession[]>("merge_cloud_chats", { local, rows });
    } catch {
      /* fall through to the TS merge */
    }
  }
  return mergeCloudSessions(local, rows);
}
