import type { ToolCategory } from "./types";
import { derivePalette, harmonizeAccent, hexToRgba, isValidHex } from "./color";

/** Device-local UI preferences for the mobile app. */
export interface MobileUiSettings {
  themeMode: "system" | "dark" | "light";
  accent: string;
  uiFont: "system" | "rounded" | "serif" | "mono";
  reduceMotion: boolean;
  /** Also disable blur, shadows and transitions (slow devices). */
  performanceMode: boolean;
  /** Optional custom app background (overrides the preset surfaces). */
  customBackground: string | null;
  /** Optional custom prompt-bar background. */
  customComposerBackground: string | null;
  chatFontSize: number;
  chatLineHeight: number;
  enterToSend: boolean;
  /** Preferred microphone device id ("" = system default). */
  inputDeviceId: string;
  composerMaxHeight: number;
  toolPermissions: Record<ToolCategory, boolean>;
}

export const DEFAULT_UI_SETTINGS: MobileUiSettings = {
  themeMode: "system",
  accent: "#4c8dff",
  uiFont: "system",
  reduceMotion: false,
  performanceMode: false,
  customBackground: null,
  customComposerBackground: null,
  chatFontSize: 13,
  chatLineHeight: 1.45,
  enterToSend: true,
  inputDeviceId: "",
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
    merged.chatLineHeight = Math.max(1.1, Math.min(2.2, Number(merged.chatLineHeight) || 1.45));
    // 1.25 was the old default and made long replies feel cramped; bump it once.
    if (merged.chatLineHeight === 1.25) {
      try {
        if (!localStorage.getItem("struct-mobile.line-height-1.45.v1")) {
          merged.chatLineHeight = 1.45;
          localStorage.setItem("struct-mobile.line-height-1.45.v1", "1");
        }
      } catch {
        /* storage unavailable */
      }
    }
    merged.composerMaxHeight = Math.max(72, Math.min(320, Number(merged.composerMaxHeight) || 132));
    if (typeof merged.performanceMode !== "boolean") {
      // Low-end phones (≤4 cores or ≤4 GB) start in performance mode.
      const nav = navigator as Navigator & { deviceMemory?: number };
      merged.performanceMode =
        (nav.hardwareConcurrency ?? 8) <= 4 || (nav.deviceMemory ?? 8) <= 4;
    }
    if (typeof merged.inputDeviceId !== "string") merged.inputDeviceId = "";
    if (!["system", "rounded", "serif", "mono"].includes(merged.uiFont)) {
      merged.uiFont = DEFAULT_UI_SETTINGS.uiFont;
    }
    if (!isValidHex(merged.customBackground)) merged.customBackground = null;
    if (!isValidHex(merged.customComposerBackground)) merged.customComposerBackground = null;
    return merged;
  } catch {
    return DEFAULT_UI_SETTINGS;
  }
}

export function saveUiSettings(settings: MobileUiSettings): void {
  localStorage.setItem(UI_KEY, JSON.stringify(settings));
}


const APP_SURFACE_VARS = [
  "--app-bg",
  "--app-panel",
  "--app-elevated",
  "--app-active",
  "--app-ink",
  "--app-secondary",
  "--app-muted",
  "--app-faint",
  "--app-border",
  "--app-border-strong",
];

const COMPOSER_VARS = [
  "--composer-bg",
  "--composer-ink",
  "--composer-muted",
  "--composer-faint",
  "--composer-pill",
  "--composer-pill-hover",
  "--composer-border",
  "--composer-border-strong",
];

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
  root.style.setProperty("--chat-font-size", `${settings.chatFontSize}px`);
  root.style.setProperty("--chat-line-height", String(settings.chatLineHeight));

  // A custom app background replaces the preset surface stack with a derived,
  // contrast-checked one; clearing it falls back to the CSS theme.
  let accent = settings.accent;
  if (settings.customBackground) {
    const palette = derivePalette(settings.customBackground);
    accent = harmonizeAccent(settings.accent, palette.base);
    root.style.setProperty("--app-bg", palette.base);
    root.style.setProperty("--app-panel", palette.panel);
    root.style.setProperty("--app-elevated", palette.elevated);
    root.style.setProperty("--app-active", palette.active);
    root.style.setProperty("--app-ink", palette.ink);
    root.style.setProperty("--app-secondary", palette.secondary);
    root.style.setProperty("--app-muted", palette.muted);
    root.style.setProperty("--app-faint", palette.faint);
    root.style.setProperty("--app-border", palette.border);
    root.style.setProperty("--app-border-strong", palette.borderStrong);
  } else {
    for (const name of APP_SURFACE_VARS) root.style.removeProperty(name);
  }
  root.style.setProperty("--app-accent", accent);
  root.style.setProperty("--app-accent-soft", hexToRgba(accent, 0.16));

  // The prompt bar can have its own background; its ink and pills follow it.
  if (settings.customComposerBackground) {
    const palette = derivePalette(settings.customComposerBackground);
    root.style.setProperty("--composer-bg", palette.base);
    root.style.setProperty("--composer-ink", palette.ink);
    root.style.setProperty("--composer-muted", palette.muted);
    root.style.setProperty("--composer-faint", palette.faint);
    root.style.setProperty(
      "--composer-pill",
      hexToRgba(palette.ink, palette.isDark ? 0.06 : 0.05),
    );
    root.style.setProperty(
      "--composer-pill-hover",
      hexToRgba(palette.ink, palette.isDark ? 0.1 : 0.09),
    );
    root.style.setProperty("--composer-border", palette.border);
    root.style.setProperty("--composer-border-strong", palette.borderStrong);
  } else {
    for (const name of COMPOSER_VARS) root.style.removeProperty(name);
  }
}
