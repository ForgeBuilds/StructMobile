import { supabase } from "./supabase";
import { currentUserId } from "./cloudSync";
import type { UsageEntry } from "../tokenUsage";

/**
 * Token usage in the shared Supabase project. Rows are one per recorded reply,
 * keyed by the same id used locally, so devices merge without double counting.
 *
 * Requires the `token_usage` table from
 * `supabase/migrations/20261220_token_usage.sql`.
 */
export async function fetchCloudUsage(): Promise<UsageEntry[]> {
  const userId = await currentUserId();
  const sb = supabase();
  if (!userId || !sb) return [];
  const { data, error } = await sb
    .from("token_usage")
    .select("id, at, input, output, model")
    .eq("user_id", userId)
    .order("at", { ascending: false })
    .limit(2000);
  if (error || !data) return [];
  return (data as Array<Record<string, unknown>>).map((row) => ({
    id: String(row.id ?? ""),
    at: Date.parse(String(row.at ?? "")) || 0,
    input: Number(row.input) || 0,
    output: Number(row.output) || 0,
    model: String(row.model ?? ""),
  }));
}

export async function pushCloudUsage(entries: UsageEntry[]): Promise<void> {
  const userId = await currentUserId();
  const sb = supabase();
  if (!userId || !sb || entries.length === 0) return;
  const rows = entries.map((entry) => ({
    id: entry.id,
    user_id: userId,
    at: new Date(entry.at).toISOString(),
    input: Math.max(0, Math.round(entry.input)),
    output: Math.max(0, Math.round(entry.output)),
    model: entry.model,
  }));
  for (let i = 0; i < rows.length; i += 50) {
    // Missing table / RLS errors are ignored: local usage still works.
    await sb.from("token_usage").upsert(rows.slice(i, i + 50), { onConflict: "id" });
  }
}
