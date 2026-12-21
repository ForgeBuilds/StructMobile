/** Shared types for the mobile agent app. */

export type ProviderId = string;

/** Minimal settings shape the migrated context visualizer needs. */
export interface VisualizerSettings {
  provider: ProviderId;
  model: string;
}

export type Role = "system" | "user" | "assistant" | "tool";

export interface ToolCall {
  id: string;
  name: string;
  args: Record<string, unknown>;
}

export interface ChatMessage {
  id: string;
  role: Role;
  content: string;
  /** Files the user attached (images inline, text/PDF extracted, video frame). */
  attachments?: FileAttachment[];
  /** Assistant-native tool invocations. */
  toolCalls?: ToolCall[];
  /** Tool-result correlation id when role is "tool". */
  toolCallId?: string;
  toolName?: string;
  /** Tool result succeeded. */
  ok?: boolean;
  /** True while the assistant text is still streaming. */
  streaming?: boolean;
  /** Tool row is still executing. */
  running?: boolean;
  startedAt?: number;
  durationMs?: number;
  /** The user refused this tool call. */
  denied?: boolean;
  /** The user's rating of this reply. */
  feedback?: "up" | "down";
  /** Model that produced this reply (for the info row). */
  model?: string;
  /** Provider id that produced this reply (for the brand mark). */
  provider?: string;
  /** Token usage for this reply (for the info row). */
  usage?: { input: number; output: number };
}

export interface ProviderSettings {
  providerId: string;
  baseUrl: string;
  model: string;
  apiKey: string;
  /** Context requested from a local runtime (Ollama num_ctx / llama.cpp --ctx-size). */
  localContextTokens?: number;
  /** Hide the key field and send no Authorization header (local servers). */
  keyOptional: boolean;
  systemPrompt: string;
  temperature: number;
  /** Ask before every tool call (mobile OS actions are sensitive). */
  askBeforeTools: boolean;
}

export type ToolCategory = "device" | "communication" | "network" | "app" | "swarm";

/** One conversation in the history sidebar. */
export interface ChatSession {
  id: string;
  title: string;
  messages: ChatMessage[];
  updatedAt: number;
  createdAt?: number;
  /** Provider/model snapshot shown under the chat title. */
  settings?: { provider?: string; model?: string };
}

/** One attached file, already reduced to something a model can read. */
export interface FileAttachment {
  name: string;
  mime: string;
  size: number;
  kind: "image" | "text" | "pdf" | "video" | "other";
  /** Data URL for images / video frames, extracted text for text/PDF. */
  data: string;
  /** Human-readable limitation, e.g. "first frame only". */
  note?: string;
}

export interface ToolSpec {
  name: string;
  description: string;
  category: ToolCategory;
  parameters: Record<string, unknown>;
}

export interface ToolResult {
  ok: boolean;
  output: string;
  /** The user refused the call (rendered as "denied", not "failed"). */
  denied?: boolean;
}
