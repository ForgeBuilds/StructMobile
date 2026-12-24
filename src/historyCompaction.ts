/**
 * Token conservation for the mobile agent loop — ported from the desktop
 * app (Neo/src/historyCompaction.ts), adapted to ChatMessage attachments.
 *
 * The provider conversation grows with every tool round and is resent in
 * full each round. Two local, request-free levers keep that cheap
 * (replacing the old model-summarization compaction, which cost an extra
 * request):
 *
 *  - `conserveAgentHistory` shrinks what is already in the history: older
 *    tool output trimmed in tiers, duplicate tool output stubbed, stale
 *    images dropped, old prose and old attached-file text shortened.
 *  - `compactHistory` drops the oldest middle turns once the conversation
 *    nears the model's context window, leaving a digest marker.
 *
 * Both are pure functions over a message list, so the visible chat is
 * never touched — only the copy sent to the provider.
 */

import type { ChatMessage } from "./types";

const estimate = (text: string | undefined) => Math.ceil((text?.length ?? 0) / 4);
/** Rough per-image cost; base64 length is not proportional to image tokens. */
const IMAGE_TOKEN_ESTIMATE = 1200;

function attachmentCost(message: ChatMessage): number {
  let total = 0;
  for (const attachment of message.attachments ?? []) {
    if (attachment.kind === "image" || attachment.kind === "video") {
      if (attachment.data) total += IMAGE_TOKEN_ESTIMATE;
    } else if (attachment.kind === "text" || attachment.kind === "pdf") {
      total += estimate(attachment.data);
    }
  }
  return total;
}

/** Rough token count of a message list (4 chars ≈ 1 token). */
export function estimateHistoryTokens(history: ChatMessage[]): number {
  let total = 0;
  for (const message of history) {
    total += estimate(message.content);
    if (message.toolCalls) total += estimate(JSON.stringify(message.toolCalls));
    total += attachmentCost(message);
  }
  return total;
}

/* ── Context compaction ─────────────────────────────────────────────── */

export interface CompactOptions {
  /** Fraction of the window that triggers compaction. */
  trigger?: number;
  /** Fraction of the window the retained tail should fit in. */
  target?: number;
  /** Newest messages kept even when they exceed the target budget. */
  minTail?: number;
}

const messageCost = (message: ChatMessage): number =>
  estimate(message.content) +
  (message.toolCalls ? estimate(JSON.stringify(message.toolCalls)) : 0) +
  attachmentCost(message);

/** One-line summary of the span that is about to be dropped. */
function digestDropped(dropped: ChatMessage[]): string {
  if (dropped.length === 0) return "";
  const roles = { user: 0, assistant: 0, tool: 0, system: 0 };
  const tools = new Map<string, number>();
  for (const message of dropped) {
    roles[message.role] += 1;
    if (message.role === "tool") {
      const name = message.toolName ?? "tool";
      tools.set(name, (tools.get(name) ?? 0) + 1);
    }
  }
  const toolSummary = [...tools]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 8)
    .map(([name, count]) => `${name}×${count}`)
    .join(", ");
  const tokens = estimateHistoryTokens(dropped);
  return (
    `[Earlier context compacted: ${dropped.length} message${dropped.length === 1 ? "" : "s"} ` +
    `(~${tokens} tokens; ${roles.user} user, ${roles.assistant} assistant, ${roles.tool} tool results` +
    `${toolSummary ? `; tools: ${toolSummary}` : ""}) were omitted to stay within the context window. ` +
    `Continue from the recent messages below.]`
  );
}

/**
 * Trim the middle of the history once it exceeds `trigger` of the window.
 * Keeps leading system messages, the opening request and the newest
 * messages that fit the `target` budget; tool calls/results never split.
 */
export function compactHistory(
  history: ChatMessage[],
  maxTokens: number,
  options: CompactOptions = {},
): { history: ChatMessage[]; dropped: number; compacted: boolean } {
  const trigger = options.trigger ?? 0.6;
  const target = options.target ?? 0.35;
  const minTail = options.minTail ?? 4;
  if (!Number.isFinite(maxTokens) || maxTokens <= 0) {
    return { history, dropped: 0, compacted: false };
  }
  if (estimateHistoryTokens(history) <= maxTokens * trigger) {
    return { history, dropped: 0, compacted: false };
  }

  let headEnd = 0;
  while (headEnd < history.length && history[headEnd].role === "system") headEnd += 1;
  const firstUser = history.findIndex((message) => message.role === "user");
  if (firstUser >= 0) headEnd = Math.max(headEnd, firstUser + 1);
  headEnd = Math.max(1, headEnd);
  const head = history.slice(0, headEnd);

  const budget = Math.floor(maxTokens * target);
  let tailStart = history.length;
  let tailTokens = 0;
  while (tailStart > headEnd) {
    const candidate = history[tailStart - 1];
    const cost = messageCost(candidate);
    if (tailTokens + cost > budget && history.length - tailStart >= minTail) break;
    tailTokens += cost;
    tailStart -= 1;
  }

  // Keep tool results attached to the assistant call that produced them.
  while (tailStart > headEnd && history[tailStart]?.role === "tool") {
    tailStart -= 1;
  }
  if (tailStart > headEnd && history[tailStart - 1]?.role === "assistant" && history[tailStart - 1]?.toolCalls) {
    tailStart -= 1;
  }

  if (tailStart <= headEnd) return { history, dropped: 0, compacted: false };
  const dropped = tailStart - headEnd;
  const marker: ChatMessage = {
    id: `compact-${headEnd}-${tailStart}`,
    role: "user",
    content: digestDropped(history.slice(headEnd, tailStart)),
  };
  return { history: [...head, marker, ...history.slice(tailStart)], dropped, compacted: true };
}

