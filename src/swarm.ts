import { streamChat } from "./providers";
import { applyTokenOptimizations } from "./agent";
import { quickContextLimit } from "./contextLimits";
import { executeTool, TOOL_SPECS } from "./tools/registry";
import type { ChatMessage, ProviderSettings } from "./types";

/** A named, specialized sub-agent (Grokbot-style swarm member). */
export interface SwarmAgentSpec {
  name: string;
  specialty?: string;
  task: string;
}

export interface SwarmAgentStatus {
  name: string;
  specialty?: string;
  task: string;
  status: "queued" | "running" | "done" | "failed";
  tools: number;
  report?: string;
}

export interface SwarmResult {
  summary: string;
  agents: SwarmAgentStatus[];
}

const MAX_AGENTS = 6;
const MAX_CHILD_ROUNDS = 6;
const CONCURRENCY = 3;

const uid = (prefix: string) => `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;

/**
 * Run named sub-agents in parallel over the same provider and tool set.
 * The call is approved once by the user (the `spawn_agents` approval), so
 * children run their device tools without a second prompt each.
 */
export async function runSwarm(
  rawAgents: SwarmAgentSpec[],
  opts: {
    settings: ProviderSettings;
    signal: AbortSignal;
    onUpdate: (agents: SwarmAgentStatus[]) => void;
  },
): Promise<SwarmResult> {
  const specs = rawAgents
    .filter((agent) => agent && agent.task && agent.task.trim())
    .slice(0, MAX_AGENTS)
    .map((agent, index) => ({
      name: (agent.name || `agent ${index + 1}`).trim(),
      specialty: agent.specialty?.trim() || undefined,
      task: agent.task.trim(),
    }));

  const statuses: SwarmAgentStatus[] = specs.map((spec) => ({
    ...spec,
    status: "queued",
    tools: 0,
  }));
  const publish = () => opts.onUpdate(statuses.map((status) => ({ ...status })));

  const patch = (index: number, patchValue: Partial<SwarmAgentStatus>) => {
    statuses[index] = { ...statuses[index], ...patchValue };
    publish();
  };

  const childTools = TOOL_SPECS.filter((tool) => tool.name !== "spawn_agents");
  publish();

  const runOne = async (spec: SwarmAgentSpec, index: number): Promise<void> => {
    patch(index, { status: "running" });
    const history: ChatMessage[] = [
      {
        id: uid("sys"),
        role: "system",
        content: [
          `You are "${spec.name}", an independent sub-agent working as part of a parallel swarm inside Struct Mobile.`,
          spec.specialty
            ? `Your specialty is: ${spec.specialty}. Stay focused on it.`
            : "",
          "You share the user's device tools. Use them when they make the task easier, but never repeat a failed call.",
          "Be concise. Finish with a plain-text report: what you found or did, and anything the orchestrator must know.",
          "You cannot spawn other agents and you cannot ask the user questions.",
        ]
          .filter(Boolean)
          .join("\n"),
      },
      { id: uid("user"), role: "user", content: spec.task },
    ];

    let toolCount = 0;
    try {
      for (let round = 0; round < MAX_CHILD_ROUNDS; round += 1) {
        if (opts.signal.aborted) throw new Error("Stopped.");
        // Same local token pipeline as the main agent loop (conserve +
        // compact) — sub-agents resend their history every round too.
        applyTokenOptimizations(history, quickContextLimit(opts.settings).limit);
        const { content, toolCalls } = await streamChat({
          settings: opts.settings,
          messages: history,
          tools: childTools,
          signal: opts.signal,
          onText: () => undefined,
        });
        const assistant: ChatMessage = {
          id: uid("asst"),
          role: "assistant",
          content,
          toolCalls: toolCalls.length > 0 ? toolCalls : undefined,
        };
        history.push(assistant);
        if (toolCalls.length === 0) {
          patch(index, { status: "done", tools: toolCount, report: content.trim() });
          return;
        }
        for (const call of toolCalls) {
          toolCount += 1;
          patch(index, { tools: toolCount });
          const result = await executeTool(call.name, call.args, {
            askUser: async () => "Sub-agents cannot ask the user; make a reasonable choice and note it.",
          });
          history.push({
            id: uid("tool"),
            role: "tool",
            content: result.output,
            toolCallId: call.id,
            toolName: call.name,
          });
        }
      }
      patch(index, {
        status: "failed",
        tools: toolCount,
        report: "Reached the sub-agent round limit.",
      });
    } catch (error) {
      patch(index, {
        status: "failed",
        tools: toolCount,
        report: error instanceof Error ? error.message : String(error),
      });
    }
  };

  let cursor = 0;
  const worker = async () => {
    while (cursor < specs.length) {
      const index = cursor;
      cursor += 1;
      await runOne(specs[index], index);
    }
  };
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, specs.length) }, () => worker()));

  const summary = statuses
    .map((status) => {
      const header = `### ${status.name}${status.specialty ? ` (${status.specialty})` : ""} — ${
        status.status === "done" ? "completed" : "failed"
      }`;
      return `${header}\n${status.report || "(no report)"}`;
    })
    .join("\n\n");

  return {
    summary:
      specs.length === 0
        ? "No agents were spawned: every entry needs a task."
        : `Spawned ${specs.length} sub-agent(s); ${statuses.filter((s) => s.status === "done").length} completed.\n\n${summary}`,
    agents: statuses.map((status) => ({ ...status })),
  };
}
