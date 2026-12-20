/** Long-lived facts the agent can remember across chats (device-local). */

export interface MemoryFact {
  id: string;
  text: string;
  at: number;
}

const KEY = "struct-mobile.memory.v1";

export function loadFacts(): MemoryFact[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    return Array.isArray(parsed) ? (parsed as MemoryFact[]) : [];
  } catch {
    return [];
  }
}

function save(facts: MemoryFact[]): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(facts.slice(0, 300)));
  } catch {
    /* storage unavailable */
  }
}

export function rememberFact(text: string): MemoryFact {
  const clean = text.trim();
  if (!clean) throw new Error("A memory needs some text.");
  const existing = loadFacts().find((fact) => fact.text.toLowerCase() === clean.toLowerCase());
  if (existing) return existing;
  const fact: MemoryFact = {
    id: `mem_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    text: clean,
    at: Date.now(),
  };
  save([fact, ...loadFacts()]);
  return fact;
}

export function forgetFact(id: string): boolean {
  const facts = loadFacts();
  const next = facts.filter((fact) => fact.id !== id);
  save(next);
  return next.length !== facts.length;
}

/** Prompt suffix with the saved facts (kept short for small context windows). */
export function memoryBlock(): string {
  const facts = loadFacts().slice(0, 40);
  if (facts.length === 0) return "";
  return `\n\nThings you remember about the user:\n${facts
    .map((fact) => `- ${fact.text}`)
    .join("\n")}`;
}
