import { invoke, isTauri } from "@tauri-apps/api/core";

/** Token usage recorded from provider responses (synced per account entry). */

export interface UsageEntry {
  /** Stable id so the same entry can sync across devices without double-counting. */
  id: string;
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
const MAX_RECENT = 500;

function mirror(command: string, args: Record<string, unknown>): void {
  if (isTauri()) void invoke(command, args).catch(() => undefined);
}

const newId = () => `u_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

function read(): UsageStore {
  try {
    const parsed = JSON.parse(localStorage.getItem(KEY) ?? "{}") as Partial<UsageStore>;
    return {
      input: Number(parsed.input) || 0,
      output: Number(parsed.output) || 0,
      requests: Number(parsed.requests) || 0,
      // Entries written before ids existed still dedupe within one device.
      recent: Array.isArray(parsed.recent)
        ? parsed.recent.map((entry, index) => ({
            ...entry,
            id: String(entry?.id ?? `legacy_${entry?.at ?? 0}_${index}`),
          }))
        : [],
    };
  } catch {
    return { input: 0, output: 0, requests: 0, recent: [] };
  }
}

function write(store: UsageStore): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(store));
  } catch {
    /* quota: aggregates still live in memory for this session */
  }
}

export function recordUsage(usage: {
  input: number;
  output: number;
  model?: string;
}): UsageEntry | null {
  const input = Math.max(0, Math.round(usage.input));
  const output = Math.max(0, Math.round(usage.output));
  if (input + output === 0) return null;
  const store = read();
  const entry: UsageEntry = {
    id: newId(),
    at: Date.now(),
    input,
    output,
    model: usage.model ?? "",
  };
  store.input += input;
  store.output += output;
  store.requests += 1;
  store.recent = [entry, ...store.recent].slice(0, MAX_RECENT);
  write(store);
  mirror("usage_record", { entry });
  return entry;
}

/** Fold entries pulled from the cloud into the local store (id-deduped). */
export function mergeUsageEntries(entries: UsageEntry[]): void {
  const store = read();
  const known = new Set(store.recent.map((entry) => entry.id));
  const fresh = entries.filter((entry) => entry && entry.id && !known.has(entry.id));
  if (fresh.length === 0) return;
  for (const entry of fresh) {
    store.input += Math.max(0, Math.round(Number(entry.input) || 0));
    store.output += Math.max(0, Math.round(Number(entry.output) || 0));
  }
  store.requests += fresh.length;
  store.recent = [...fresh, ...store.recent]
    .sort((a, b) => b.at - a.at)
    .slice(0, MAX_RECENT);
  write(store);
  mirror("usage_merge", { entries: fresh });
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
  mirror("usage_reset", {});
}

/** Pull the Rust-owned usage store into the localStorage cache. */
export async function hydrateUsageFromRust(): Promise<void> {
  if (!isTauri()) return;
  try {
    const store = await invoke<UsageStore>("usage_get");
    if (store && Array.isArray(store.recent)) {
      localStorage.setItem(KEY, JSON.stringify(store));
    }
  } catch {
    /* keep the cache */
  }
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
