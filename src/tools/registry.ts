import { addNoteAsync, loadNotesAsync } from "../store";
import type { ToolResult, ToolSpec } from "../types";
import * as native from "./native";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { GITHUB_TOOL_SPECS, executeGitHubTool, isGitHubTool } from "../plugins";
import { addReminderAsync, cancelReminderAsync, loadRemindersAsync } from "../reminders";
import { rustDeviceInfo } from "../rust";
import { forgetFactAsync, loadFactsAsync, rememberFactAsync } from "../memory";
import { createCalendarEvent, createDocument } from "../artifacts";
import { connectorRequest } from "../connectors";
import type { SwarmAgentSpec } from "../swarm";

const object = (properties: Record<string, unknown>, required: string[] = []) => ({
  type: "object",
  properties,
  required,
});

/** Tools the mobile agent can use. Everything device-related goes through the
 *  native layer (Tauri plugins) and asks the OS for permission. */
const BASE_TOOL_SPECS: ToolSpec[] = [
  {
    name: "device_info",
    category: "device",
    description:
      "Get the current device, screen, language, timezone, network and touch capabilities. Use it when the user's context matters.",
    parameters: object({}),
  },
  {
    name: "get_time",
    category: "device",
    description: "Get the current local date and time.",
    parameters: object({}),
  },
  {
    name: "read_clipboard",
    category: "device",
    description: "Read the text currently on the clipboard (asks the OS for permission if needed).",
    parameters: object({}),
  },
  {
    name: "write_clipboard",
    category: "device",
    description: "Put text on the clipboard so the user can paste it elsewhere.",
    parameters: object({ text: { type: "string", description: "Text to copy." } }, ["text"]),
  },
  {
    name: "send_notification",
    category: "communication",
    description: "Send a local notification to the user's device.",
    parameters: object(
      {
        title: { type: "string", description: "Notification title." },
        body: { type: "string", description: "Notification body." },
      },
      ["title", "body"],
    ),
  },
  {
    name: "share_text",
    category: "communication",
    description: "Open the native share sheet for a piece of text (falls back to copying it).",
    parameters: object(
      {
        text: { type: "string", description: "Text to share." },
        title: { type: "string", description: "Optional title for the share sheet." },
      },
      ["text"],
    ),
  },
  {
    name: "open_url",
    category: "network",
    description: "Open an http(s) link in the device browser.",
    parameters: object({ url: { type: "string", description: "URL to open." } }, ["url"]),
  },
  {
    name: "web_search",
    category: "network",
    description:
      "Search the web and return numbered results with source URLs/citations. Native/Tauri builds use Rust.",
    parameters: object({
      query: { type: "string", description: "Search query." },
      maxResults: { type: "number", description: "Maximum results (1-20, default 10)." },
    }, ["query"]),
  },
  {
    name: "get_location",
    category: "device",
    description: "Get the user's approximate location (asks for location permission).",
    parameters: object({}),
  },
  {
    name: "vibrate",
    category: "device",
    description: "Short haptic feedback / vibration.",
    parameters: object(
      { durationMs: { type: "number", description: "Duration in milliseconds (20-1000)." } },
      ["durationMs"],
    ),
  },
  {
    name: "save_note",
    category: "app",
    description: "Save a short note or reminder on this device.",
    parameters: object({ text: { type: "string", description: "Note content." } }, ["text"]),
  },
  {
    name: "list_notes",
    category: "app",
    description: "List the notes saved on this device, newest first.",
    parameters: object({}),
  },
  {
    name: "search_notes",
    category: "app",
    description: "Search saved notes by text and return matching notes.",
    parameters: object({ query: { type: "string", description: "Text to search for." } }, ["query"]),
  },
  {
    name: "device_status",
    category: "device",
    description: "Get online/network, battery, and timezone status where the platform exposes it.",
    parameters: object({}),
  },
  {
    name: "open_maps",
    category: "network",
    description: "Open a map search or coordinates in the device maps/browser handler.",
    parameters: object({
      query: { type: "string", description: "Place or address to search." },
      latitude: { type: "number", description: "Optional latitude." },
      longitude: { type: "number", description: "Optional longitude." },
    }),
  },
  {
    name: "convert_units",
    category: "app",
    description: "Convert a numeric value between common units.",
    parameters: object({
      value: { type: "number" },
      from: { type: "string", description: "Source unit, for example km, mi, kg, lb, C, F." },
      to: { type: "string", description: "Target unit." },
    }, ["value", "from", "to"]),
  },
  {
    name: "calculate",
    category: "app",
    description: "Safely evaluate a basic arithmetic expression with +, -, *, /, parentheses, and decimals.",
    parameters: object({ expression: { type: "string" } }, ["expression"]),
  },
  {
    name: "generate_uuid",
    category: "app",
    description: "Generate a random UUID.",
    parameters: object({}),
  },
  {
    name: "ask_user",
    category: "app",
    description:
      "Ask the user a question when a choice or missing detail blocks the task. Optionally offer quick options.",
    parameters: object(
      {
        question: { type: "string", description: "The question to ask." },
        options: {
          type: "array",
          items: { type: "string" },
          description: "Optional quick-reply options.",
        },
      },
      ["question"],
    ),
  },
  {
    name: "spawn_agents",
    category: "swarm",
    description:
      "Delegate to named sub-agents. Use it ONLY when the work is genuinely parallel/decomposable (independent research, separate files or analyses) or when the user explicitly asks for multiple agents/a swarm. For a single small task, do it yourself. Requires at least 2 agents.",
    parameters: object(
      {
        agents: {
          type: "array",
          items: {
            type: "object",
            properties: {
              name: { type: "string", description: 'Short agent name, e.g. "Meeting Scout".' },
              specialty: { type: "string", description: "What this agent focuses on." },
              task: { type: "string", description: "Self-contained instruction for the agent." },
            },
            required: ["name", "task"],
          },
          description: "1-6 agents to run in parallel.",
        },
      },
      ["agents"],
    ),
  },
  {
    name: "set_reminder",
    category: "app",
    description:
      "Set a reminder; the app notifies the user when it is due (while the app is running).",
    parameters: object(
      {
        text: { type: "string", description: "What to remind the user about." },
        minutes: { type: "number", description: "Minutes from now (1 minute to 30 days)." },
      },
      ["text", "minutes"],
    ),
  },
  {
    name: "list_reminders",
    category: "app",
    description: "List pending reminders on this device.",
    parameters: object({}),
  },
  {
    name: "cancel_reminder",
    category: "app",
    description: "Cancel a pending reminder by id.",
    parameters: object({ id: { type: "string" } }, ["id"]),
  },
  {
    name: "compose_email",
    category: "communication",
    description:
      "Open the device mail app with a pre-filled email (meeting invites, follow-ups, …).",
    parameters: object(
      {
        to: { type: "string", description: "Recipient address (optional)." },
        subject: { type: "string" },
        body: { type: "string" },
      },
      ["subject"],
    ),
  },
  {
    name: "remember_fact",
    category: "app",
    description:
      "Remember a durable fact about the user (name, preferences, projects). It is injected into later chats.",
    parameters: object({ fact: { type: "string" } }, ["fact"]),
  },
  {
    name: "recall_facts",
    category: "app",
    description: "Search the facts you remembered about the user.",
    parameters: object({ query: { type: "string", description: "Optional filter text." } }),
  },
  {
    name: "forget_fact",
    category: "app",
    description: "Delete a remembered fact by id.",
    parameters: object({ id: { type: "string" } }, ["id"]),
  },
  {
    name: "create_calendar_event",
    category: "app",
    description:
      "Create a calendar invite (.ics) and open the share sheet so the user can add it to their calendar.",
    parameters: object(
      {
        title: { type: "string" },
        start: { type: "string", description: "ISO date/time, e.g. 2026-12-24T18:00:00" },
        minutes: { type: "number", description: "Duration in minutes (default 30)." },
        location: { type: "string" },
        description: { type: "string" },
      },
      ["title", "start"],
    ),
  },
  {
    name: "create_document",
    category: "app",
    description:
      "Write a document (Markdown or HTML) and share it with the user as a file.",
    parameters: object(
      {
        title: { type: "string" },
        content: { type: "string" },
        format: { type: "string", enum: ["md", "html"] },
      },
      ["title", "content"],
    ),
  },
  {
    name: "call_phone",
    category: "communication",
    description: "Open the phone dialer with a number.",
    parameters: object({ number: { type: "string" } }, ["number"]),
  },
  {
    name: "send_sms",
    category: "communication",
    description: "Open the SMS app with a recipient and optional prefilled body.",
    parameters: object(
      { number: { type: "string" }, body: { type: "string" } },
      ["number"],
    ),
  },
  {
    name: "connector_request",
    category: "network",
    description:
      "Call a connected OAuth service's API. Use the connector id/name from Settings → Plugins, a path (e.g. /v1/messages) and optional method/body.",
    parameters: object(
      {
        connector: { type: "string", description: "Connector id or name." },
        path: { type: "string", description: "Path on the service's API base, or a full URL." },
        method: { type: "string", enum: ["GET", "POST", "PUT", "PATCH", "DELETE"] },
        body: { type: "string", description: "JSON body for writes." },
      },
      ["connector", "path"],
    ),
  },
  {
    name: "google_calendar_list",
    category: "network",
    description: "List upcoming events from a connected Google Workspace connector.",
    parameters: object({
      connector: { type: "string", description: "Connector name (default: Google Workspace)." },
      maxResults: { type: "number", description: "Maximum events to return (default 10)." },
    }),
  },
  {
    name: "gmail_search",
    category: "network",
    description: "Search Gmail messages through a connected Google Workspace connector.",
    parameters: object({
      connector: { type: "string", description: "Connector name (default: Google Workspace)." },
      query: { type: "string", description: "Gmail search query." },
      maxResults: { type: "number", description: "Maximum messages (default 10)." },
    }, ["query"]),
  },
  {
    name: "slack_search",
    category: "network",
    description: "Search Slack messages through a connected Slack connector.",
    parameters: object({
      connector: { type: "string", description: "Connector name (default: Slack)." },
      query: { type: "string", description: "Slack search query." },
    }, ["query"]),
  },
  {
    name: "slack_send",
    category: "network",
    description: "Send a message with a connected Slack connector.",
    parameters: object({
      connector: { type: "string", description: "Connector name (default: Slack)." },
      channel: { type: "string", description: "Channel ID or name." },
      text: { type: "string", description: "Message text." },
    }, ["channel", "text"]),
  },
  {
    name: "notion_search",
    category: "network",
    description: "Search accessible Notion pages/databases through a connected Notion connector.",
    parameters: object({
      connector: { type: "string", description: "Connector name (default: Notion)." },
      query: { type: "string", description: "Search text." },
    }),
  },
  {
    name: "linear_issues",
    category: "network",
    description: "List issues from Linear through a connected Linear connector.",
    parameters: object({
      connector: { type: "string", description: "Connector name (default: Linear)." },
      query: { type: "string", description: "Optional issue title/text filter." },
      limit: { type: "number", description: "Maximum issues (default 10)." },
    }),
  },
];

