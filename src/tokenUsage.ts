/** Token usage recorded from provider responses (local to this device). */

export interface UsageEntry {
  at: number;
  input: number;
  output: number;
  model: string;
}

interface UsageStore {
  input: number;
  output: number;
  requests: number;
  recent: UsageEntry[];
}

const KEY = "struct-mobile.usage.v1";
const MAX_RECENT = 50;

function read(): UsageStore {
  try {
    const parsed = JSON.parse(localStorage.getItem(KEY) ?? "{}") as Partial<UsageStore>;
    return {
      input: Number(parsed.input) || 0,
      output: Number(parsed.output) || 0,
      requests: Number(parsed.requests) || 0,
      recent: Array.isArray(parsed.recent) ? parsed.recent : [],
    };
  } catch {
    return { input: 0, output: 0, requests: 0, recent: [] };
  }
}

function write(store: UsageStore): void {
  localStorage.setItem(KEY, JSON.stringify(store));
}

export function recordUsage(usage: { input: number; output: number; model?: string }): void {
  const input = Math.max(0, Math.round(usage.input));
  const output = Math.max(0, Math.round(usage.output));
  if (input + output === 0) return;
  const store = read();
  store.input += input;
  store.output += output;
  store.requests += 1;
  store.recent = [
    { at: Date.now(), input, output, model: usage.model ?? "" },
    ...store.recent,
  ].slice(0, MAX_RECENT);
  write(store);
}

export function getUsage(): UsageStore {
  return read();
}

export function todayUsage(): { input: number; output: number; requests: number } {
  const start = new Date();
  start.setHours(0, 0, 0, 0);
  const today = read().recent.filter((entry) => entry.at >= start.getTime());
  return {
    input: today.reduce((sum, entry) => sum + entry.input, 0),
    output: today.reduce((sum, entry) => sum + entry.output, 0),
    requests: today.length,
  };
}

export function resetUsage(): void {
  localStorage.removeItem(KEY);
}

/** Input/output per local day for the last 7 days (oldest first). */
export function last7Days(): Array<{ date: string; input: number; output: number }> {
  const dayKey = (date: Date) =>
    `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(
      date.getDate(),
    ).padStart(2, "0")}`;
  const byDay = new Map<string, { input: number; output: number }>();
  for (const entry of read().recent) {
    const key = dayKey(new Date(entry.at));
    const current = byDay.get(key) ?? { input: 0, output: 0 };
    current.input += entry.input;
    current.output += entry.output;
    byDay.set(key, current);
  }
  return Array.from({ length: 7 }, (_, index) => {
    const date = new Date();
    date.setDate(date.getDate() - (6 - index));
    const key = dayKey(date);
    return { date: key, ...(byDay.get(key) ?? { input: 0, output: 0 }) };
  });
}

export function formatTokens(value: number): string {
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`;
  if (value >= 1_000) return `${(value / 1_000).toFixed(1)}k`;
  return String(value);
}
