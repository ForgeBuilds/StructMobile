/**
 * Coerce any stored message content into display text.
 *
 * Cloud rows from the desktop app can hold strings, arrays of typed parts
 * (OpenAI/Anthropic/Gemini shapes) or plain objects. Anything unexpected must
 * still render as something readable instead of "[object Object]".
 */
export function contentToText(content: unknown): string {
  if (typeof content === "string") return content;
  if (content == null) return "";
  if (Array.isArray(content)) {
    const parts: string[] = [];
    for (const part of content) {
      if (typeof part === "string") {
        parts.push(part);
        continue;
      }
      if (!part || typeof part !== "object") continue;
      const record = part as Record<string, unknown>;
      if (typeof record.text === "string") {
        parts.push(record.text);
        continue;
      }
      if (record.type === "tool_use") {
        parts.push(`\n[tool: ${String(record.name ?? "tool")}]\n`);
        continue;
      }
      if (record.type === "tool_result") {
        parts.push(contentToText(record.content));
        continue;
      }
      if (record.type === "thinking") continue;
      if (record.type === "image_url" || record.type === "image") {
        parts.push("\n[image]\n");
        continue;
      }
      if (typeof record.type === "string") parts.push(`\n[${record.type}]\n`);
    }
    return parts.join("");
  }
  if (typeof content === "object") {
    const record = content as Record<string, unknown>;
    if (typeof record.text === "string") return record.text;
    if (typeof record.output === "string") return record.output;
    try {
      return `\`\`\`json\n${JSON.stringify(content, null, 2)}\n\`\`\``;
    } catch {
      return "";
    }
  }
  return String(content);
}
