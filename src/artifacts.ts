import { invoke, isTauri } from "@tauri-apps/api/core";

/** Create shareable files from chat (calendar invites, documents). */

function download(name: string, mime: string, content: string): void {
  const url = URL.createObjectURL(new Blob([content], { type: mime }));
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = name;
  anchor.click();
  URL.revokeObjectURL(url);
}

/** Share a generated file through the OS sheet, falling back to a download. */
export async function shareFile(name: string, mime: string, content: string): Promise<string> {
  const file = new File([content], name, { type: mime });
  if (typeof navigator.share === "function" && navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: name });
      return `Shared ${name}.`;
    } catch {
      // Cancelled or unsupported: fall through to a download.
    }
  }
  download(name, mime, content);
  return `Saved ${name} to downloads.`;
}

const pad = (value: number) => String(value).padStart(2, "0");

function icsDate(date: Date): string {
  return (
    `${date.getUTCFullYear()}${pad(date.getUTCMonth() + 1)}${pad(date.getUTCDate())}` +
    `T${pad(date.getUTCHours())}${pad(date.getUTCMinutes())}${pad(date.getUTCSeconds())}Z`
  );
}

function icsEscape(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/\n/g, "\\n").replace(/,/g, "\\,").replace(/;/g, "\\;");
}

/** Build and share a calendar invite (.ics). */
export async function createCalendarEvent(args: {
  title: string;
  start: string;
  minutes?: number;
  location?: string;
  description?: string;
}): Promise<string> {
  if (isTauri()) {
    const artifact = await invoke<{ name: string; mime: string; content: string }>(
      "build_calendar_event",
      { args },
    );
    return shareFile(artifact.name, artifact.mime, artifact.content);
  }
  const start = new Date(args.start);
  if (Number.isNaN(start.getTime())) {
    throw new Error("start must be an ISO date/time, e.g. 2026-12-24T18:00:00");
  }
  const end = new Date(start.getTime() + Math.max(5, args.minutes ?? 30) * 60_000);
  const uid = `struct-${Date.now()}@struct.mobile`;
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Struct Mobile//EN",
    "BEGIN:VEVENT",
    `UID:${uid}`,
    `DTSTAMP:${icsDate(new Date())}`,
    `DTSTART:${icsDate(start)}`,
    `DTEND:${icsDate(end)}`,
    `SUMMARY:${icsEscape(args.title || "Event")}`,
    args.location ? `LOCATION:${icsEscape(args.location)}` : "",
    args.description ? `DESCRIPTION:${icsEscape(args.description)}` : "",
    "END:VEVENT",
    "END:VCALENDAR",
  ].filter(Boolean);
  return shareFile("event.ics", "text/calendar", lines.join("\r\n"));
}

/** Share a Markdown or HTML document the agent wrote. */
export async function createDocument(args: {
  title: string;
  content: string;
  format?: "md" | "html";
}): Promise<string> {
  if (isTauri()) {
    const artifact = await invoke<{ name: string; mime: string; content: string }>(
      "build_document",
      { title: args.title, content: args.content, format: args.format ?? null },
    );
    return shareFile(artifact.name, artifact.mime, artifact.content);
  }
  const format = args.format === "html" ? "html" : "md";
  const safeTitle = (args.title || "struct-document").replace(/[^\w.-]+/g, "-").slice(0, 60);
  const body =
    format === "html"
      ? `<!doctype html><html><head><meta charset="utf-8"><title>${args.title}</title></head><body>${args.content}</body></html>`
      : args.content;
  return shareFile(`${safeTitle}.${format}`, format === "html" ? "text/html" : "text/markdown", body);
}
