import { supabase, isSupabaseConfigured } from "./supabase";
import type { ChatSession, ProviderSettings } from "../types";
import { toDesktopMessage, type CloudChatRow } from "../chatSync";

/**
 * Cloud account data shared with the Struct desktop app (same Supabase
 * project, same `user_settings` row shape). Only the settings row is synced
 * here for now; chats stay in the desktop app's `chats` table and are read by
 * the account activity graph.
 */

export interface CloudSettingsRow {
  provider: string;
  model: string;
  base_url: string;
  system_prompt: string;
  temperature: number;
  auto_approve_tools: boolean;
  updated_at: string;
}

/** Struct Mobile preset id → desktop ProviderId. */
const TO_DESKTOP: Record<string, string> = { gemini: "google" };
const FROM_DESKTOP: Record<string, string> = {};

export function toDesktopProvider(id: string): string {
  return TO_DESKTOP[id] ?? id;
}

export function fromDesktopProvider(id: string): string {
  return FROM_DESKTOP[id] ?? id;
}

export async function currentUserId(): Promise<string | null> {
  if (!isSupabaseConfigured) return null;
  const sb = supabase();
  if (!sb) return null;
  const { data } = await sb.auth.getSession();
  return data.session?.user?.id ?? null;
}

/** Read the same user_settings row the desktop app writes. */
export async function fetchCloudSettings(): Promise<CloudSettingsRow | null> {
  const userId = await currentUserId();
  const sb = supabase();
  if (!userId || !sb) return null;
  const { data, error } = await sb
    .from("user_settings")
    .select("provider, model, base_url, system_prompt, temperature, auto_approve_tools, updated_at")
    .eq("user_id", userId)
    .maybeSingle();
  if (error || !data) return null;
  return data as CloudSettingsRow;
}

/** Upsert the shared row (same columns as the desktop app). */
export async function pushCloudSettings(settings: ProviderSettings): Promise<boolean> {
  const userId = await currentUserId();
  const sb = supabase();
  if (!userId || !sb) return false;
  const { error } = await sb.from("user_settings").upsert(
    {
      user_id: userId,
      provider: toDesktopProvider(settings.providerId),
      model: settings.model,
      base_url: settings.baseUrl,
      system_prompt: settings.systemPrompt,
      temperature: settings.temperature,
      auto_approve_tools: !settings.askBeforeTools,
      updated_at: new Date().toISOString(),
    },
    { onConflict: "user_id" },
  );
  return !error;
}

/** Pull the user's synced chats (same rows the desktop app reads/writes). */
export async function fetchCloudChats(): Promise<CloudChatRow[]> {
  const userId = await currentUserId();
  const sb = supabase();
  if (!userId || !sb) return [];
  const { data, error } = await sb
    .from("chats")
    .select("id,title,messages,settings,created_at,updated_at")
    .eq("user_id", userId)
    .order("updated_at", { ascending: false })
    .limit(500);
  if (error || !data) return [];
  return data as CloudChatRow[];
}

/** Upsert chats into the shared table, translating messages to the desktop shape.
 *  Returns false when any batch failed so the caller can retry later. */
export async function pushCloudChats(sessions: ChatSession[]): Promise<boolean> {
  const userId = await currentUserId();
  const sb = supabase();
  if (!userId || !sb || sessions.length === 0) return true;
  const rows = sessions.slice(0, 500).map((session) => ({
    user_id: userId,
    id: session.id,
    title: session.title,
    messages: session.messages.map(toDesktopMessage),
    settings: session.settings
      ? { provider: session.settings.provider, model: session.settings.model }
      : null,
    created_at: new Date(session.createdAt ?? session.updatedAt).toISOString(),
    updated_at: new Date(session.updatedAt).toISOString(),
  }));
  for (let i = 0; i < rows.length; i += 20) {
    const { error } = await sb.from("chats").upsert(rows.slice(i, i + 20), { onConflict: "id" });
    if (error) return false;
  }
  return true;
}

/** Remove one synced chat (deleting a conversation on this device). */
export async function deleteCloudChat(id: string): Promise<void> {
  const userId = await currentUserId();
  const sb = supabase();
  if (!userId || !sb) return;
  await sb.from("chats").delete().eq("id", id).eq("user_id", userId);
}

/** The BYOK providers served by the `api-keys` edge function (mirrors desktop). */const BYOK_PROVIDERS = [
  "openai",
  "openrouter",
  "freellmapi",
  "groq",
  "nvidia",
  "deepseek",
  "mistral",
  "together",
  "fireworks",
  "cerebras",
  "perplexity",
  "xai",
  "deepinfra",
  "sambanova",
  "anthropic",
  "google",
  "custom",
] as const;

/**
 * Delete every cloud row for the signed-in user: chats, AI settings, encrypted
 * provider keys and plugin connections. Device data is untouched.
 */
export async function deleteAllCloudData(): Promise<void> {
  const userId = await currentUserId();
  const sb = supabase();
  if (!userId || !sb) throw new Error("Not signed in.");
  const [chats, settings] = await Promise.all([
    sb.from("chats").delete().eq("user_id", userId),
    sb.from("user_settings").delete().eq("user_id", userId),
  ]);
  const failure = chats.error ?? settings.error;
  if (failure) throw new Error(failure.message);
  await Promise.all(
    BYOK_PROVIDERS.map((provider) =>
      sb.functions
        .invoke("api-keys", { method: "DELETE", headers: { "x-neo-provider": provider } })
        .catch(() => undefined),
    ),
  );
  await sb.functions.invoke("plugin-data", { method: "DELETE" }).catch(() => undefined);
}
