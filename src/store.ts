import { invoke, isTauri } from "@tauri-apps/api/core";
import { DEFAULT_SETTINGS, PROVIDERS } from "./providers";
import type { ChatSession, ProviderSettings } from "./types";
import { contentToText } from "./messageText";
import { rustStateLoad, rustStateSave } from "./rust";

const SETTINGS_KEY = "struct-mobile.settings.v1";
const NOTES_KEY = "struct-mobile.notes.v1";
const SESSIONS_KEY = "struct-mobile.sessions.v1";
const ACTIVE_SESSION_KEY = "struct-mobile.active-session.v1";

/** localStorage is the synchronous cache; Rust owns the durable copy. */
function persist(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* quota exceeded: Rust still gets the durable copy */
  }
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

/** When signed in, provider keys live in the account, never on disk. */
let accountKeyMode = false;
export function setAccountKeyMode(value: boolean): void {
  accountKeyMode = value;
}

export function saveSettings(settings: ProviderSettings): void {
  // Never persist an account-managed key in local storage.
  persist(
    SETTINGS_KEY,
    JSON.stringify(accountKeyMode ? { ...settings, apiKey: "" } : settings),
  );
  try {
    localStorage.setItem("struct-mobile.settings-updated.v1", new Date().toISOString());
  } catch {
    /* storage unavailable */
  }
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
    if (!Array.isArray(parsed)) return [];
    return (parsed as MobileSession[]).map((session) => ({
      ...session,
      messages: Array.isArray(session.messages)
        ? session.messages.map((message) => ({
            ...message,
            content: contentToText(message.content as unknown),
            streaming: false,
          }))
        : [],
    }));
  } catch {
    // Keep the unreadable payload instead of losing it on the next save.
    try {
      const raw = localStorage.getItem(SESSIONS_KEY);
      if (raw) localStorage.setItem(`${SESSIONS_KEY}.corrupt.${Date.now()}`, raw);
    } catch {
      /* storage unavailable */
    }
    return [];
  }
}

export function saveSessions(sessions: MobileSession[]): void {
  // A bug that empties state must never wipe the user's history.
  if (sessions.length === 0) {
    try {
      const parsed = JSON.parse(localStorage.getItem(SESSIONS_KEY) ?? "[]");
      if (Array.isArray(parsed) && parsed.length > 0) return;
    } catch {
      /* unreadable existing data: the load path already backed it up */
    }
  }
  persist(SESSIONS_KEY, JSON.stringify(sessions));
}

export function loadActiveSessionId(): string | null {
  try {
    return localStorage.getItem(ACTIVE_SESSION_KEY);
  } catch {
    return null;
  }
}

export function saveActiveSessionId(id: string | null): void {
  persist(ACTIVE_SESSION_KEY, id ?? "");
}

/* ── Rust-backed variants (Tauri shell) ───────────────────────────────── */

export async function loadNotesAsync(): Promise<Note[]> {
  if (!isTauri()) return loadNotes();
  try {
    const notes = await invoke<Note[]>("notes_list");
    if (Array.isArray(notes)) return notes;
  } catch {
    /* fall back to the cache */
  }
  return loadNotes();
}

export async function addNoteAsync(text: string): Promise<Note> {
  if (!isTauri()) return addNote(text);
  const note = await invoke<Note>("notes_add", { text });
  addNote(note.text); // mirror into the cache
  return note;
}

export async function clearNotesAsync(): Promise<void> {
  if (isTauri()) {
    try {
      await invoke("notes_clear");
    } catch {
      /* cache still clears */
    }
  }
  clearNotes();
}