/** Built-in device tools plus the connected-service plugins. */
export const TOOL_SPECS: ToolSpec[] = [...BASE_TOOL_SPECS, ...GITHUB_TOOL_SPECS];

export interface ToolContext {
  askUser: (question: string, options?: string[]) => Promise<string>;
  /** Run a named-agent swarm. Injected by the host so it can own the UI. */
  runSwarm?: (agents: SwarmAgentSpec[]) => Promise<string>;
}

const ok = (output: string): ToolResult => ({ ok: true, output });

function calculateExpression(expression: string): number {
  let index = 0;
  const peek = () => expression[index] ?? "";
  const skip = () => {
    while (/\s/.test(peek())) index += 1;
  };
  const number = (): number => {
    skip();
    const match = expression.slice(index).match(/^(?:\d+(?:\.\d*)?|\.\d+)/);
    if (!match) throw new Error("Expected a number.");
    index += match[0].length;
    return Number(match[0]);
  };
  const factor = (): number => {
    skip();
    if (peek() === "+") {
      index += 1;
      return factor();
    }
    if (peek() === "-") {
      index += 1;
      return -factor();
    }
    if (peek() === "(") {
      index += 1;
      const value = sum();
      skip();
      if (peek() !== ")") throw new Error("Missing closing parenthesis.");
      index += 1;
      return value;
    }
    return number();
  };
  const term = (): number => {
    let value = factor();
    while (true) {
      skip();
      if (peek() === "*") {
        index += 1;
        value *= factor();
      } else if (peek() === "/") {
        index += 1;
        const divisor = factor();
        if (divisor === 0) throw new Error("Division by zero.");
        value /= divisor;
      } else return value;
    }
  };
  const sum = (): number => {
    let value = term();
    while (true) {
      skip();
      if (peek() === "+") {
        index += 1;
        value += term();
      } else if (peek() === "-") {
        index += 1;
        value -= term();
      } else return value;
    }
  };
  const result = sum();
  skip();
  if (index !== expression.length) throw new Error(`Unexpected "${peek()}".`);
  return result;
}

