import { DEFAULT_SETTINGS, PROVIDERS } from "./providers";
import type { ChatSession, ProviderSettings } from "./types";

const SETTINGS_KEY = "struct-mobile.settings.v1";
const NOTES_KEY = "struct-mobile.notes.v1";
const SESSIONS_KEY = "struct-mobile.sessions.v1";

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
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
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
  localStorage.setItem(NOTES_KEY, JSON.stringify([note, ...loadNotes()].slice(0, 200)));
  return note;
}

export function clearNotes(): void {
  localStorage.removeItem(NOTES_KEY);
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
  localStorage.setItem(SESSIONS_KEY, JSON.stringify(sessions));
}
