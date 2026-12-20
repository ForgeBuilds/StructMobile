import { addNote, loadNotes } from "../store";
import type { ToolResult, ToolSpec } from "../types";
import * as native from "./native";

const object = (properties: Record<string, unknown>, required: string[] = []) => ({
  type: "object",
  properties,
  required,
});

/** Tools the mobile agent can use. Everything device-related goes through the
 *  native layer (Tauri plugins) and asks the OS for permission. */
export const TOOL_SPECS: ToolSpec[] = [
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
];

export interface ToolContext {
  askUser: (question: string, options?: string[]) => Promise<string>;
}

const ok = (output: string): ToolResult => ({ ok: true, output });

/** Run one tool call, converting every failure into a tool result the model
 *  can read instead of crashing the agent loop. */
export async function executeTool(
  name: string,
  args: Record<string, unknown>,
  ctx: ToolContext,
): Promise<ToolResult> {
  try {
    switch (name) {
      case "device_info":
        return ok(native.deviceInfo());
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
      case "get_location":
        return ok(await native.getLocation());
      case "vibrate":
        return ok(native.vibrate(Number(args.durationMs ?? 60)));
      case "save_note": {
        const note = addNote(String(args.text ?? "").trim());
        return ok(`Saved note ${note.id}.`);
      }
      case "list_notes": {
        const notes = loadNotes();
        if (notes.length === 0) return ok("No notes saved yet.");
        return ok(
          notes
            .slice(0, 20)
            .map((note) => `- ${new Date(note.at).toLocaleString()}: ${note.text}`)
            .join("\n"),
        );
      }
      case "ask_user": {
        const options = Array.isArray(args.options)
          ? args.options.map(String)
          : undefined;
        return ok(await ctx.askUser(String(args.question ?? ""), options));
      }
      default:
        return { ok: false, output: `Unknown tool: ${name}` };
    }
  } catch (error) {
    return { ok: false, output: error instanceof Error ? error.message : String(error) };
  }
}