function convertUnits(value: number, fromRaw: string, toRaw: string): number {
  const from = fromRaw.toLowerCase();
  const to = toRaw.toLowerCase();
  const linear: Record<string, number> = {
    m: 1, km: 1000, cm: 0.01, mm: 0.001, mi: 1609.344, yd: 0.9144, ft: 0.3048, in: 0.0254,
    g: 1, kg: 1000, mg: 0.001, lb: 453.59237, oz: 28.349523125,
    s: 1, ms: 0.001, min: 60, h: 3600,
  };
  if (from in linear && to in linear) {
    const fromLengths = ["m", "km", "cm", "mm", "mi", "yd", "ft", "in"];
    const fromWeights = ["g", "kg", "mg", "lb", "oz"];
    const fromTimes = ["s", "ms", "min", "h"];
    const compatible =
      (fromLengths.includes(from) && fromLengths.includes(to)) ||
      (fromWeights.includes(from) && fromWeights.includes(to)) ||
      (fromTimes.includes(from) && fromTimes.includes(to));
    if (!compatible) throw new Error("Those units measure different quantities.");
    return value * linear[from] / linear[to];
  }
  if (from === "c" && to === "f") return value * 9 / 5 + 32;
  if (from === "f" && to === "c") return (value - 32) * 5 / 9;
  if (from === "c" && to === "k") return value + 273.15;
  if (from === "k" && to === "c") return value - 273.15;
  if (from === "f" && to === "k") return (value - 32) * 5 / 9 + 273.15;
  if (from === "k" && to === "f") return (value - 273.15) * 9 / 5 + 32;
  if (from === to) return value;
  throw new Error(`Unsupported conversion: ${fromRaw} to ${toRaw}.`);
}

