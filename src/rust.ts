import { invoke, isTauri } from "@tauri-apps/api/core";

/** Rust-side device details (see `device_info` in src-tauri/src/lib.rs). */
export interface RustDeviceInfo {
  os: string;
  arch: string;
  family: string;
  hostname: string;
  cpuCount: number;
  memoryBytes: number;
}

export async function rustDeviceInfo(): Promise<RustDeviceInfo | null> {
  if (!isTauri()) return null;
  try {
    return await invoke<RustDeviceInfo>("device_info");
  } catch {
    return null;
  }
}

/** Read/write durable state through Rust (JSON files in the app data dir). */
export async function rustStateLoad(key: string): Promise<string | null> {
  if (!isTauri()) return null;
  try {
    return await invoke<string | null>("load_state", { key });
  } catch {
    return null;
  }
}

export async function rustStateSave(key: string, value: string): Promise<void> {
  if (!isTauri()) return;
  try {
    await invoke("save_state", { key, value });
  } catch {
    /* localStorage mirror stays authoritative in the browser */
  }
}
