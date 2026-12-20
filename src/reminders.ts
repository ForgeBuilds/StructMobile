import { notify } from "./tools/native";

export interface Reminder {
  id: string;
  text: string;
  dueAt: number;
  fired: boolean;
}

const KEY = "struct-mobile.reminders.v1";

export function loadReminders(): Reminder[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    return Array.isArray(parsed) ? (parsed as Reminder[]) : [];
  } catch {
    return [];
  }
}

function save(reminders: Reminder[]): void {
  localStorage.setItem(KEY, JSON.stringify(reminders.slice(-100)));
}

export function addReminder(text: string, minutes: number): Reminder {
  const clean = text.trim();
  if (!clean) throw new Error("A reminder needs some text.");
  const delay = Math.max(1, Math.min(60 * 24 * 30, Math.round(minutes)));
  const reminder: Reminder = {
    id: `rem_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    text: clean,
    dueAt: Date.now() + delay * 60_000,
    fired: false,
  };
  save([...loadReminders(), reminder]);
  return reminder;
}

export function cancelReminder(id: string): boolean {
  const all = loadReminders();
  const next = all.filter((reminder) => reminder.id !== id);
  save(next);
  return next.length !== all.length;
}

/** Fire everything that is due, notifying the device. Returns the fired ones. */
export async function fireDueReminders(): Promise<Reminder[]> {
  const now = Date.now();
  const all = loadReminders();
  const due = all.filter((reminder) => !reminder.fired && reminder.dueAt <= now);
  if (due.length === 0) return [];
  for (const reminder of due) {
    try {
      await notify("Struct reminder", reminder.text);
    } catch {
      /* permission denied: still mark it so it does not loop forever */
    }
  }
  const firedIds = new Set(due.map((reminder) => reminder.id));
  save(all.map((reminder) => (firedIds.has(reminder.id) ? { ...reminder, fired: true } : reminder)));
  return due;
}
