/** Long-lived facts the agent can remember across chats (device-local). */

import { invoke, isTauri } from "@tauri-apps/api/core";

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

/* ── Rust-backed variants (Tauri shell) ────────────────────────────────────
   The Rust store in src-tauri/src/data.rs is the durable source on device;
   localStorage stays the synchronous cache and the web fallback. */

export async function loadFactsAsync(): Promise<MemoryFact[]> {
  if (!isTauri()) return loadFacts();
  try {
    const facts = await invoke<MemoryFact[]>("memory_list");
    if (Array.isArray(facts)) {
      try {
        localStorage.setItem(KEY, JSON.stringify(facts));
      } catch {
        /* storage unavailable */
      }
      return facts;
    }
  } catch {
    /* fall back to the cache */
  }
  return loadFacts();
}

export async function rememberFactAsync(text: string): Promise<MemoryFact> {
  if (!isTauri()) return rememberFact(text);
  const fact = await invoke<MemoryFact>("memory_remember", { text });
  rememberFact(fact.text); // mirror into the cache
  return fact;
}

export async function forgetFactAsync(id: string): Promise<boolean> {
  if (!isTauri()) return forgetFact(id);
  const removed = await invoke<boolean>("memory_forget", { id });
  forgetFact(id);
  return removed;
}

export async function memoryBlockAsync(): Promise<string> {
  const facts = (await loadFactsAsync()).slice(0, 40);
  if (facts.length === 0) return "";
  return `\n\nThings you remember about the user:\n${facts
    .map((fact) => `- ${fact.text}`)
    .join("\n")}`;
}