/** Run one tool call, converting every failure into a tool result the model
 *  can read instead of crashing the agent loop. */
export async function executeTool(
  name: string,
  args: Record<string, unknown>,
  ctx: ToolContext,
): Promise<ToolResult> {
  try {
    switch (name) {
      case "device_info": {
        const rust = await rustDeviceInfo();
        return ok(
          native.deviceInfo() +
            (rust
              ? `\nNative runtime: ${rust.os}/${rust.arch} · ${rust.cpuCount} cores · ${
                  rust.memoryBytes
                    ? `${(rust.memoryBytes / 1e9).toFixed(1)} GB RAM`
                    : "RAM unknown"
                }`
              : ""),
        );
      }
      case "get_time":
        return ok(new Date().toString());
      case "read_clipboard":
        return ok(await native.readClipboard());
      case "write_clipboard":
        return ok(await native.copyToClipboard(String(args.text ?? "")));
      case "send_notification":
        return ok(await native.notify(String(args.title ?? "Struct"), String(args.body ?? "")));
      case "share_text":
        return ok(
          await native.shareText(
            String(args.text ?? ""),
            args.title === undefined ? undefined : String(args.title),
          ),
        );
      case "open_url":
        return ok(await native.openExternal(String(args.url ?? "")));
      case "web_search":
        if (!isTauri()) {
          return {
            ok: false,
            output: "Rust web search is available in the native APK/Tauri build. Browser preview is not a Rust runtime.",
          };
        }
        return ok(await invoke<string>("web_search", {
          query: String(args.query ?? ""),
          maxResults: args.maxResults === undefined ? null : Math.max(1, Math.min(20, Number(args.maxResults))),
        }));
      case "get_location":
        return ok(await native.getLocation());
      case "vibrate":
        return ok(native.vibrate(Number(args.durationMs ?? 60)));
      case "save_note": {
        const note = await addNoteAsync(String(args.text ?? "").trim());
        return ok(`Saved note ${note.id}.`);
      }
      case "list_notes": {
        const notes = await loadNotesAsync();
        if (notes.length === 0) return ok("No notes saved yet.");
        return ok(
          notes
            .slice(0, 20)
            .map((note) => `- ${new Date(note.at).toLocaleString()}: ${note.text}`)
            .join("\n"),
        );
      }
      case "search_notes": {
        const query = String(args.query ?? "").trim().toLowerCase();
        if (!query) return { ok: false, output: "A search query is required." };
        const notes = (await loadNotesAsync()).filter((note) =>
          note.text.toLowerCase().includes(query),
        );
        return ok(
          notes.length === 0
            ? "No matching notes."
            : notes
            .slice(0, 20)
            .map((note) => `- ${note.id} · ${new Date(note.at).toLocaleString()}: ${note.text}`)
            .join("\n"),
        );
      }
      case "device_status":
        return ok(await native.deviceStatus());
      case "open_maps": {
        const latitude = args.latitude;
        const longitude = args.longitude;
        const query = String(args.query ?? "").trim();
        const url =
          latitude !== undefined && longitude !== undefined
            ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${String(latitude)},${String(longitude)}`)}`
            : query
              ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}`
              : "";
        if (!url) return { ok: false, output: "Provide a place/query or latitude and longitude." };
        return ok(await native.openExternal(url));
      }
      case "convert_units": {
        const value = Number(args.value);
        if (!Number.isFinite(value)) return { ok: false, output: "A numeric value is required." };
        const converted = convertUnits(value, String(args.from ?? ""), String(args.to ?? ""));
        return ok(`${value} ${String(args.from)} = ${Number(converted.toPrecision(12))} ${String(args.to)}`);
      }
      case "calculate":
        return ok(String(calculateExpression(String(args.expression ?? "").trim())));
      case "generate_uuid":
        return ok(crypto.randomUUID());
      case "ask_user": {
        const options = Array.isArray(args.options)
          ? args.options.map(String)
          : undefined;
        return ok(await ctx.askUser(String(args.question ?? ""), options));
      }
      case "spawn_agents": {
        if (!ctx.runSwarm) return { ok: false, output: "Swarms are not available here." };
        const raw = Array.isArray(args.agents) ? args.agents : [];
        const agents: SwarmAgentSpec[] = raw
          .map((entry, index) => {
            const value = (entry ?? {}) as Record<string, unknown>;
            return {
              name: String(value.name ?? `agent ${index + 1}`).trim(),
              specialty: value.specialty ? String(value.specialty) : undefined,
              task: String(value.task ?? "").trim(),
            };
          })
          .filter((agent) => agent.task);
        if (agents.length < 2) {
          return {
            ok: false,
            output:
              "A swarm needs at least 2 agents. This task is not parallel enough to delegate — do it yourself.",
          };
        }
        return ok(await ctx.runSwarm(agents));
      }
      case "set_reminder": {
        const reminder = await addReminderAsync(String(args.text ?? ""), Number(args.minutes ?? 0));
        return ok(
          `Reminder ${reminder.id} set for ${new Date(reminder.dueAt).toLocaleString()}: ${reminder.text}`,
        );
      }
      case "list_reminders": {
        const pending = (await loadRemindersAsync()).filter((reminder) => !reminder.fired);
        return ok(
          pending.length === 0
            ? "No pending reminders."
            : pending
                .map(
                  (reminder) =>
                    `- ${reminder.id} · ${new Date(reminder.dueAt).toLocaleString()}: ${reminder.text}`,
                )
                .join("\n"),
        );
      }
      case "cancel_reminder":
        return ok(
          await cancelReminderAsync(String(args.id ?? ""))
            ? "Reminder cancelled."
            : "No reminder with that id.",
        );
      case "compose_email": {
        const to = String(args.to ?? "").trim();
        const subject = String(args.subject ?? "");
        const body = String(args.body ?? "");
        const url = `mailto:${encodeURIComponent(to)}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
        return ok(await native.openExternal(url));
      }
      case "remember_fact": {
        const fact = await rememberFactAsync(String(args.fact ?? ""));
        return ok(`Remembered (${fact.id}): ${fact.text}`);
      }
      case "recall_facts": {
        const query = String(args.query ?? "").trim().toLowerCase();
        const facts = (await loadFactsAsync()).filter(
          (fact) => !query || fact.text.toLowerCase().includes(query),
        );
        return ok(
          facts.length > 0
            ? facts.map((fact) => `- ${fact.id}: ${fact.text}`).join("\n")
            : "No matching memories.",
        );
      }
      case "forget_fact":
        return ok(
          await forgetFactAsync(String(args.id ?? ""))
            ? "Memory removed."
            : "No memory with that id.",
        );
      case "create_calendar_event":
        return ok(
          await createCalendarEvent({
            title: String(args.title ?? ""),
            start: String(args.start ?? ""),
            minutes: args.minutes === undefined ? undefined : Number(args.minutes),
            location: args.location === undefined ? undefined : String(args.location),
            description:
              args.description === undefined ? undefined : String(args.description),
          }),
        );
      case "create_document":
        return ok(
          await createDocument({
            title: String(args.title ?? ""),
            content: String(args.content ?? ""),
            format: args.format === "html" ? "html" : "md",
          }),
        );
      case "call_phone": {
        const number = String(args.number ?? "").replace(/[^\d+]/g, "");
        if (!number) return { ok: false, output: "A phone number is required." };
        return ok(await native.openExternal(`tel:${number}`));
      }
      case "send_sms": {
        const number = String(args.number ?? "").replace(/[^\d+]/g, "");
        if (!number) return { ok: false, output: "A phone number is required." };
        const body = String(args.body ?? "");
        return ok(
          await native.openExternal(`sms:${number}${body ? `?body=${encodeURIComponent(body)}` : ""}`),
        );
      }
      case "connector_request":
        return ok(
          await connectorRequest(String(args.connector ?? ""), String(args.path ?? ""), {
            method: args.method ? String(args.method) : undefined,
            body: args.body ? String(args.body) : undefined,
          }),
        );
      case "google_calendar_list": {
        const connector = String(args.connector ?? "Google Workspace");
        const maxResults = Math.max(1, Math.min(50, Number(args.maxResults ?? 10) || 10));
        return ok(await connectorRequest(
          connector,
          `/calendar/v3/calendars/primary/events?maxResults=${maxResults}&singleEvents=true&orderBy=startTime&timeMin=${encodeURIComponent(new Date().toISOString())}`,
        ));
      }
      case "gmail_search": {
        const query = String(args.query ?? "").trim();
        if (!query) return { ok: false, output: "A Gmail search query is required." };
        const maxResults = Math.max(1, Math.min(50, Number(args.maxResults ?? 10) || 10));
        return ok(await connectorRequest(
          String(args.connector ?? "Google Workspace"),
          `/gmail/v1/users/me/messages?q=${encodeURIComponent(query)}&maxResults=${maxResults}`,
        ));
      }
      case "slack_search":
        return ok(await connectorRequest(
          String(args.connector ?? "Slack"),
          `/search.messages?query=${encodeURIComponent(String(args.query ?? "").trim())}`,
        ));
      case "slack_send": {
        const channel = String(args.channel ?? "").trim();
        const text = String(args.text ?? "").trim();
        if (!channel || !text) return { ok: false, output: "Slack channel and text are required." };
        return ok(await connectorRequest(
          String(args.connector ?? "Slack"),
          "/chat.postMessage",
          { method: "POST", body: JSON.stringify({ channel, text }) },
        ));
      }
      case "notion_search": {
        return ok(await connectorRequest(
          String(args.connector ?? "Notion"),
          "/search",
          {
            method: "POST",
            body: JSON.stringify({ query: String(args.query ?? ""), page_size: 20 }),
            headers: { "Notion-Version": "2022-06-28" },
          },
        ));
      }
      case "linear_issues": {
        const limit = Math.max(1, Math.min(50, Number(args.limit ?? 10) || 10));
        const filter = String(args.query ?? "").trim();
        const query = filter
          ? `query Issues($filter: IssueFilter, $limit: Int!) { issues(filter: $filter, first: $limit) { nodes { identifier title url } } }`
          : `query Issues($limit: Int!) { issues(first: $limit) { nodes { identifier title url } } }`;
        const variables = filter
          ? { limit, filter: { searchableText: { containsIgnoreCase: filter } } }
          : { limit };
        return ok(await connectorRequest(
          String(args.connector ?? "Linear"),
          "/graphql",
          { method: "POST", body: JSON.stringify({ query, variables }) },
        ));
      }
      default:
        if (isGitHubTool(name)) return executeGitHubTool(name, args);
        return { ok: false, output: `Unknown tool: ${name}` };
    }
  } catch (error) {
    return { ok: false, output: error instanceof Error ? error.message : String(error) };
  }
}