/* ── In-place history conservation ──────────────────────────────────── */

export interface ConserveOptions {
  /** Newest tool results kept verbatim. */
  keepToolOutputs?: number;
  /** Following tool results trimmed to this many characters. */
  recentToolChars?: number;
  /** How many of those mid-tier results get `recentToolChars`. */
  midToolOutputs?: number;
  /** Older tool results trimmed to this many characters. */
  oldToolChars?: number;
  /** Newest messages whose images are kept; older ones are dropped. */
  keepImages?: number;
  /** Newest assistant replies kept verbatim. */
  keepAssistantReplies?: number;
  /** Older assistant replies trimmed to this many characters. */
  assistantChars?: number;
  /** Newest user messages whose attached-file text is kept (first request always kept). */
  keepUserContexts?: number;
  /** Older attached-file text trimmed to this many characters. */
  userContextChars?: number;
}

/** Deliberately aggressive: optimize for the smallest possible resend. */
const CONSERVE_DEFAULTS: Required<ConserveOptions> = {
  keepToolOutputs: 2,
  recentToolChars: 800,
  midToolOutputs: 3,
  oldToolChars: 160,
  keepImages: 1,
  keepAssistantReplies: 5,
  assistantChars: 300,
  keepUserContexts: 2,
  userContextChars: 300,
};

/** Cheap content fingerprint for duplicate detection. */
function fingerprint(text: string): string {
  let hash = 5381;
  for (let index = 0; index < text.length; index += 1) {
    hash = ((hash << 5) + hash) ^ text.charCodeAt(index);
  }
  return `${text.length}:${hash >>> 0}`;
}

const trim = (text: string, limit: number, note: string): string =>
  text.length > limit ? `${text.slice(0, limit)}\n… (${note})` : text;

/**
 * Shrink what is resent every round: old tool output, duplicate tool
 * output, old images and old prose/attachments. Returns the same array
 * reference when nothing needed trimming.
 */
export function conserveAgentHistory(
  history: ChatMessage[],
  options: ConserveOptions = {},
): ChatMessage[] {
  const o = { ...CONSERVE_DEFAULTS, ...options };
  const out = [...history];
  const seenToolOutputs = new Set<string>();
  const firstUser = history.findIndex((message) => message.role === "user");
  let toolSeen = 0;
  let imageSeen = 0;
  let assistantSeen = 0;
  let userSeen = 0;
  let changed = false;

  for (let index = out.length - 1; index >= 0; index -= 1) {
    const message = out[index];
    let next = message;

    if (message.role === "tool") {
      toolSeen += 1;
      const content = message.content ?? "";
      const key = content.length > 0 ? fingerprint(content) : "";
      if (key && seenToolOutputs.has(key)) {
        next = { ...next, content: "[duplicate tool output omitted to save tokens]" };
      } else {
        if (key) seenToolOutputs.add(key);
        const limit =
          toolSeen <= o.keepToolOutputs
            ? Number.POSITIVE_INFINITY
            : toolSeen <= o.keepToolOutputs + o.midToolOutputs
              ? o.recentToolChars
              : o.oldToolChars;
        if (content.length > limit) {
          next = { ...next, content: trim(content, limit, "older tool output trimmed to save tokens") };
        }
      }
    }

    if (message.attachments?.some((a) => (a.kind === "image" || a.kind === "video") && a.data)) {
      imageSeen += 1;
      if (imageSeen > o.keepImages) {
        next = {
          ...next,
          attachments: next.attachments?.map((attachment) =>
            attachment.kind === "image" || attachment.kind === "video"
              ? { ...attachment, data: "" }
              : attachment,
          ),
        };
      }
    }

    if (message.role === "assistant") {
      assistantSeen += 1;
      if (assistantSeen > o.keepAssistantReplies) {
        next = { ...next, content: trim(next.content ?? "", o.assistantChars, "older reply trimmed") };
      }
    }

    if (message.role === "user") {
      userSeen += 1;
      // The opening request carries the task; never trim its attachments.
      if (index !== firstUser && userSeen > o.keepUserContexts && next.attachments?.length) {
        const attachments = next.attachments.map((attachment) =>
          attachment.kind === "text" || attachment.kind === "pdf"
            ? { ...attachment, data: trim(attachment.data, o.userContextChars, "older attached context trimmed") }
            : attachment,
        );
        if (attachments.some((a, i) => a !== next.attachments?.[i])) {
          next = { ...next, attachments };
        }
      }
    }

    if (next !== message) {
      out[index] = next;
      changed = true;
    }
  }

  return changed ? out : history;
}
