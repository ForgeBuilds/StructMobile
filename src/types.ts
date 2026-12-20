/** Shared types for the mobile agent app. */

export type ProviderId = string;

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
  /** Assistant-native tool invocations. */
  toolCalls?: ToolCall[];
  /** Tool-result correlation id when role is "tool". */
  toolCallId?: string;
  toolName?: string;
  /** Tool result succeeded. */
  ok?: boolean;
  /** True while the assistant text is still streaming. */
  streaming?: boolean;
}

export interface ProviderSettings {
  providerId: string;
  baseUrl: string;
  model: string;
  apiKey: string;
  systemPrompt: string;
  temperature: number;
  /** Ask before every tool call (mobile OS actions are sensitive). */
  askBeforeTools: boolean;
}

export type ToolCategory = "device" | "communication" | "network" | "app";

export interface ToolSpec {
  name: string;
  description: string;
  category: ToolCategory;
  parameters: Record<string, unknown>;
}

export interface ToolResult {
  ok: boolean;
  output: string;
}
