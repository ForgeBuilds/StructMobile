import { DEFAULT_SETTINGS, PROVIDERS } from "./providers";
import type { ChatSession, ProviderSettings } from "./types";
import { rustStateLoad, rustStateSave } from "./rust";

const SETTINGS_KEY = "struct-mobile.settings.v1";
const NOTES_KEY = "struct-mobile.notes.v1";
const SESSIONS_KEY = "struct-mobile.sessions.v1";
const ACTIVE_SESSION_KEY = "struct-mobile.active-session.v1";

/** localStorage is the synchronous cache; Rust owns the durable copy. */
function persist(key: string, value: string): void {
  localStorage.setItem(key, value);
  void rustStateSave(key, value);
}

/** Pull Rust-backed state into the synchronous localStorage cache at boot. */
export async function hydrateFromRust(): Promise<boolean> {
  let found = false;
  for (const key of [SETTINGS_KEY, NOTES_KEY, SESSIONS_KEY, ACTIVE_SESSION_KEY]) {
    const raw = await rustStateLoad(key);
    if (raw !== null) {
      localStorage.setItem(key, raw);
      found = true;
    }
  }
  return found;
}

export function loadSettings(): ProviderSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return DEFAULT_SETTINGS;
    const parsed = JSON.parse(raw) as Partial<ProviderSettings>;
    const merged = { ...DEFAULT_SETTINGS, ...parsed };
    // `gemini` was renamed to `google` when the preset list matched desktop.
    if (merged.providerId === "gemini") merged.providerId = "google";
    if (typeof merged.keyOptional !== "boolean") merged.keyOptional = false;
    if (!PROVIDERS.some((provider) => provider.id === merged.providerId)) {
      merged.providerId = DEFAULT_SETTINGS.providerId;
    }
    return merged;
  } catch {
    return DEFAULT_SETTINGS;
  }
}

export function saveSettings(settings: ProviderSettings): void {
  persist(SETTINGS_KEY, JSON.stringify(settings));
}

export interface Note {
  id: string;
  text: string;
  at: number;
}

export function loadNotes(): Note[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(NOTES_KEY) ?? "[]");
    return Array.isArray(parsed) ? (parsed as Note[]) : [];
  } catch {
    return [];
  }
}

export function addNote(text: string): Note {
  const note: Note = { id: `note_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`, text, at: Date.now() };
  persist(NOTES_KEY, JSON.stringify([note, ...loadNotes()].slice(0, 200)));
  return note;
}

export function clearNotes(): void {
  persist(NOTES_KEY, "[]");
}

export type MobileSession = ChatSession;

export function loadSessions(): MobileSession[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(SESSIONS_KEY) ?? "[]");
    return Array.isArray(parsed) ? (parsed as MobileSession[]) : [];
  } catch {
    return [];
  }
}

export function saveSessions(sessions: MobileSession[]): void {
  persist(SESSIONS_KEY, JSON.stringify(sessions));
}
