import { streamChat } from "./providers";
import type {
  ChatMessage,
  ProviderSettings,
  ToolCall,
  ToolResult,
  ToolSpec,
} from "./types";

export function uid(prefix = "msg"): string {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

export interface AgentCallbacks {
  /** Streaming text delta for the assistant bubble. */
  onText: (delta: string) => void;
  /** The round's assistant message is complete (text + tool calls). */
  onAssistantMessage: (message: ChatMessage) => void;
  onToolStart: (call: ToolCall) => void;
  onToolEnd: (call: ToolCall, result: ToolResult) => void;
  /** Resolve true to run the tool, false to deny it. */
  requestApproval: (call: ToolCall) => Promise<boolean>;
  executeTool: (call: ToolCall) => Promise<ToolResult>;
}

/**
 * One agent turn: stream a reply, run any requested tools, feed the results
 * back, and repeat until the model answers without tool calls (or hits the
 * round cap).
 */
export async function runAgent(opts: {
  settings: ProviderSettings;
  history: ChatMessage[];
  tools: ToolSpec[];
  signal: AbortSignal;
  callbacks: AgentCallbacks;
  maxRounds?: number;
}): Promise<ChatMessage[]> {
  const { callbacks } = opts;
  const history = [...opts.history];
  const added: ChatMessage[] = [];
  const maxRounds = Math.max(1, Math.min(12, opts.maxRounds ?? 8));

  for (let round = 0; round < maxRounds; round += 1) {
    const { content, toolCalls } = await streamChat({
      settings: opts.settings,
      messages: history,
      tools: opts.tools,
      signal: opts.signal,
      onText: callbacks.onText,
    });
    const assistant: ChatMessage = {
      id: uid("asst"),
      role: "assistant",
      content,
      toolCalls: toolCalls.length > 0 ? toolCalls : undefined,
    };
    history.push(assistant);
    added.push(assistant);
    callbacks.onAssistantMessage(assistant);

    if (toolCalls.length === 0) break;

    for (const call of toolCalls) {
      callbacks.onToolStart(call);
      const approved = await callbacks.requestApproval(call);
      const result: ToolResult = approved
        ? await callbacks.executeTool(call)
        : { ok: false, output: "The user denied this tool call. Do not retry it; explain and offer alternatives." };
      callbacks.onToolEnd(call, result);
      const toolMessage: ChatMessage = {
        id: uid("tool"),
        role: "tool",
        content: result.output,
        toolCallId: call.id,
        toolName: call.name,
        ok: result.ok,
      };
      history.push(toolMessage);
      added.push(toolMessage);
    }
  }

  return added;
}
