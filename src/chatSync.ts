import type { ChatMessage, ChatSession, ToolCall } from "./types";

/**
 * Compatibility layer for the `chats` table shared with the Struct desktop app.
 *
 * Desktop rows store `messages` as the desktop Message shape (tool calls use
 * `arguments`, and rows may carry screenshots/context). Mobile stores `args`
 * and keeps binary attachments on-device, so we translate on the way in/out and
 * drop payloads the phone can't render.
 */

export interface DesktopToolCall {
  id: string;
  name: string;
  arguments: Record<string, unknown>;
}

export interface DesktopMessage {
  role: string;
  content: string;
  toolCalls?: DesktopToolCall[];
  toolCallId?: string;
  toolName?: string;
  [key: string]: unknown;
}

export interface CloudChatRow {
  id: string;
  title: string;
  messages: DesktopMessage[];
  settings: Record<string, unknown> | null;
  created_at: string;
  updated_at: string;
}

const ROLES = new Set(["system", "user", "assistant", "tool"]);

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
  };
}

export function fromDesktopMessage(raw: unknown, index: number): ChatMessage {
  const message = (raw ?? {}) as DesktopMessage;
  const toolCalls: ToolCall[] | undefined = Array.isArray(message.toolCalls)
    ? message.toolCalls.map((call, callIndex) => ({
        id: String(call?.id ?? `call_${index}_${callIndex}`),
        name: String(call?.name ?? "tool"),
        args:
          call?.arguments && typeof call.arguments === "object"
            ? (call.arguments as Record<string, unknown>)
            : {},
      }))
    : undefined;
  return {
    id: `cloud_${index}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    role: ROLES.has(message.role) ? (message.role as ChatMessage["role"]) : "assistant",
    content: String(message.content ?? ""),
    toolCalls,
    toolCallId: message.toolCallId ? String(message.toolCallId) : undefined,
    toolName: message.toolName ? String(message.toolName) : undefined,
  };
}

export function rowToSession(row: CloudChatRow): ChatSession {
  const updatedAt = Date.parse(row.updated_at) || Date.now();
  return {
    id: row.id,
    title: row.title || "Untitled chat",
    messages: Array.isArray(row.messages)
      ? row.messages.map((message, index) => fromDesktopMessage(message, index))
      : [],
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

/** Newest-wins merge of cloud chats into the local list (same policy as desktop). */
export function mergeCloudSessions(local: ChatSession[], rows: CloudChatRow[]): ChatSession[] {
  const byId = new Map(local.map((session) => [session.id, session]));
  for (const row of rows) {
    const remote = rowToSession(row);
    const current = byId.get(remote.id);
    if (!current || remote.updatedAt > current.updatedAt) byId.set(remote.id, remote);
  }
  return [...byId.values()].sort((a, b) => b.updatedAt - a.updatedAt);
}
