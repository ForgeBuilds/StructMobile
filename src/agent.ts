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

const KEEP_TOOL_OUTPUTS = 4;
const TRIMMED_TOOL_CHARS = 600;
const KEEP_IMAGES = 2;

/** Shrink what gets resent every round: old tool output and old screenshots. */
function conserveHistory(history: ChatMessage[]): void {
  let toolsKept = 0;
  let imagesKept = 0;
  for (let index = history.length - 1; index >= 0; index -= 1) {
    const message = history[index];
    if (message.role === "tool") {
      toolsKept += 1;
      if (toolsKept > KEEP_TOOL_OUTPUTS && message.content.length > TRIMMED_TOOL_CHARS) {
        history[index] = {
          ...message,
          content: `${message.content.slice(0, TRIMMED_TOOL_CHARS)}\n… (older tool output trimmed to save tokens)`,
        };
      }
    }
    if (message.attachments?.some((a) => a.kind === "image" || a.kind === "video")) {
      imagesKept += 1;
      if (imagesKept > KEEP_IMAGES) {
        history[index] = {
          ...message,
          attachments: message.attachments.map((attachment) =>
            attachment.kind === "image" || attachment.kind === "video"
              ? { ...attachment, data: "" }
              : attachment,
          ),
        };
      }
    }
  }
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
  /** A different provider answered after the active one failed. */
  onFallback?: (settings: ProviderSettings) => void;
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
  /** Called only after a provider fails with no streamed text. */
  fallbacks?: () => Promise<ProviderSettings[]>;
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
    // Provider failover: try the active endpoint, then any configured
    // alternatives (account keys, a local model) when it fails before text.
    let candidates: ProviderSettings[] = [opts.settings];
    let fallbacksLoaded = false;
    let reply: Awaited<ReturnType<typeof streamChat>> | null = null;
    let lastError: unknown = null;
    for (let index = 0; index < candidates.length && !reply; index += 1) {
      const candidate = candidates[index];
      let gotText = false;
      try {
        conserveHistory(history);
        const result = await streamChat({
          settings: candidate,
          messages: history,
          tools: opts.tools,
          signal: opts.signal,
          onText: (delta) => {
            gotText = true;
            callbacks.onText(delta);
          },
        });
        if (index > 0) callbacks.onFallback?.(candidate);
        reply = result;
      } catch (error) {
        lastError = error;
        // Partial output: switching would duplicate or garble the reply.
        if (gotText) throw error;
        if (!fallbacksLoaded && opts.fallbacks) {
          fallbacksLoaded = true;
          try {
            candidates = candidates.concat(await opts.fallbacks());
          } catch {
            /* no alternatives available */
          }
        }
      }
    }
    if (!reply) throw lastError ?? new Error("No provider could answer.");
    const { content, toolCalls, usage } = reply;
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
