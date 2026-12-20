import type { ToolCategory } from "./types";

/** Device-local UI preferences for the mobile app. */
export interface MobileUiSettings {
  themeMode: "system" | "dark" | "light";
  accent: string;
  uiFont: "system" | "rounded" | "serif" | "mono";
  reduceMotion: boolean;
  /** Also disable blur, shadows and transitions (slow devices). */
  performanceMode: boolean;
  chatFontSize: number;
  chatLineHeight: number;
  enterToSend: boolean;
  composerMaxHeight: number;
  toolPermissions: Record<ToolCategory, boolean>;
}

export const DEFAULT_UI_SETTINGS: MobileUiSettings = {
  themeMode: "system",
  accent: "#4c8dff",
  uiFont: "system",
  reduceMotion: false,
  performanceMode: false,
  chatFontSize: 13,
  chatLineHeight: 1.25,
  enterToSend: true,
  composerMaxHeight: 132,
  toolPermissions: {
    device: true,
    communication: true,
    network: true,
    app: true,
    swarm: true,
  },
};

/** Same accent palette as the desktop app. */
export const ACCENT_SWATCHES: Array<{ label: string; value: string }> = [
  { label: "Blue", value: "#4c8dff" },
  { label: "Violet", value: "#8b5cf6" },
  { label: "Emerald", value: "#34d399" },
  { label: "Cyan", value: "#22d3ee" },
  { label: "Amber", value: "#f59e0b" },
  { label: "Rose", value: "#f43f5e" },
  { label: "Lime", value: "#a3e635" },
  { label: "Magenta", value: "#e879f9" },
  { label: "Orange", value: "#fb923c" },
  { label: "Sky", value: "#38bdf8" },
  { label: "Gold", value: "#facc15" },
  { label: "Mint", value: "#6ee7b7" },
];

const UI_KEY = "struct-mobile.ui-settings.v1";

export function loadUiSettings(): MobileUiSettings {
  try {
    const parsed = JSON.parse(localStorage.getItem(UI_KEY) ?? "{}") as Partial<MobileUiSettings>;
    const merged: MobileUiSettings = {
      ...DEFAULT_UI_SETTINGS,
      ...parsed,
      toolPermissions: {
        ...DEFAULT_UI_SETTINGS.toolPermissions,
        ...(parsed.toolPermissions ?? {}),
      },
    };
    if (!["system", "dark", "light"].includes(merged.themeMode)) {
      merged.themeMode = DEFAULT_UI_SETTINGS.themeMode;
    }
    if (!/^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(merged.accent)) {
      merged.accent = DEFAULT_UI_SETTINGS.accent;
    }
    merged.chatFontSize = Math.max(11, Math.min(20, Number(merged.chatFontSize) || 13));
    merged.chatLineHeight = Math.max(1.1, Math.min(2.2, Number(merged.chatLineHeight) || 1.25));
    merged.composerMaxHeight = Math.max(72, Math.min(320, Number(merged.composerMaxHeight) || 132));
    if (typeof merged.performanceMode !== "boolean") {
      // Low-end phones (≤4 cores or ≤4 GB) start in performance mode.
      const nav = navigator as Navigator & { deviceMemory?: number };
      merged.performanceMode =
        (nav.hardwareConcurrency ?? 8) <= 4 || (nav.deviceMemory ?? 8) <= 4;
    }
    if (!["system", "rounded", "serif", "mono"].includes(merged.uiFont)) {
      merged.uiFont = DEFAULT_UI_SETTINGS.uiFont;
    }
    return merged;
  } catch {
    return DEFAULT_UI_SETTINGS;
  }
}

export function saveUiSettings(settings: MobileUiSettings): void {
  localStorage.setItem(UI_KEY, JSON.stringify(settings));
}

export function hexToRgba(hex: string, alpha: number): string {
  const value = hex.replace("#", "");
  const full =
    value.length === 3
      ? value
          .split("")
          .map((char) => char + char)
          .join("")
      : value;
  const number = parseInt(full.slice(0, 6), 16);
  const red = (number >> 16) & 255;
  const green = (number >> 8) & 255;
  const blue = number & 255;
  return `rgba(${red}, ${green}, ${blue}, ${alpha})`;
}

/** Resolve "system" and write every preference to the document. */
export function applyUiSettings(settings: MobileUiSettings): void {
  const root = document.documentElement;
  const resolved =
    settings.themeMode === "system"
      ? window.matchMedia("(prefers-color-scheme: light)").matches
        ? "light"
        : "dark"
      : settings.themeMode;
  root.dataset.theme = resolved;
  root.dataset.reduceMotion = settings.reduceMotion ? "1" : "0";
  root.dataset.performance = settings.performanceMode ? "1" : "0";
  root.dataset.uiFont = settings.uiFont;
  root.style.setProperty("--app-accent", settings.accent);
  root.style.setProperty("--app-accent-soft", hexToRgba(settings.accent, 0.16));
  root.style.setProperty("--chat-font-size", `${settings.chatFontSize}px`);
  root.style.setProperty("--chat-line-height", String(settings.chatLineHeight));
}
