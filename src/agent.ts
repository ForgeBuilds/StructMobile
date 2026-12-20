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
  /** Token usage for the round (provider-reported or estimated). */
  onUsage?: (usage: { input: number; output: number }) => void;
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
  /** name+args → how many times the model already asked for it this turn. */
  const repeats = new Map<string, number>();
  /** tool name → failed executions this turn (any arguments). */
  const failures = new Map<string, number>();

  for (let round = 0; round < maxRounds; round += 1) {
    const { content, toolCalls, usage } = await streamChat({
      settings: opts.settings,
      messages: history,
      tools: opts.tools,
      signal: opts.signal,
      onText: callbacks.onText,
    });
    if (usage) callbacks.onUsage?.(usage);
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

    const roundResults = new Map<string, ToolResult>();
    let blockedThisRound = 0;
    for (const call of toolCalls) {
      const signature = `${call.name}:${JSON.stringify(call.args)}`;
      const count = (repeats.get(signature) ?? 0) + 1;
      repeats.set(signature, count);
      const failedBefore = failures.get(call.name) ?? 0;
      callbacks.onToolStart(call);

      let result: ToolResult;
      if (roundResults.has(signature)) {
        // The model emitted the same call twice in one reply: run it once.
        result = roundResults.get(signature)!;
      } else if (count > 2) {
        blockedThisRound += 1;
        result = {
          ok: false,
          output: `This exact ${call.name} call already ran twice. Do not repeat it; try a different approach or answer with what you have.`,
        };
      } else if (failedBefore >= 3) {
        blockedThisRound += 1;
        result = {
          ok: false,
          output: `${call.name} has already failed 3 times this turn. Stop calling it and explain what is blocking you.`,
        };
      } else {
        const approved = await callbacks.requestApproval(call);
        result = approved
          ? await callbacks.executeTool(call)
          : {
              ok: false,
              denied: true,
              output:
                "The user denied this tool call. Do not retry it; explain and offer alternatives.",
            };
        roundResults.set(signature, result);
        if (!result.ok) failures.set(call.name, failedBefore + 1);
      }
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

    // Every call this round was a repeat or a failing tool: stop the turn
    // instead of letting the model spin.
    if (blockedThisRound > 0 && blockedThisRound === toolCalls.length) {
      const note: ChatMessage = {
        id: uid("asst"),
        role: "assistant",
        content:
          "I stopped because the same tool kept repeating. Tell me how you'd like to proceed differently.",
      };
      added.push(note);
      callbacks.onAssistantMessage(note);
      break;
    }
  }

  return added;
}
